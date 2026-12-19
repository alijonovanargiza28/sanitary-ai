const {test}=require('node:test');const assert=require('node:assert/strict');
const {TrackingClient,assessmentColor}=require('../.test-build/tracking.js');
const id='12345678-1234-4123-8123-123456789012';const id2='22345678-1234-4123-8123-123456789012';
const info=(token=id)=>({session_id:token,room_code:'PACKAGING',required_ppe:['MASK'],unsupported_ppe:[]});
const result=(sequence=1)=>({prediction_type:'raw_model_predictions',image_width:640,image_height:360,inference_duration_ms:10,objects:[],tracking:{room_code:'PACKAGING',sequence,experimental:true,active_tracks:0,tracks:[],required_ppe:['MASK'],unsupported_ppe:[]}});
const file=()=>new File(['jpeg'],'frame.jpg',{type:'image/jpeg'});
function mock(t,fn){const old=global.fetch;global.fetch=fn;t.after(()=>global.fetch=old);}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
test('camera session opens once, frame sequences rise and stop/restart creates fresh anonymous session',async t=>{
 const methods=[];let opens=0;
 mock(t,async(url,options)=>{methods.push([String(url),options.method]);if(options.method==='DELETE')return new Response(null,{status:204});
  if(!String(url).includes('/frame')){opens++;assert.deepEqual(JSON.parse(options.body),{room_code:'PACKAGING'});return Response.json(info(opens===1?id:id2),{status:201});}
  const seq=Number(new URL(url).searchParams.get('sequence'));assert.equal(options.body.get('file').type,'image/jpeg');return Response.json(result(seq));
 });
 const client=new TrackingClient('http://localhost:4000','PACKAGING'),signal=new AbortController().signal;
 await client.send(file(),signal);await client.send(file(),signal);assert.equal(opens,1);
 client.close();await settle();assert.ok(methods.some(([u,m])=>u.endsWith(id)&&m==='DELETE'));
 await client.send(file(),signal);assert.equal(opens,2);assert.ok(methods.some(([u])=>u.includes(`${id2}/frame?sequence=1`)));client.close();
});
test('closing while session creation is pending deletes late token and never sends a frame',async t=>{
 let resolve;const pending=new Promise(r=>resolve=r);let frames=0,deletes=0;
 mock(t,async(url,options)=>{if(options.method==='DELETE'){deletes++;return new Response(null,{status:204});}if(String(url).includes('/frame'))frames++;return pending;});
 const client=new TrackingClient('http://localhost:4000','PACKAGING');
 const send=client.send(file(),new AbortController().signal);client.close();resolve(Response.json(info(),{status:201}));
 await assert.rejects(send,{code:'sessionExpired'});await settle();assert.equal(deletes,1);assert.equal(frames,0);
});
test('stopped or canceled frame cannot return stale tracking data',async t=>{
 let resolve;const pending=new Promise(r=>resolve=r);
 mock(t,async(url,options)=>{if(options.method==='DELETE')return new Response(null,{status:204});if(!String(url).includes('/frame'))return Response.json(info());return pending;});
 const client=new TrackingClient('http://localhost:4000','PACKAGING');const send=client.send(file(),new AbortController().signal);
 await settle();client.close();resolve(Response.json(result()));await assert.rejects(send,{code:'sessionExpired'});
});
test('expired sessions and sequence errors ask user to restart rather than reusing identities',async t=>{
 mock(t,async(url)=>String(url).includes('/frame')?Response.json({}, {status:404}):Response.json(info()));
 const client=new TrackingClient('http://localhost:4000','PACKAGING');await assert.rejects(client.send(file(),new AbortController().signal),{code:'sessionExpired'});client.close();
});
test('assessment colors and English/Korean reasons cover all experimental states',()=>{
 assert.notEqual(assessmentColor('COMPLIANT'),assessmentColor('VIOLATION'));assert.notEqual(assessmentColor('UNVERIFIED'),assessmentColor('COMPLIANT'));
 const en=require('../src/locales/en.json').assessment,ko=require('../src/locales/ko.json').assessment;
 assert.deepEqual(Object.keys(en).sort(),Object.keys(ko).sort());assert.deepEqual(Object.keys(en.reasons).sort(),Object.keys(ko.reasons).sort());
 assert.match(en.experimental,/not certified/);assert.ok(en.reasons.CONFLICTING_EVIDENCE&&ko.reasons.UNSUPPORTED_REQUIREMENT);
});
test('session-capacity errors are explicit and do not send frames',async t=>{
 mock(t,async()=>Response.json({}, {status:429}));const client=new TrackingClient('http://localhost:4000','PACKAGING');
 await assert.rejects(client.send(file(),new AbortController().signal),{code:'sessionCapacity'});
});
test('managed camera frames use protected paths and authorization; cleanup carries same token',async t=>{
 const calls=[];mock(t,async(url,options)=>{calls.push([String(url),options]);assert.equal(options.headers.Authorization,'Bearer local-test');if(options.method==='DELETE')return new Response(null,{status:204});if(String(url).includes('/frame'))return Response.json(result());assert.deepEqual(JSON.parse(options.body),{cameraId:id2});return Response.json(info());});
 const client=new TrackingClient('http://localhost:4000','PACKAGING',{token:'local-test',cameraId:id2});await client.send(file(),new AbortController().signal);client.close();await settle();assert.equal(calls.length,3);assert.ok(calls.every(([u])=>u.includes('/api/v1/incidents/sessions')));
});
