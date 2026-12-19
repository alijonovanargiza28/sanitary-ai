const {test}=require('node:test');const assert=require('node:assert/strict');
const {ConfigService}=require('@nestjs/config');
const {DetectionService}=require('../dist/detection/detection.service');
const {TrackingService}=require('../dist/detection/tracking.service');
const {isTracked}=require('../dist/detection/tracking.types');
const id='12345678-1234-4123-8123-123456789012';
const info={session_id:id,room_code:'PACKAGING',required_ppe:['MASK'],unsupported_ppe:[]};
const raw=()=>({prediction_type:'raw_model_predictions',image_width:100,image_height:300,inference_duration_ms:12,safety_notice:'experimental',objects:[{class_id:3,class_name:'no_mask',confidence:.9,bounding_box:{x1:20,y1:40,x2:70,y2:80}}],
 tracking:{room_code:'PACKAGING',sequence:1,active_tracks:1,required_ppe:['MASK'],unsupported_ppe:[],experimental:true,observed_at:new Date().toISOString(),filtered_people:[],tracks:[{tracking_id:'P-001',bounding_box:{x1:0,y1:0,x2:100,y2:300},person_confidence:.95,confirmed:true,observed:true,state:'VIOLATION',reason:'NEGATIVE_EVIDENCE',confidence:.9,last_confirmed_at:new Date().toISOString(),state_confirmed_at:{COMPLIANT:null,VIOLATION:new Date().toISOString(),UNVERIFIED:null},ppe:[{ppe:'MASK',supported:true,state:'VIOLATION',reason:'NEGATIVE_EVIDENCE',confidence:.9,last_confirmed_at:new Date().toISOString()}],associations:[{ppe:'MASK',detection_index:0,class_name:'no_mask',confidence:.9,bounding_box:{x1:20,y1:40,x2:70,y2:80}}]}]}});
const jpeg={buffer:Buffer.from([255,216,255,217]),size:4,mimetype:'image/jpeg'};
function service(){return new TrackingService(new DetectionService(new ConfigService({AI_SERVICE_URL:'http://local-ai.invalid:8000'})));}
function mock(t,fn){const old=global.fetch;global.fetch=fn;t.after(()=>global.fetch=old);}
test('session create/close uses fixed upstream paths and handles empty 204',async t=>{
 mock(t,async(url,options)=>{
  if(options.method==='DELETE'){assert.equal(String(url),`http://local-ai.invalid:8000/api/v1/tracking/sessions/${id}`);return new Response(null,{status:204});}
  assert.deepEqual(JSON.parse(options.body),{room_code:'PACKAGING'});return Response.json(info,{status:201});
 });const s=service();assert.deepEqual(await s.open({room_code:'PACKAGING'}),info);await s.close(id);
});
test('tracking rejects malformed IDs, room overrides, invalid sequences and PNG frames before network',async t=>{
 mock(t,()=>{throw new Error('must not fetch');});const s=service();
 await assert.rejects(s.open({room_code:'PACKAGING',url:'http://other.invalid'}));
 await assert.rejects(s.close('../other'));
 await assert.rejects(s.frame(id,0,jpeg));
 await assert.rejects(s.frame(id,1,{...jpeg,mimetype:'image/png'}));
});
test('tracked raw contract validates explicit negative; metadata is stripped',async t=>{
 mock(t,async(url,options)=>{assert.equal(String(url),`http://local-ai.invalid:8000/api/v1/tracking/sessions/${id}/frame?sequence=1`);assert.equal(options.body.get('file').type,'image/jpeg');return Response.json({...raw(),worker_id:'must-drop'});});
 const r=await service().frame(id,1,jpeg);assert.equal(r.tracking.tracks[0].state,'VIOLATION');assert.equal(r.worker_id,undefined);
});
test('upstream unsupported compliance and missing negative evidence are rejected',()=>{
 const r=raw();assert.ok(isTracked(r));r.tracking.tracks[0].state='COMPLIANT';assert.ok(!isTracked(r));
 const unsupported=raw();unsupported.tracking.required_ppe.push('GLOVES');unsupported.tracking.unsupported_ppe.push('GLOVES');assert.ok(!isTracked(unsupported));
 const known=raw();known.tracking.required_ppe.push('GLOVES');known.tracking.unsupported_ppe.push('GLOVES');known.tracking.tracks[0].ppe.push({ppe:'GLOVES',supported:false,state:'UNVERIFIED',reason:'UNSUPPORTED_REQUIREMENT',confidence:null,last_confirmed_at:null});assert.ok(isTracked(known));
 const absent=raw();absent.tracking.tracks[0].associations=[];assert.ok(!isTracked(absent));
});
test('session expiry and out-of-order statuses remain safe lifecycle errors',async t=>{
 mock(t,async()=>Response.json({detail:'closed session'},{status:404}));
 await assert.rejects(service().frame(id,1,jpeg),e=>e.getStatus()===404);
 global.fetch=async()=>Response.json({detail:'sequence'},{status:409});
 await assert.rejects(service().frame(id,1,jpeg),e=>e.getStatus()===409);
});
test('wrong sequence from upstream is rejected',async t=>{
 mock(t,async()=>Response.json(raw()));await assert.rejects(service().frame(id,2,jpeg),e=>e.getStatus()===502);
});

test('proxy rejects external routes and empty detection responses',async t=>{
 const proxy=new DetectionService(new ConfigService({AI_SERVICE_URL:'http://local-ai.invalid:8000'}));
 await assert.rejects(proxy.request('http://other.invalid/',{method:'POST'}),e=>e.getStatus()===503);
 mock(t,async()=>new Response(null,{status:204}));
 await assert.rejects(proxy.request('api/v1/detect/image',{method:'POST'}),e=>e.getStatus()===502);
 const r=raw();r.tracking.tracks[0].ppe=[null];assert.equal(isTracked(r),false);
});
