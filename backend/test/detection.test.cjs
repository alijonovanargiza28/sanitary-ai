const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ConfigService } = require('@nestjs/config');
const { DetectionService, validateImage } = require('../dist/detection/detection.service');
const { isRawDetection, MAX_IMAGE_BYTES } = require('../dist/detection/detection.types');
const file = () => ({ buffer: Buffer.from([137,80,78,71,13,10,26,10,0]), size: 9, mimetype: 'image/png' });
const raw = () => ({ prediction_type: 'raw_model_predictions', image_width: 80, image_height: 60,
 inference_duration_ms: 10, safety_notice: 'Raw only', objects: [{ class_id: 3, class_name: 'no_mask', confidence: .8,
 bounding_box: { x1: 1, y1: 2, x2: 30, y2: 40 } }] });
const service = (url = 'http://local-ai.invalid:8000') => new DetectionService(new ConfigService({ AI_SERVICE_URL: url }));
function mock(t, fn) { const previous = global.fetch; global.fetch = fn; t.after(() => { global.fetch = previous; }); }
const status = (expected) => error => { assert.equal(error.getStatus(), expected); return true; };

test('reject missing, oversized, spoofed and unsupported files', () => {
 for (const [value, expected] of [[undefined, 400], [{...file(), size: MAX_IMAGE_BYTES + 1},413],
 [{...file(), mimetype:'image/jpeg'},415], [{...file(), buffer:Buffer.from('not png')},415]]) {
  assert.throws(() => validateImage(value), status(expected));
 }
});
test('forwards one sanitized file to fixed path, validates response and drops upstream metadata', async t => {
 mock(t, async (url, options) => {
  assert.equal(String(url), 'http://local-ai.invalid:8000/api/v1/detect/image');
  assert.equal(options.redirect, 'error');
  assert.ok(options.signal);
  const upload = options.body.get('file');
  assert.equal(upload.name, 'upload.png');
  assert.equal(upload.type, 'image/png');
  assert.deepEqual(Buffer.from(await upload.arrayBuffer()), file().buffer);
  return Response.json({...raw(), worker_id:'must-not-forward', status:'COMPLIANT'});
 });
 const response = await service().detect(file());
 assert.equal(response.objects[0].class_name, 'no_mask');
 assert.equal(response.worker_id, undefined);
 assert.equal(response.status, undefined);
});
test('refuses missing/unsafe URL config before any fetch', async t => {
 mock(t, () => { throw new Error('Must not fetch'); });
 for (const url of ['', 'file:///tmp/weights', 'http://user:secret@example.com'])
  await assert.rejects(service(url).detect(file()), status(503));
});
test('handles unavailable service and timeout without exposing internals', async t => {
 mock(t, async () => { throw new Error('private URL'); });
 await assert.rejects(service().detect(file()), status(503));
 global.fetch = async () => { throw new DOMException('private', 'TimeoutError'); };
 await assert.rejects(service().detect(file()), status(504));
});
test('propagates missing-model outcome with sanitized error', async t => {
 mock(t, async () => Response.json({detail:{code:'model_missing',message:'private path'}},{status:503}));
 await assert.rejects(service().detect(file()), error => {
  assert.equal(error.getResponse().code, 'model_missing');
  assert.ok(!JSON.stringify(error.getResponse()).includes('private path')); return true;
 });
});
test('rejects malformed, unsupported-class and oversized AI responses', async t => {
 mock(t, async () => Response.json({ ...raw(), objects: [{...raw().objects[0], class_name:'gloves'}] }));
 await assert.rejects(service().detect(file()), status(502));
 global.fetch = async () => new Response('invalid JSON',{headers:{'content-type':'application/json'}});
 await assert.rejects(service().detect(file()), status(502));
 global.fetch = async () => new Response('x'.repeat(1024*1024+1));
 await assert.rejects(service().detect(file()), status(502));
});
test('annotation proxy validates and returns JPEG bytes', async t => {
 mock(t, async url => {
  assert.ok(String(url).endsWith('/image/annotated'));
  return new Response(new Uint8Array([255,216,255,217]),{headers:{'content-type':'image/jpeg'}});
 });
 assert.deepEqual(await service().annotated(file()), Buffer.from([255,216,255,217]));
});
test('raw response validator rejects invalid coordinates and safety verdicts', () => {
 assert.ok(isRawDetection(raw()));
 assert.ok(!isRawDetection({...raw(), objects:[{...raw().objects[0], class_id:-1, class_name:undefined}]}));
 assert.ok(!isRawDetection({...raw(), prediction_type:'COMPLIANT'}));
 assert.ok(!isRawDetection({...raw(), objects:[{...raw().objects[0], confidence:NaN}]}));
 assert.ok(!isRawDetection({...raw(), objects:[{...raw().objects[0], bounding_box:{x1:0,y1:0,x2:100,y2:30}}]}));
});

test('webcam accepts JPEG only with a strict 512 KiB cap',()=>{
 const {validateFrame}=require('../dist/detection/detection.service');
 const {MAX_FRAME_BYTES}=require('../dist/detection/detection.types');
 const jpeg={buffer:Buffer.from([255,216,255,217]),size:4,mimetype:'image/jpeg'};
 assert.doesNotThrow(()=>validateFrame(jpeg));
 assert.throws(()=>validateFrame(file()),status(415));
 assert.throws(()=>validateFrame({...jpeg,size:MAX_FRAME_BYTES+1}),status(413));
 assert.throws(()=>validateFrame({...jpeg,buffer:Buffer.alloc(MAX_FRAME_BYTES+1)}),status(413));
 assert.throws(()=>validateFrame(undefined),status(400));
});
test('frame controller reuses proxy and removes disconnect listener',async()=>{
 const {EventEmitter}=require('node:events');
 const {DetectionController}=require('../dist/detection/detection.controller');
 const response=new EventEmitter();response.writableEnded=false;
 const jpeg={buffer:Buffer.from([255,216,255,217]),size:4,mimetype:'image/jpeg'};
 const controller=new DetectionController({detect:async(upload,signal)=>{
  assert.equal(upload,jpeg);assert.equal(signal.aborted,false);
  response.emit('close');assert.equal(signal.aborted,true);return raw();
 }});
 assert.deepEqual(await controller.frame(jpeg,response),raw());
 assert.equal(response.listenerCount('close'),0);
});
test('frame cancellation signal propagates to upstream AI fetch',async t=>{
 const abort=new AbortController();
 mock(t,async(_url,options)=>{
  abort.abort();assert.equal(options.signal.aborted,true);throw new DOMException('','AbortError');
 });
 const jpeg={buffer:Buffer.from([255,216,255,217]),size:4,mimetype:'image/jpeg'};
 await assert.rejects(service().detect(jpeg,abort.signal),status(504));
});
