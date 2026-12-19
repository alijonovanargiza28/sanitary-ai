'use client';
export interface Incident {id:string;status:'OPEN'|'RESOLVED'|'LOST_TRACKING';createdAt:string;confirmedAt:string;resolvedAt:string|null;lostTrackingAt:string|null;originatingDetection:{trackingId:string;trackingSessionId:string;confidence:number|null;ppeType:{code:string};camera:{id:string;name:string;room:{code:string;name:string}}};evidence:{id:string;type:'VIOLATION'|'RESOLUTION';capturedAt:string}[]}
export interface IncidentCamera {id:string;name:string;connectivityStatus:string;lastSeenAt:string|null;room:{id?:string;code:string;name:string}}
export interface Login {token:string;role:'ADMIN'|'SUPERVISOR';expiresAt:number}
let login:Login|null=null;
const listeners=new Set<()=>void>();
export const authStore={get:()=>login,subscribe:(fn:()=>void)=>{listeners.add(fn);return()=>{listeners.delete(fn);};},set:(value:Login|null)=>{login=value;listeners.forEach(fn=>fn());}};
export function apiUrl(path:string){const base=process.env.NEXT_PUBLIC_BACKEND_URL;if(!base)throw new Error('Service URL is not configured');const url=new URL(base);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw new Error('Invalid service URL');return `${base.replace(/\/$/,'')}/api/v1/${path}`;}
export async function incidentFetch(path:string,init:RequestInit={}){const session=authStore.get();const response=await fetch(apiUrl(path),{...init,headers:{...init.headers,...(session?{Authorization:`Bearer ${session.token}`}:{})},cache:'no-store',credentials:'omit'});if(!response.ok){if(response.status===401)authStore.set(null);throw new Error(response.status===503?'Service unavailable: configure a dedicated database and authentication':response.status===401?'Sign in required':`Request failed (${response.status})`);}return response;}
export class AlarmLedger {
 private seen=new Set<string>();
 seed(incidents:Incident[]){for(const item of incidents)this.seen.add(item.id);}
 notify(id:string){if(this.seen.has(id))return false;this.seen.add(id);return true;}
}
export function parseEvents(buffer:string):{events:{type:string;id?:string}[];rest:string}{
 const chunks=buffer.replace(/\r\n/g,'\n').split('\n\n');const rest=chunks.pop()??'';const events:{type:string;id?:string}[]=[];
 for(const chunk of chunks){const text=chunk.split('\n').filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trim()).join('\n');if(!text)continue;try{const data=JSON.parse(text);if(typeof data.type==='string')events.push(data);}catch{/* Ignore malformed events and reconcile by history refresh. */}}
 return {events,rest};
}
