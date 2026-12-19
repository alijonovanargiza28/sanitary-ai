const {test}=require('node:test');const assert=require('node:assert/strict');
const React=require('react');const {renderToStaticMarkup}=require('react-dom/server');
const {TrackingAssessments}=require('../.test-ui/components/tracking-display.js');
const {VisualViolationGate}=require('../.test-ui/lib/tracking.js');
function result(state='UNVERIFIED',reason='MISSING_EVIDENCE') {return {objects:[],tracking:{active_tracks:1,required_ppe:['MASK'],unsupported_ppe:[],filtered_people:[],tracks:[{tracking_id:'P-001',confirmed:true,state,reason,person_confidence:.92,confidence:state==='UNVERIFIED'?null:.9,last_confirmed_at:null,ppe:[{ppe:'MASK',state,reason}],associations:[{class_name:'mask',confidence:.9}]}]}};}
function render(value,locale='en'){return renderToStaticMarkup(React.createElement(TrackingAssessments,{result:value,locale}));}
test('red status requires three seconds of continuous negative evidence',()=>{
 const gate=new VisualViolationGate(),v=result('VIOLATION','NEGATIVE_EVIDENCE');v.tracking.tracks[0].observed=true;
 for(const t of [0,500,1000,1500,2000,2500]) assert.equal(gate.apply(v,t).tracking.tracks[0].state,'UNVERIFIED');
 assert.equal(gate.apply(v,3000).tracking.tracks[0].state,'VIOLATION');
 assert.equal(gate.apply(v,5001).tracking.tracks[0].state,'UNVERIFIED');
});
test('three experimental states show distinct color, ID, confidence and reason',()=>{
 for(const [state,color,reason] of [['COMPLIANT','#63d69b','POSITIVE_EVIDENCE'],['VIOLATION','#ff7979','NEGATIVE_EVIDENCE'],['UNVERIFIED','#e3b65f','MISSING_EVIDENCE']]){
  const html=render(result(state,reason));assert.match(html,/P-001/);assert.ok(html.includes(state)&&html.includes(color));assert.match(html,/92\.0/);assert.match(html,/mask 90\.0/);assert.ok(!html.includes('undefined'));
 }
});
test('unsupported requirements and Korean reasons are rendered explicitly',()=>{
 const value=result('UNVERIFIED','UNSUPPORTED_REQUIREMENT');value.tracking.unsupported_ppe=['GLOVES'];
 const html=render(value,'ko');assert.match(html,/GLOVES/);assert.match(html,/지원하지/);assert.match(html,/UNVERIFIED/);
});
test('explicit negative reasons show clear localized labels without inferring from missing evidence',()=>{
 const value=result('VIOLATION','NEGATIVE_EVIDENCE');
 assert.match(render(value),/MASK MISSING/);assert.match(render(value,'ko'),/마스크 미착용/);
 value.tracking.tracks[0].ppe.push({ppe:'HAIRNET',state:'VIOLATION',reason:'NEGATIVE_EVIDENCE'});
 assert.match(render(value),/MASK AND HAIRNET MISSING/);
 value.tracking.tracks[0].ppe[0].state='UNVERIFIED';
 assert.match(render(value),/HAIRNET MISSING/);
 value.tracking.tracks[0].state='UNVERIFIED';assert.doesNotMatch(render(value),/HAIRNET MISSING/);
});
test('raw debug values render as text and expired result does not claim zero tracks',()=>{
 const value=result();value.objects=[{class_name:'<img onerror=alert(1)>'}];
 const html=render(value);assert.ok(html.includes('&lt;img'));assert.ok(!html.includes('<img onerror'));
 assert.ok(render(null).includes('—'));
});
