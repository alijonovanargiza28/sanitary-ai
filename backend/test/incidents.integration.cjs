const {test}=require('node:test');const assert=require('node:assert/strict');const {Module}=require('@nestjs/common');const {NestFactory}=require('@nestjs/core');
const {IncidentController}=require('../dist/incidents/incident.controller');const {IncidentService}=require('../dist/incidents/incident.service');const {AuthController}=require('../dist/auth/auth.controller');const {AuthService,RolesGuard}=require('../dist/auth/auth.service');
const {randomUUID,scryptSync}=require('node:crypto');const {performance}=require('node:perf_hooks');const {readFile,unlink}=require('node:fs/promises');const {resolve}=require('node:path');
const cameraId='12345678-1234-4123-8123-123456789012',sessionId='22345678-1234-4123-8123-123456789012';
test('HTTP authorized incident lifecycle, snapshots, realtime event, deduplication and session ownership (isolated repositories)',async()=>{
 const alerts=[],evidence=[],files=[];let phase='bad',clock=0;let disconnectWait,disconnectStarted;
 const realNow=performance.now;Object.defineProperty(performance,'now',{value:()=>clock,configurable:true});
 const camera={id:cameraId,isActive:true,connectivityStatus:'DISCONNECTED',name:'Test camera',room:{code:'PACKAGING',name:'Test room'}};
 const salt='b'.repeat(32),passwordHash=`scrypt$${salt}$${scryptSync('test-password-123',salt,64).toString('hex')}`;
 const user={id:'local-admin',role:'ADMIN',isActive:true,passwordHash};
 const saveEvidence=(id,data)=>{if(data){const e={id:randomUUID(),alertId:id,...data};evidence.push(e);files.push(e.filePath);}};
 const db={admin:{findUnique:async()=>user},camera:{updateMany:async()=>({count:0}),findUnique:async()=>camera,findMany:async()=>[camera],update:async({data})=>{if(data.connectivityStatus==='DISCONNECTED'&&disconnectWait){disconnectStarted();await disconnectWait;}return Object.assign(camera,data);}},pPEType:{findUniqueOrThrow:async()=>({id:'mask'})},roomPPERequirement:{findFirst:async()=>({isRequired:true,violationConfirmationMs:3000})},detection:{create:async({data})=>({id:randomUUID(),...data})},safetyAlert:{
  updateMany:async()=>({count:0}),create:async({data})=>{const a={id:randomUUID(),status:'OPEN',...data};alerts.push(a);saveEvidence(a.id,data.evidence?.create);return a;},update:async({where,data})=>{const a=alerts.find(a=>a.id===where.id);Object.assign(a,data);saveEvidence(a.id,data.evidence?.create);return a;},
  findMany:async()=>alerts,count:async()=>alerts.length,groupBy:async()=>[]},alertEvidence:{findFirst:async({where})=>evidence.find(e=>e.id===where.id&&e.alertId===where.alertId)}};db.$transaction=fn=>fn(db);
 const settings={get:k=>({AUTH_SIGNING_SECRET:'z'.repeat(48),SAFEVISION_DATABASE_CONFIRMED:'true',DATABASE_URL:'isolated-repository-double',INCIDENT_VERIFICATION_MS:'3000'})[k]};
 const auth=new AuthService(db,settings);
 const tracker={open:async()=>({session_id:sessionId,room_code:'PACKAGING',required_ppe:['MASK'],unsupported_ppe:[]}),close:async()=>{},frame:async()=>({prediction_type:'raw_model_predictions',tracking:{tracks:[{tracking_id:'P-001',observed:true,confirmed:true,state:phase==='bad'?'VIOLATION':'COMPLIANT',reason:phase==='bad'?'NEGATIVE_EVIDENCE':'POSITIVE_EVIDENCE',bounding_box:{x1:0,y1:0,x2:100,y2:300},ppe:[{ppe:'MASK',supported:true,state:phase==='bad'?'VIOLATION':'COMPLIANT',reason:phase==='bad'?'NEGATIVE_EVIDENCE':'POSITIVE_EVIDENCE',confidence:.9}],associations:[{ppe:'MASK',class_name:phase==='bad'?'no_mask':'mask',confidence:.9}]}]}})};
 const service=new IncidentService(db,tracker,auth,settings);class TestModule{};
 Module({controllers:[AuthController,IncidentController],providers:[{provide:AuthService,useValue:auth},{provide:IncidentService,useValue:service},RolesGuard]})(TestModule);
 const app=await NestFactory.create(TestModule,{logger:false});let token;const events=[];service.changes.subscribe(e=>events.push(e));
 try{await app.listen(0,'127.0.0.1');const base=await app.getUrl();
  let r=await fetch(`${base}/api/v1/incidents`);assert.equal(r.status,401);
  r=await fetch(`${base}/api/v1/auth/login`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'admin@test.local',password:'test-password-123'})});assert.equal(r.status,200);token=(await r.json()).token;
  const headers={Authorization:`Bearer ${token}`};
  r=await fetch(`${base}/api/v1/incidents/sessions`,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({cameraId})});assert.equal(r.status,201);
  const jpeg=await readFile(resolve(__dirname,'fixtures/transport.jpg'));
  // Transport fixture only: mocked AI responses exercise lifecycle, not model accuracy.
  for(let n=0;n<=7;n++){clock=n*500;const body=new FormData();body.append('file',new Blob([jpeg],{type:'image/jpeg'}),'frame.jpg');r=await fetch(`${base}/api/v1/incidents/sessions/${sessionId}/frame?sequence=${n+1}`,{method:'POST',headers,body});assert.equal(r.status,200);}
  assert.equal(alerts.length,1);assert.equal(alerts[0].status,'OPEN');assert.equal(evidence[0].type,'VIOLATION');assert.equal(events.filter(e=>e.type==='incident').length,1);
  const streamAbort=new AbortController();const stream=await fetch(`${base}/api/v1/incidents/events`,{headers,signal:streamAbort.signal});assert.equal(stream.status,200);const reader=stream.body.getReader();const chunk=await reader.read();assert.match(new TextDecoder().decode(chunk.value),/ready/);streamAbort.abort();
  phase='good';for(let n=8;n<=14;n++){clock=n*500;const body=new FormData();body.append('file',new Blob([jpeg],{type:'image/jpeg'}),'frame.jpg');r=await fetch(`${base}/api/v1/incidents/sessions/${sessionId}/frame?sequence=${n+1}`,{method:'POST',headers,body});assert.equal(r.status,200);}
  assert.equal(alerts[0].status,'RESOLVED');assert.equal(evidence[1].type,'RESOLUTION');
  r=await fetch(`${base}/api/v1/incidents/${alerts[0].id}/evidence/${evidence[0].id}`,{headers});assert.equal(r.status,200);
  await assert.rejects(()=>service.close(sessionId,{id:'other-supervisor',role:'SUPERVISOR'}));
  let release;disconnectWait=new Promise(resolve=>release=resolve);const started=new Promise(resolve=>disconnectStarted=resolve);
  const closing=fetch(`${base}/api/v1/incidents/sessions/${sessionId}`,{method:'DELETE',headers});await started;
  const lateFrame=new FormData();lateFrame.append('file',new Blob([jpeg],{type:'image/jpeg'}),'frame.jpg');
  const rejected=await fetch(`${base}/api/v1/incidents/sessions/${sessionId}/frame?sequence=16`,{method:'POST',headers,body:lateFrame});assert.equal(rejected.status,409);
  release();r=await closing;assert.equal(r.status,204);assert.equal(camera.connectivityStatus,'DISCONNECTED');
  r=await fetch(`${base}/api/v1/incidents?status=INVALID`,{headers});assert.equal(r.status,400);
 }finally{await app.close();Object.defineProperty(performance,'now',{value:realNow,configurable:true});for(const file of files)await unlink(resolve(__dirname,'../.runtime/incident-evidence',file)).catch(()=>{});}
});
