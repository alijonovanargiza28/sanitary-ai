import type { TrackedDetection } from '../detection/tracking.types';
export type IncidentAction = { kind: 'OPEN' | 'RESOLVED' | 'LOST_TRACKING'; key: string; track: string; ppe: 'HAIRNET' | 'MASK'; confidence: number; firstAt: number; at: number };
type Candidate = { track: string; ppe: 'HAIRNET' | 'MASK'; first: number; last: number; correction: number | null; active: boolean; box: { x1:number;y1:number;x2:number;y2:number }; confidence: number };
export class IncidentEngine {
 private candidates = new Map<string, Candidate>();
 private last = -Infinity;
 private quarantined = new Set<string>();
 constructor(readonly delayMs = 3000, readonly gapMs = 1500, readonly lostMs = 3000) {
  if (![delayMs,gapMs,lostMs].every(Number.isFinite) || delayMs < 3000 || gapMs <= 0 || lostMs < gapMs) throw new Error('Invalid incident timing policy');
 }
 private overlap(a:Candidate['box'],b:Candidate['box']) {
  const area=(v:Candidate['box'])=>Math.max(0,v.x2-v.x1)*Math.max(0,v.y2-v.y1);
  const intersection=Math.max(0,Math.min(a.x2,b.x2)-Math.max(a.x1,b.x1))*Math.max(0,Math.min(a.y2,b.y2)-Math.max(a.y1,b.y1));
  return intersection/Math.max(1,area(a)+area(b)-intersection);
 }
 update(data:TrackedDetection,now:number):IncidentAction[] {
  if (!Number.isFinite(now)||now<=this.last) throw new Error('Observations must be ordered');
  this.last=now;
  const actions:IncidentAction[]=[];
  const seen=new Set<string>();
  for(const t of data.tracking.tracks) {
   if(t.reason==='TRACK_AMBIGUOUS'){
    this.quarantined.add(t.tracking_id);
    for(const [key,c]of this.candidates)if(c.track===t.tracking_id){if(c.active)actions.push(this.action('LOST_TRACKING',key,c,now));this.candidates.delete(key);}
   }
   if(this.quarantined.has(t.tracking_id))continue;
   if(!t.observed||!t.confirmed||['TRACK_AMBIGUOUS','AMBIGUOUS_ASSOCIATION','CONFLICTING_EVIDENCE'].includes(t.reason))continue;
   for(const item of t.ppe) {
    if(!item.supported || (item.ppe!=='HAIRNET'&&item.ppe!=='MASK'))continue;
    const negative=item.ppe==='MASK'?'no_mask':'no_hairnet';
    const positive=item.ppe==='MASK'?'mask':'hairnet';
    const associated=(name:string)=>t.associations.some(a=>a.ppe===item.ppe&&a.class_name===name&&a.confidence>=0.6);
    const bad=t.state==='VIOLATION'&&item.state==='VIOLATION'&&item.reason==='NEGATIVE_EVIDENCE'&&associated(negative)&&!associated(positive);
    const good=item.state==='COMPLIANT'&&item.reason==='POSITIVE_EVIDENCE'&&associated(positive)&&!associated(negative);
    const key=`${t.tracking_id}:${item.ppe}`;
    let c=this.candidates.get(key);
    if(c&&(this.overlap(c.box,t.bounding_box)<0.5 || (c.active && now-c.last>=this.lostMs))) {
     if(c.active)actions.push(this.action('LOST_TRACKING',key,c,now));
     this.candidates.delete(key);this.quarantined.add(t.tracking_id);c=undefined;
     // Never transfer an incident/correction across an implausible jump.
     continue;
    }
    if(!c&&bad){c={track:t.tracking_id,ppe:item.ppe,first:now,last:now,correction:null,active:false,box:t.bounding_box,confidence:item.confidence??0};this.candidates.set(key,c);}
    if(!c)continue;
    seen.add(key);
    const gap=now-c.last>this.gapMs;
    c.last=now;c.box=t.bounding_box;
    if(bad){if(gap)c.first=now;c.correction=null;c.confidence=Math.min(c.confidence,item.confidence??0);
     if(!c.active&&now-c.first>=this.delayMs){c.active=true;actions.push(this.action('OPEN',key,c,now));}
    }else if(good&&c.active){if(gap)c.correction=null;c.correction??=now;
     if(now-c.correction>=this.delayMs){actions.push(this.action('RESOLVED',key,c,now));this.candidates.delete(key);}
    }else{c.correction=null;if(!c.active)this.candidates.delete(key);}
   }
  }
  for(const [key,c] of this.candidates){if(seen.has(key))continue;c.correction=null;
   if(!c.active)this.candidates.delete(key);
   else if(now-c.last>=this.lostMs){actions.push(this.action('LOST_TRACKING',key,c,now));this.candidates.delete(key);}
  }
  return actions;
 }
 private action(kind:IncidentAction['kind'],key:string,c:Candidate,at:number):IncidentAction{return {kind,key,track:c.track,ppe:c.ppe,confidence:c.confidence,firstAt:c.first,at};}
 close(now:number):IncidentAction[]{const actions=[...this.candidates].filter(([,c])=>c.active).map(([key,c])=>this.action('LOST_TRACKING',key,c,now));this.candidates.clear();return actions;}
}
