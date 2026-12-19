import { BadRequestException, ConflictException, ForbiddenException, Injectable, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, SafetyAlertStatus, RoomCode } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { Subject } from 'rxjs';
import { Principal, AuthService } from '../auth/auth.service';
import { TrackingService } from '../detection/tracking.service';
import { UploadedImage } from '../detection/detection.types';
import { uuid } from '../detection/tracking.types';
import { PrismaService } from '../prisma/prisma.service';
import { IncidentAction, IncidentEngine } from './incident.engine';
const include={originatingDetection:{include:{camera:{include:{room:true}},ppeType:true}},evidence:true} satisfies Prisma.SafetyAlertInclude;
type Session={id:string;owner:string;camera:string;engine:IncidentEngine;touched:number;busy:boolean;incidents:Map<string,string>};
@Injectable()
export class IncidentService implements OnModuleDestroy, OnModuleInit {
 readonly changes=new Subject<{type:string;id?:string}>();
 private sessions=new Map<string,Session>();
 private timer:ReturnType<typeof setInterval>;
 private root=resolve(__dirname,'../..','.runtime','incident-evidence');
 private delay:number;
 private cleaning=false;
 private stopping=false;
 constructor(private readonly db:PrismaService,private readonly tracking:TrackingService,private readonly auth:AuthService,config:ConfigService){
  this.delay=Number(config.get('INCIDENT_VERIFICATION_MS')??3000);
  if(!Number.isInteger(this.delay)||this.delay<3000||this.delay>60000)throw new Error('INCIDENT_VERIFICATION_MS must be 3000..60000');
  this.timer=setInterval(()=>{void this.cleanup();},1000);this.timer.unref();
 }
 private recovered=false;
 private recovering:Promise<void>|null=null;
 private async recover(){
  if(this.recovered)return;
  if(!this.recovering)this.recovering=(async()=>{
   await this.db.safetyAlert.updateMany({where:{status:'OPEN'},data:{status:'LOST_TRACKING',lostTrackingAt:new Date()}});
   await this.db.camera.updateMany({where:{connectivityStatus:{in:['CONNECTED','CONNECTING']}},data:{connectivityStatus:'DISCONNECTED',statusChangedAt:new Date()}});
   this.recovered=true;
  })();
  const pending=this.recovering;
  try{await pending;}finally{if(this.recovering===pending)this.recovering=null;}
 }
 async onModuleInit(){try{this.auth.ready();await this.recover();}catch{/* Keep public Phase 7 available; incident queries retry recovery and fail closed. */}}
 private async query<T>(fn:()=>Promise<T>):Promise<T>{this.auth.ready();try{await this.recover();return await fn();}catch(e){if(e instanceof BadRequestException||e instanceof ConflictException)throw e;throw new ServiceUnavailableException('Incident database unavailable; no incident was acknowledged');}}
 cameras(){return this.query(()=>this.db.camera.findMany({where:{isActive:true},include:{room:true},orderBy:[{roomId:'asc'},{slot:'asc'}]}));}
 async list(q:Record<string,string>){
  if(Object.keys(q).some(k=>!['status','room','camera','from','to','page'].includes(k))||Object.values(q).some(v=>typeof v!=='string'))throw new BadRequestException('Invalid filter');
  const page=Number(q.page??1);if(!Number.isInteger(page)||page<1||page>10000)throw new BadRequestException('Invalid page');
  if(q.status&&!['OPEN','RESOLVED','LOST_TRACKING'].includes(q.status))throw new BadRequestException('Invalid status');
  if(q.camera&&!uuid(q.camera))throw new BadRequestException('Invalid camera');
  if(q.room&&!Object.values(RoomCode).includes(q.room as RoomCode))throw new BadRequestException('Invalid room');
  const date=(s:string|undefined)=>{if(!s)return undefined;const d=new Date(s);if(!Number.isFinite(+d)||s.length>40)throw new BadRequestException('Invalid date');return d;};
  const from=date(q.from),to=date(q.to);if(from&&to&&from>to)throw new BadRequestException('Invalid date range');
  const where:Prisma.SafetyAlertWhereInput={status:q.status as SafetyAlertStatus|undefined,createdAt:{gte:from,lte:to},originatingDetection:{cameraId:q.camera,camera:q.room?{room:{code:q.room as RoomCode}}:undefined}};
  return this.query(async()=>({items:await this.db.safetyAlert.findMany({where,include,orderBy:[{createdAt:'desc'},{id:'desc'}],take:50,skip:(page-1)*50}),total:await this.db.safetyAlert.count({where}),counts:await this.db.safetyAlert.groupBy({by:['status'],where:{...where,status:undefined},_count:{_all:true}}),page}));
 }
 async open(body:unknown,user:Principal){
  if(this.stopping)throw new ConflictException('Service is stopping');
  this.auth.ready();if(!body||typeof body!=='object'||Object.keys(body).join(',')!=='cameraId'||!('cameraId'in body)||typeof body.cameraId!=='string'||!uuid(body.cameraId))throw new BadRequestException('Valid cameraId required');
  if(this.sessions.size>=32||[...this.sessions.values()].some(s=>s.camera===body.cameraId))throw new ConflictException('Camera already monitored or capacity reached');
  const s:Session={id:randomUUID(),owner:user.id,camera:body.cameraId,engine:new IncidentEngine(this.delay),touched:performance.now(),busy:true,incidents:new Map()};this.sessions.set(s.id,s);
  try{
   const camera=await this.query(()=>this.db.camera.findUnique({where:{id:s.camera},include:{room:true}}));if(!camera?.isActive)throw new BadRequestException('Active SafeVision camera required');
   await this.query(()=>this.db.safetyAlert.updateMany({where:{status:'OPEN',originatingDetection:{cameraId:s.camera}},data:{status:'LOST_TRACKING',lostTrackingAt:new Date()}}));
   const session=await this.tracking.open({room_code:camera.room.code});this.sessions.delete(s.id);s.id=session.session_id;this.sessions.set(s.id,s);
   await this.query(()=>this.db.camera.update({where:{id:s.camera},data:{connectivityStatus:'CONNECTING',statusChangedAt:new Date()}}));s.busy=false;this.changes.next({type:'refresh'});return session;
  }catch(e){this.sessions.delete(s.id);await this.tracking.close(s.id).catch(()=>{});throw e;}
 }
 private get(id:string,user:Principal){if(this.stopping)throw new ConflictException('Service is stopping');if(!uuid(id))throw new BadRequestException('Invalid session');const s=this.sessions.get(id);if(!s||s.owner!==user.id)throw new ForbiddenException('Incident session unavailable');return s;}
 async frame(id:string,sequence:number,file:UploadedImage|undefined,user:Principal,signal?:AbortSignal){
  const s=this.get(id,user);if(s.busy)throw new ConflictException('Frame in flight');s.busy=true;
  try{
   const data=await this.tracking.frame(id,sequence,file,signal);if(signal?.aborted||this.stopping)throw new ConflictException('Frame cancelled');const now=performance.now();s.touched=now;
   for(const action of s.engine.update(data,now))await this.persist(s,action,file!.buffer);
   await this.query(()=>this.db.camera.update({where:{id:s.camera},data:{connectivityStatus:'CONNECTED',lastSeenAt:new Date(),statusChangedAt:new Date()}}));return data;
  }catch(e){await this.finish(s).catch(()=>{});throw e;}finally{s.busy=false;}
 }
 private async persist(s:Session,a:IncidentAction,image?:Buffer){
  let path:string|undefined;
  if(image&&a.kind!=='LOST_TRACKING'){await mkdir(this.root,{recursive:true,mode:0o700});path=`${randomUUID()}.jpg`;await writeFile(resolve(this.root,path),image,{flag:'wx',mode:0o600});}
  try{
   if(a.kind==='OPEN'){
    const alert=await this.query(()=>this.db.$transaction(async tx=>{
     const ppe=await tx.pPEType.findUniqueOrThrow({where:{code:a.ppe}});
     const requirement=await tx.roomPPERequirement.findFirst({where:{room:{cameras:{some:{id:s.camera}}},ppeTypeId:ppe.id,isRequired:true}});
     if(!requirement||requirement.violationConfirmationMs>this.delay)throw new BadRequestException('Database room policy does not permit this incident window');
     const d=await tx.detection.create({data:{cameraId:s.camera,ppeTypeId:ppe.id,trackingSessionId:s.id,trackingId:a.track,status:'VIOLATION',confidence:a.confidence,modelVersion:'local-best.pt-phase7',observedAt:new Date()}});
     const confirmedAt=new Date();
     return tx.safetyAlert.create({data:{originatingDetectionId:d.id,firstViolationAt:new Date(+confirmedAt-Math.ceil(a.at-a.firstAt)),confirmedAt,createdAt:confirmedAt,confirmationWindowMs:this.delay,evidence:path?{create:{type:'VIOLATION',filePath:path,capturedAt:new Date()}}:undefined}});
    }));s.incidents.set(a.key,alert.id);this.changes.next({type:'incident',id:alert.id});
   }else{
    const id=s.incidents.get(a.key);if(!id)return;
    await this.query(()=>this.db.safetyAlert.update({where:{id},data:a.kind==='RESOLVED'?{status:'RESOLVED',resolvedAt:new Date(),evidence:path?{create:{type:'RESOLUTION',filePath:path,capturedAt:new Date()}}:undefined}:{status:'LOST_TRACKING',lostTrackingAt:new Date()}}));s.incidents.delete(a.key);this.changes.next({type:'refresh',id});
   }
  }catch(e){if(path)await unlink(resolve(this.root,path)).catch(()=>{});throw e;}
 }
 private async finish(s:Session){
  for(const a of s.engine.close(performance.now()))await this.persist(s,a);
  for(const [key,id]of s.incidents){await this.query(()=>this.db.safetyAlert.update({where:{id},data:{status:'LOST_TRACKING',lostTrackingAt:new Date()}}));s.incidents.delete(key);}
  await this.query(()=>this.db.camera.update({where:{id:s.camera},data:{connectivityStatus:'DISCONNECTED',statusChangedAt:new Date()}}));this.sessions.delete(s.id);await this.tracking.close(s.id).catch(()=>{});this.changes.next({type:'refresh'});
 }
 async close(id:string,user:Principal){const s=this.get(id,user);if(s.busy)throw new ConflictException('Frame finishing; session expires automatically');s.busy=true;try{await this.finish(s);}finally{s.busy=false;}}
 private async cleanup(){if(this.cleaning)return;this.cleaning=true;try{for(const s of this.sessions.values())if(!s.busy&&performance.now()-s.touched>5000){s.busy=true;try{await this.finish(s).catch(()=>{});}finally{s.busy=false;}}}finally{this.cleaning=false;}}
 async evidence(alertId:string,evidenceId:string){if(!uuid(alertId)||!uuid(evidenceId))throw new BadRequestException('Invalid evidence');const e=await this.query(()=>this.db.alertEvidence.findFirst({where:{id:evidenceId,alertId}}));if(!e||!/^[a-f0-9-]{36}\.jpg$/.test(e.filePath))throw new BadRequestException('Evidence unavailable');try{return await readFile(resolve(this.root,e.filePath));}catch{throw new ServiceUnavailableException('Evidence file unavailable');}}
 async onModuleDestroy(){this.stopping=true;clearInterval(this.timer);for(const s of this.sessions.values())if(!s.busy){s.busy=true;await this.finish(s).catch(()=>{});}this.changes.complete();}
}
