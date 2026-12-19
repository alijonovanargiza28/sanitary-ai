const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CameraSession, FrameLoop, cameraError, captureFrame, exclusiveFrame, MAX_FRAME_BYTES, FRAME_INTERVAL_MS } = require('../.test-build/live-camera.js');
const { requestDetection } = require('../.test-build/detection.js');
const deferred = () => { let resolve, reject; const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject}; };
const settle = () => new Promise(resolve=>setImmediate(resolve));
const frame = () => new File(['jpeg'], 'frame.jpg',{type:'image/jpeg'});
const result = {prediction_type:'raw_model_predictions',image_width:640,image_height:360,inference_duration_ms:30,objects:[]};
function options(changes={}) { return {capture:async()=>frame(), send:async()=>result,result(){},error(){},exclusive:async work=>work(),...changes}; }
function stream() { let stopped=0;return {getTracks:()=>[{stop(){stopped++;}}],stopped:()=>stopped}; }

test('permission denied/unavailable/busy errors are classified and no stream is retained', async () => {
 for (const [name, code] of [['NotAllowedError','permissionDenied'],['NotFoundError','cameraUnavailable'],['NotReadableError','cameraBusy']]) {
  const session=new CameraSession();
  await assert.rejects(session.start(async()=>{throw new DOMException('',name);}));
  assert.equal(cameraError(new DOMException('',name)),code);
  assert.equal(session.opening,false);
 }
});
test('camera requests video only; stop releases all tracks',async()=>{
 const session=new CameraSession();const media=stream();
 await session.start(async constraints=>{assert.equal(constraints.audio,false);return media;});
 session.stop();assert.equal(media.stopped(),1);
});
test('late permission grant after stop/unmount immediately releases tracks',async()=>{
 const session=new CameraSession(), pending=deferred(), media=stream();
 const opening=session.start(()=>pending.promise);
 session.stop();pending.resolve(media);
 assert.equal(await opening,null);assert.equal(media.stopped(),1);
});
test('one pending permission request at a time',async()=>{
 const session=new CameraSession(), pending=deferred();let calls=0;
 const first=session.start(()=>{calls++;return pending.promise;});
 assert.equal(await session.start(()=>{calls++;return pending.promise;}),null);
 session.stop();pending.resolve(stream());await first;assert.equal(calls,1);
});
test('loop cadence is 2 FPS and busy samples are dropped without request overlap',async t=>{
 assert.equal(FRAME_INTERVAL_MS,500);
 const pending=deferred();let sends=0;let delivered=0;
 const loop=new FrameLoop(options({send:async()=>{sends++;return pending.promise;},result:()=>{delivered++;}}));t.after(()=>loop.stop());
 loop.start();await settle();await loop.tick();await loop.tick();
 assert.equal(sends,1);pending.resolve(result);await settle();assert.equal(delivered,1);
 await loop.tick();assert.equal(sends,2);
});
test('stop aborts request, suppresses late results and restart cannot overlap previous work',async t=>{
 const pending=deferred();let signal;let sends=0;let delivered=0;
 const loop=new FrameLoop(options({send:async(_file,s)=>{signal=s;sends++;return pending.promise;},result:()=>{delivered++;}}));t.after(()=>loop.stop());
 loop.start();await settle();loop.stop();assert.equal(signal.aborted,true);
 loop.start();await settle();assert.equal(sends,1);
 pending.resolve(result);await settle();assert.equal(delivered,0);
 await loop.tick();assert.equal(sends,2);assert.equal(delivered,1);
});
test('stop while JPEG capture pending never sends a frame',async()=>{
 const pending=deferred();let sends=0;
 const loop=new FrameLoop(options({capture:()=>pending.promise,send:async()=>{sends++;return result;}}));
 loop.start();await settle();loop.stop();pending.resolve(frame());await settle();assert.equal(sends,0);
});
test('encoding over limit stops detection and does not call proxy',async()=>{
 let code;let sends=0;
 const loop=new FrameLoop(options({capture:async()=>new File([new Uint8Array(MAX_FRAME_BYTES+1)],'frame.jpg',{type:'image/jpeg'}),send:async()=>{sends++;return result;},error:e=>{code=e.code;}}));
 loop.start();await settle();assert.equal(code,'frameTooLarge');assert.equal(sends,0);loop.stop();
});
test('service error stops loop instead of retry storm',async()=>{
 let failures=0;let sends=0;
 const loop=new FrameLoop(options({send:async()=>{sends++;throw new Error('offline');},error:()=>{failures++;}}));
 loop.start();await settle();await loop.tick();assert.equal(sends,1);assert.equal(failures,1);loop.stop();
});
test('unready video drops sample; JPEG capture resizes long edge to 640',async()=>{
 assert.equal(await captureFrame({readyState:1},{}),null);
 let encoding;const canvas={getContext:()=>({drawImage(){}}),toBlob(callback,type,quality){encoding={type,quality};callback(new Blob(['jpeg'],{type}));}};
 const file=await captureFrame({readyState:2,videoWidth:1920,videoHeight:1080},canvas);
 assert.equal(canvas.width,640);assert.equal(canvas.height,360);assert.equal(file.type,'image/jpeg');assert.equal(encoding.quality,.8);
});
test('Web Lock uses ifAvailable so another tab drops frames instead of queueing',async t=>{
 const descriptor=Object.getOwnPropertyDescriptor(global,'navigator');let work=0;
 Object.defineProperty(global,'navigator',{configurable:true,value:{locks:{request:async(name,options,callback)=>{assert.equal(name,'safevision-live-inference');assert.equal(options.ifAvailable,true);await callback(null);}}}});
 t.after(()=>{if(descriptor)Object.defineProperty(global,'navigator',descriptor);else delete global.navigator;});
 await exclusiveFrame(async()=>{work++;});assert.equal(work,0);
 global.navigator.locks.request=async(_n,_o,callback)=>callback({});
 await exclusiveFrame(async()=>{work++;});assert.equal(work,1);
});
test('frame requests reuse configurable proxy and AbortSignal',async t=>{
 const before=global.fetch;t.after(()=>{global.fetch=before;});const controller=new AbortController();
 global.fetch=async(url,options)=>{assert.equal(String(url),'http://127.0.0.1:4000/api/v1/detect/frame');assert.equal(options.signal,controller.signal);return Response.json(result);};
 assert.deepEqual(await requestDetection(frame(),'http://127.0.0.1:4000',controller.signal,'frame'),result);
});
test('English/Korean live messages cover permission and safety states',()=>{
 const en=require('../src/locales/en.json').live;const ko=require('../src/locales/ko.json').live;
 assert.deepEqual(Object.keys(en).sort(),Object.keys(ko).sort());
 assert.ok(en.permissionDenied&&ko.cameraUnavailable);assert.match(en.empty,/not/);
});
