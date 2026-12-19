import { isRawDetection, RawDetection } from './detection.types';
export const ROOMS = ['RAW_MATERIAL_PREPARATION','WASHING_CUTTING','SEASONING_MIXING','PACKAGING','COLD_STORAGE','QUALITY_CONTROL','DEMO_PPE'] as const;
export const PPE = ['HAIRNET','MASK','GLOVES','PROTECTIVE_COAT','SAFETY_FOOTWEAR'] as const;
export const REASONS = ['PERSON_CANDIDATE','NOT_OBSERVED','TRACK_AMBIGUOUS','UNSUPPORTED_REQUIREMENT','NO_REQUIREMENTS','AMBIGUOUS_ASSOCIATION','CONFLICTING_EVIDENCE','MISSING_EVIDENCE','STABILIZING','POSITIVE_EVIDENCE','NEGATIVE_EVIDENCE'] as const;
export type State = 'COMPLIANT'|'VIOLATION'|'UNVERIFIED';
export interface Track {
 tracking_id:string; bounding_box:RawDetection['objects'][number]['bounding_box'];
 person_confidence:number; confirmed:boolean; observed:boolean; state:State; reason:string;
 confidence:number|null; last_confirmed_at:string|null; state_confirmed_at:Record<State,string|null>;
 ppe:{ppe:string;supported:boolean;state:State;reason:string;confidence:number|null;last_confirmed_at:string|null}[];
 associations:{ppe:string;detection_index:number;class_name:string;confidence:number;bounding_box:RawDetection['objects'][number]['bounding_box']}[];
}
export interface TrackedDetection extends RawDetection {
 tracking:{room_code:string;sequence:number;active_tracks:number;tracks:Track[];required_ppe:string[];unsupported_ppe:string[];
 filtered_people:{detection_index:number;reason:string}[];filtered_ppe?:{detection_index:number;reason:string}[];observed_at:string;experimental:true};
}
export interface TrackingSession {session_id:string;room_code:string;required_ppe:string[];unsupported_ppe:string[]}
export const uuid = (v:unknown):v is string => typeof v==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const score=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1;
const time=(v:unknown)=>typeof v==='string'&&v.length<40&&Number.isFinite(Date.parse(v));
const state=(v:unknown)=>['COMPLIANT','VIOLATION','UNVERIFIED'].includes(String(v));
const codes=(v:unknown):v is string[]=>Array.isArray(v)&&v.length<=5&&new Set(v).size===v.length&&v.every(c=>PPE.includes(c));
const supported=(v:string)=>['HAIRNET','MASK'].includes(v);
export function isSession(v:unknown):v is TrackingSession {
 if(!v||typeof v!=='object')return false;
 const s=v as TrackingSession;
 return uuid(s.session_id)&&ROOMS.includes(s.room_code as typeof ROOMS[number])&&codes(s.required_ppe)&&codes(s.unsupported_ppe)
 && JSON.stringify(s.required_ppe.filter(c=>!supported(c)))===JSON.stringify(s.unsupported_ppe);
}
export function isTracked(v:unknown):v is TrackedDetection {
 if(!isRawDetection(v))return false;
 const r=v as TrackedDetection,t=r.tracking;
 if(!t||t.experimental!==true||!ROOMS.includes(t.room_code as typeof ROOMS[number])||!Number.isInteger(t.sequence)||t.sequence<1
 ||!codes(t.required_ppe)||!codes(t.unsupported_ppe)||JSON.stringify(t.required_ppe.filter(c=>!supported(c)))!==JSON.stringify(t.unsupported_ppe)
 ||!time(t.observed_at)||!Array.isArray(t.tracks)||t.tracks.length>64||t.active_tracks!==t.tracks.length
 ||new Set(t.tracks.map(x=>x?.tracking_id)).size!==t.tracks.length||!Array.isArray(t.filtered_people)||t.filtered_people.length>1000)return false;
 const box=(b:Track['bounding_box'])=>b&&[b.x1,b.y1,b.x2,b.y2].every(n=>typeof n==='number'&&Number.isFinite(n))&&b.x1>=0&&b.y1>=0&&b.x2>=b.x1&&b.y2>=b.y1&&b.x2<=r.image_width&&b.y2<=r.image_height;
 const reason=(s:string)=>REASONS.includes(s as typeof REASONS[number]);
 return (t.filtered_ppe===undefined || (Array.isArray(t.filtered_ppe) && t.filtered_ppe.length<=1000 && t.filtered_ppe.every(d=>d&&Number.isInteger(d.detection_index)&&r.objects[d.detection_index]&&r.objects[d.detection_index].class_name!=='person'&&['NO_SPATIAL_MATCH','MULTIPLE_PERSON_MATCHES','LOW_PPE_CONFIDENCE','AMBIGUOUS_TRACK'].includes(d.reason)))) && t.filtered_people.every(d=>d&&Number.isInteger(d.detection_index)&&r.objects[d.detection_index]?.class_name==='person'&&['LOW_PERSON_CONFIDENCE','SMALL_PERSON_BOX','DUPLICATE_PERSON_BOX','TRACK_CAPACITY'].includes(d.reason))
 &&t.tracks.every(x=>{
  if(!x||!/^P-\d{3,9}$/.test(x.tracking_id)||!box(x.bounding_box)||!score(x.person_confidence)||typeof x.confirmed!=='boolean'||typeof x.observed!=='boolean'
  ||!x.state_confirmed_at||Object.keys(x.state_confirmed_at).length!==3||!(['COMPLIANT','VIOLATION','UNVERIFIED'] as State[]).every(s=>x.state_confirmed_at[s]===null||time(x.state_confirmed_at[s]))
  ||!state(x.state)||!reason(x.reason)||!(x.confidence===null||score(x.confidence))||!(x.last_confirmed_at===null||time(x.last_confirmed_at))
  ||!Array.isArray(x.ppe)||x.ppe.length!==t.required_ppe.length||new Set(x.ppe.map(p=>p?.ppe)).size!==x.ppe.length||!Array.isArray(x.associations)||x.associations.length>1000)return false;
  if(!x.ppe.every(p=>p&&t.required_ppe.includes(p.ppe)&&p.supported===supported(p.ppe)&&state(p.state)&&reason(p.reason)
   &&(p.confidence===null||score(p.confidence))&&(p.last_confirmed_at===null||time(p.last_confirmed_at))&&(!p.supported?p.state==='UNVERIFIED':true)))return false;
  if(!x.associations.every(a=>{
   const o=r.objects[a?.detection_index];return a&&o&&Number.isInteger(a.detection_index)&&o.class_name!=='person'&&a.class_name===o.class_name
    &&a.ppe===(o.class_name.includes('hairnet')?'HAIRNET':'MASK')&&a.confidence===o.confidence&&box(a.bounding_box)
    &&['x1','y1','x2','y2'].every(k=>a.bounding_box[k as keyof typeof a.bounding_box]===o.bounding_box[k as keyof typeof o.bounding_box]);
  }))return false;
  if(x.state!=='UNVERIFIED'&&(!x.confirmed||!x.observed||x.confidence===null||x.last_confirmed_at===null))return false;
  if(x.state==='COMPLIANT'&&(t.unsupported_ppe.length||!x.ppe.length||!x.ppe.every(p=>p.state==='COMPLIANT')||x.associations.some(a=>t.required_ppe.includes(a.ppe)&&a.class_name.startsWith('no_'))))return false;
  if(x.state==='VIOLATION'&&!x.ppe.some(p=>p.state==='VIOLATION'&&x.associations.some(a=>a.ppe===p.ppe&&a.class_name.startsWith('no_'))))return false;
  return true;
 });
}
