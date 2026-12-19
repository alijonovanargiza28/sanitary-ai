const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateFile, requestDetection, drawPredictionImage, associateImageEvidence, MAX_IMAGE_BYTES } = require('../.test-build/detection.js');
const raw = () => ({prediction_type:'raw_model_predictions', image_width:80,image_height:60,
 inference_duration_ms:10,objects:[{class_id:3,class_name:'no_mask',confidence:.9,
 bounding_box:{x1:1,y1:2,x2:30,y2:40}}]});
function mock(t, fn) { const before=global.fetch; global.fetch=fn; t.after(()=>{global.fetch=before;}); }

test('file limits reject empty, oversized or unsupported input', () => {
 for (const file of [{type:'image/png',size:0},{type:'image/png',size:MAX_IMAGE_BYTES+1},{type:'text/plain',size:10}])
  assert.throws(()=>validateFile(file));
 assert.doesNotThrow(()=>validateFile({type:'image/jpeg',size:100}));
});
test('client uploads multipart to configured Nest endpoint and returns raw contract', async t => {
 mock(t,async (url,options)=>{
  assert.equal(String(url),'http://127.0.0.1:4000/api/v1/detect/image');
  assert.equal(options.credentials,'omit');
  assert.ok(options.body.get('file')); return Response.json(raw());
 });
 const file=new File(['fixture'],'image.png',{type:'image/png'});
 const result=await requestDetection(file,'http://127.0.0.1:4000',new AbortController().signal);
 assert.equal(result.objects[0].class_name,'no_mask');
});
test('client localizes configuration, model and invalid-response errors by code', async t => {
 const file=new File(['fixture'],'image.png',{type:'image/png'});
 const signal=new AbortController().signal;
 await assert.rejects(requestDetection(file,undefined,signal),{code:'configuration'});
 mock(t,async()=>new Response('',{status:503}));
 await assert.rejects(requestDetection(file,'http://localhost:4000',signal),{code:'modelUnavailable'});
 global.fetch=async()=>Response.json({prediction_type:'COMPLIANT'});
 await assert.rejects(requestDetection(file,'http://localhost:4000',signal),{code:'invalidResponse'});
});
test('canvas annotations use returned boxes and reject orientation mismatch', () => {
 const draws=[]; const boxes=[];
 const canvas={getContext:()=>({drawImage:(...args)=>draws.push(args),strokeRect:(...args)=>boxes.push(args),
  fillRect(){},fillText(){},measureText:()=>({width:10})})};
 drawPredictionImage(canvas,{width:80,height:60},raw(),true);
 assert.equal(draws.length,1); assert.deepEqual(boxes,[[1,2,29,38]]);
 assert.throws(()=>drawPredictionImage(canvas,{width:60,height:80},raw(),true),{code:'orientation'});
});
test('prediction classes use distinct requested overlay colors', () => {
 const colors=[];
 const ctx={drawImage(){}, strokeRect(){colors.push(this.strokeStyle)}, fillRect(){}, fillText(){}, measureText:()=>({width:10})};
 const data=raw();
 data.objects.push({...data.objects[0], class_name:'no_hairnet'}, {...data.objects[0], class_name:'mask'});
 drawPredictionImage({getContext:()=>ctx},{width:80,height:60},data,true);
 assert.deepEqual(colors,['#f59e0b','#f59e0b','#22c55e']);
});
test('English and Korean detection translations have matching keys and unsupported-PPE notices', () => {
 const en=require('../src/locales/en.json').detection; const ko=require('../src/locales/ko.json').detection;
 assert.deepEqual(Object.keys(en).sort(),Object.keys(ko).sort());
 assert.match(en.unsupportedNotice,/not supported/); assert.match(ko.unsupportedNotice,/지원하지/);
});

test('still-image evidence requires a unique person and sufficient confidence', () => {
 const box=(x1,y1,x2,y2)=>({x1,y1,x2,y2});
 const data={...raw(),objects:[{class_name:'person',confidence:.9,bounding_box:box(0,0,100,200)},{class_name:'mask',confidence:.8,bounding_box:box(30,30,50,60)}]};
 assert.equal(associateImageEvidence(data)[0].evidence.length,1);
 data.objects.push({class_name:'person',confidence:.9,bounding_box:box(0,0,100,200)});
 assert.equal(associateImageEvidence(data)[0].evidence.length,0);
 data.objects.pop();data.objects[1].confidence=.3;
 assert.equal(associateImageEvidence(data)[0].evidence.length,0);
});
test('visual threshold hides boxes without changing raw predictions', () => {
 const boxes=[]; const ctx={drawImage(){},strokeRect(){boxes.push(1)},fillRect(){},fillText(){},measureText:()=>({width:10})};
 const data=raw();drawPredictionImage({getContext:()=>ctx},{width:80,height:60},data,true,.95);
 assert.equal(boxes.length,0);assert.equal(data.objects.length,1);
});
