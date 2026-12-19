import { BadRequestException, HttpException, Injectable } from '@nestjs/common';
import { DetectionService, validateFrame } from './detection.service';
import { UploadedImage } from './detection.types';
import { isSession, isTracked, ROOMS, TrackedDetection, TrackingSession, uuid } from './tracking.types';
const box=(b:TrackedDetection['objects'][number]['bounding_box'])=>({x1:b.x1,y1:b.y1,x2:b.x2,y2:b.y2});
@Injectable()
export class TrackingService {
 constructor(private readonly proxy:DetectionService){}
 private id(id:string){if(!uuid(id))throw new BadRequestException('Invalid tracking session');}
 private parse(bytes:Uint8Array):unknown {
  try{return JSON.parse(Buffer.from(bytes).toString());}catch{throw new HttpException('Invalid AI response',502);}
 }
 async open(body:unknown):Promise<TrackingSession>{
  if(!body||typeof body!=='object'||Object.keys(body).length!==1||!('room_code' in body)||!ROOMS.includes(body.room_code as typeof ROOMS[number]))throw new BadRequestException('Specify a valid room_code');
  const value=this.parse(await this.proxy.request('api/v1/tracking/sessions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({room_code:body.room_code})}));
  if(!isSession(value))throw new HttpException('Invalid tracking session response',502);
  return {session_id:value.session_id,room_code:value.room_code,required_ppe:value.required_ppe,unsupported_ppe:value.unsupported_ppe};
 }
 async close(id:string):Promise<void>{this.id(id);await this.proxy.request(`api/v1/tracking/sessions/${id}`,{method:'DELETE'});}
 async frame(id:string,sequence:number,file:UploadedImage|undefined,signal?:AbortSignal):Promise<TrackedDetection>{
  this.id(id);validateFrame(file);
  if(!Number.isInteger(sequence)||sequence<1||sequence>2147483647)throw new BadRequestException('Invalid sequence');
  const form=new FormData();form.append('file',new Blob([new Uint8Array(file.buffer)],{type:'image/jpeg'}),'frame.jpg');
  const r=this.parse(await this.proxy.request(`api/v1/tracking/sessions/${id}/frame?sequence=${sequence}`,{method:'POST',body:form,signal}));
  if(!isTracked(r)||r.tracking.sequence!==sequence)throw new HttpException('Invalid tracked prediction response',502);
  const t=r.tracking;
  return {prediction_type:'raw_model_predictions',image_width:r.image_width,image_height:r.image_height,inference_duration_ms:r.inference_duration_ms,
   objects:r.objects.map(o=>({class_id:o.class_id,class_name:o.class_name,confidence:o.confidence,bounding_box:box(o.bounding_box)})),
   safety_notice:'Experimental AI assessment, not a certified safety decision.',
   tracking:{room_code:t.room_code,sequence:t.sequence,active_tracks:t.active_tracks,required_ppe:t.required_ppe,unsupported_ppe:t.unsupported_ppe,observed_at:t.observed_at,experimental:true,
    filtered_people:t.filtered_people.map(d=>({detection_index:d.detection_index,reason:d.reason})),
    filtered_ppe:(t.filtered_ppe??[]).map(d=>({detection_index:d.detection_index,reason:d.reason})),
    tracks:t.tracks.map(x=>({tracking_id:x.tracking_id,bounding_box:box(x.bounding_box),person_confidence:x.person_confidence,confirmed:x.confirmed,observed:x.observed,state:x.state,reason:x.reason,confidence:x.confidence,last_confirmed_at:x.last_confirmed_at,state_confirmed_at:{COMPLIANT:x.state_confirmed_at.COMPLIANT,VIOLATION:x.state_confirmed_at.VIOLATION,UNVERIFIED:x.state_confirmed_at.UNVERIFIED},
     ppe:x.ppe.map(p=>({ppe:p.ppe,supported:p.supported,state:p.state,reason:p.reason,confidence:p.confidence,last_confirmed_at:p.last_confirmed_at})),
     associations:x.associations.map(a=>({ppe:a.ppe,detection_index:a.detection_index,class_name:a.class_name,confidence:a.confidence,bounding_box:box(a.bounding_box)}))}))}};
 }
}
