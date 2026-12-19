import { DetectionError, type DetectionResponse } from './detection';
export const ROOM_CODES = ['RAW_MATERIAL_PREPARATION','WASHING_CUTTING','SEASONING_MIXING','PACKAGING','COLD_STORAGE','QUALITY_CONTROL'] as const;
export type AssessmentState='COMPLIANT'|'VIOLATION'|'UNVERIFIED';
export const assessmentColor=(state:AssessmentState)=>state==='COMPLIANT'?'#63d69b':state==='VIOLATION'?'#ff7979':'#e3b65f';
export interface PersonTrack {
 tracking_id:string;bounding_box:DetectionResponse['objects'][number]['bounding_box'];
 person_confidence:number;confidence:number|null;confirmed:boolean;observed:boolean;
 state:AssessmentState;reason:string;last_confirmed_at:string|null;state_confirmed_at:Record<AssessmentState,string|null>;
 ppe:{ppe:string;supported:boolean;state:AssessmentState;reason:string;confidence:number|null;last_confirmed_at:string|null}[];
 associations:{ppe:string;detection_index:number;class_name:string;confidence:number;bounding_box:DetectionResponse['objects'][number]['bounding_box']}[];
}
export interface TrackedDetection extends DetectionResponse {
 tracking:{room_code:string;sequence:number;active_tracks:number;tracks:PersonTrack[];required_ppe:string[];unsupported_ppe:string[];
 filtered_people:{detection_index:number;reason:string}[];filtered_ppe?:{detection_index:number;reason:string}[];observed_at:string;experimental:true};
}
export function violationLabel(person: PersonTrack, locale: 'en' | 'ko'): string | null {
 if (person.state !== 'VIOLATION') return null;
 const missing = new Set(person.ppe.filter(item => item.state === 'VIOLATION' && item.reason === 'NEGATIVE_EVIDENCE').map(item => item.ppe));
 if (missing.has('MASK') && missing.has('HAIRNET')) return locale === 'ko' ? '마스크와 위생모 미착용' : 'MASK AND HAIRNET MISSING';
 if (missing.has('MASK')) return locale === 'ko' ? '마스크 미착용' : 'MASK MISSING';
 if (missing.has('HAIRNET')) return locale === 'ko' ? '위생모 미착용' : 'HAIRNET MISSING';
 return null;
}
// UI confirmation is independent of the authenticated server incident timer.
export class VisualViolationGate {
 private pending = new Map<string, { signature: string; first: number; last: number }>();
 clear() { this.pending.clear(); }
 apply(data: TrackedDetection, now: number): TrackedDetection {
  const seen = new Set<string>();
  const tracks = data.tracking.tracks.map(person => {
   if (!person.observed || !person.confirmed || person.state !== 'VIOLATION') { this.pending.delete(person.tracking_id); return person; }
   const signature = person.ppe.filter(p => p.state === 'VIOLATION' && p.reason === 'NEGATIVE_EVIDENCE').map(p => p.ppe).sort().join(',');
   if (!signature) { this.pending.delete(person.tracking_id); return {...person, state: 'UNVERIFIED' as const, reason: 'MISSING_EVIDENCE'}; }
   seen.add(person.tracking_id);
   let entry = this.pending.get(person.tracking_id);
   if (!entry || entry.signature !== signature || now - entry.last > 1500 || now < entry.last) entry = {signature, first: now, last: now};
   entry.last = now; this.pending.set(person.tracking_id, entry);
   return now - entry.first >= 3000 ? person : {...person, state: 'UNVERIFIED' as const, reason: 'STABILIZING'};
  });
  for (const id of this.pending.keys()) if (!seen.has(id)) this.pending.delete(id);
  return {...data, tracking: {...data.tracking, tracks}};
 }
}
interface SessionInfo {session_id:string;room_code:string;required_ppe:string[];unsupported_ppe:string[]}
export class TrackingClient {
 private session:SessionInfo|null=null;
 private sequence=0;
 private generation=0;
 private starting:Promise<SessionInfo>|null=null;
 constructor(private readonly base:string|undefined,private room:string, private managed?:{token:string;cameraId:string}){}
 setRoom(room:string):void{this.room=room;}
 private url(suffix=''):string {
  if(!this.base)throw new DetectionError('configuration');
  let url:URL;try{url=new URL(`${this.base.replace(/\/$/,'')}/api/v1/${this.managed?'incidents':'tracking'}/sessions${suffix}`);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw new Error();}
  catch{throw new DetectionError('configuration');}return String(url);
 }
 private async remove(id:string):Promise<void>{
  try{await fetch(this.url(`/${id}`),{method:'DELETE',headers:this.managed?{Authorization:`Bearer ${this.managed.token}`}:{},cache:'no-store',credentials:'omit',keepalive:true,signal:AbortSignal.timeout(5000)});}catch{/* Idle TTL is the fallback for interrupted navigation/network. */}
 }
 close():void{
  this.generation++;const old=this.session;this.session=null;this.sequence=0;
  if(old)void this.remove(old.session_id);
 }
 private async open(signal:AbortSignal):Promise<SessionInfo>{
  if(this.session)return this.session;
  if(this.starting)return this.starting;
  const generation=this.generation,room=this.room;
  // Do not abort creation: a server-created token must be received and deleted
  // if the page stops during creation. Timeout and server TTL bound failures.
  const opening=(async()=>{
   const response=await fetch(this.url(),{method:'POST',headers:{'Content-Type':'application/json',...(this.managed?{Authorization:`Bearer ${this.managed.token}`}:{})},body:JSON.stringify(this.managed?{cameraId:this.managed.cameraId}:{room_code:room}),cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(5000)});
   if(!response.ok)throw new DetectionError(response.status===429?'sessionCapacity':'modelUnavailable');
   const session:SessionInfo=await response.json();
   if(!/^[0-9a-f-]{36}$/i.test(session.session_id)||session.room_code!==room)throw new DetectionError('invalidResponse');
   if(generation!==this.generation||signal.aborted){void this.remove(session.session_id);throw new DetectionError('sessionExpired');}
   this.session=session;return session;
  })();
  this.starting=opening;
  try{return await opening;}finally{if(this.starting===opening)this.starting=null;}
 }
 async send(file:File,signal:AbortSignal):Promise<TrackedDetection>{
  const generation=this.generation;
  let session:SessionInfo;
  try{session=await this.open(signal);}catch(e){if(e instanceof DetectionError)throw e;throw new DetectionError(signal.aborted?'timeout':'network');}
  if(signal.aborted||generation!==this.generation)throw new DetectionError('sessionExpired');
  const sequence=++this.sequence;const body=new FormData();body.append('file',file);
  let response:Response;try{response=await fetch(this.url(`/${session.session_id}/frame?sequence=${sequence}`),{method:'POST',headers:this.managed?{Authorization:`Bearer ${this.managed.token}`}:{},body,signal,cache:'no-store',credentials:'omit'});}catch{throw new DetectionError(signal.aborted?'timeout':'network');}
  if(!response.ok){const code=response.status===404||response.status===409?'sessionExpired':response.status===413?'frameTooLarge':response.status===429?'sessionCapacity':'modelUnavailable';throw new DetectionError(code);}
  const data:TrackedDetection=await response.json();
  if(generation!==this.generation||signal.aborted)throw new DetectionError('sessionExpired');
  if(!data||data.prediction_type!=='raw_model_predictions'||data.tracking?.experimental!==true||data.tracking.sequence!==sequence||data.tracking.room_code!==this.room||!Array.isArray(data.tracking.tracks))throw new DetectionError('invalidResponse');
  return data;
 }
}
