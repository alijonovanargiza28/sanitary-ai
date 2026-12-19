export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGE_PIXELS = 16_000_000;
export interface DetectionResponse {
  prediction_type: 'raw_model_predictions';
  image_width: number; image_height: number; inference_duration_ms: number;
  objects: { class_id: number; class_name: string; confidence: number;
    bounding_box: { x1: number; y1: number; x2: number; y2: number } }[];
}
export class DetectionError extends Error {
  constructor(public readonly code: string) { super(code); }
}
export function validateFile(file: Pick<File, 'size' | 'type'>): void {
  if (!['image/jpeg', 'image/png'].includes(file.type)) throw new DetectionError('unsupported');
  if (file.size === 0) throw new DetectionError('invalid');
  if (file.size > MAX_IMAGE_BYTES) throw new DetectionError('tooLarge');
}
export async function requestDetection(file: File, base: string | undefined, signal: AbortSignal, kind: 'image' | 'frame' = 'image'): Promise<DetectionResponse> {
  if (!base) throw new DetectionError('configuration');
  let url: URL;
  try {
    url = new URL(`${base.replace(/\/$/, '')}/api/v1/detect/${kind}`);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error();
  } catch { throw new DetectionError('configuration'); }
  const body = new FormData(); body.append('file', file);
  let response: Response;
  try { response = await fetch(url, { method: 'POST', body, signal, cache: 'no-store', credentials: 'omit' }); }
  catch { throw new DetectionError(signal.aborted ? 'timeout' : 'network'); }
  if (!response.ok) {
    const errors: Record<number, string> = { 400: 'invalid', 413: 'tooLarge', 415: 'unsupported', 422: 'invalid', 502: 'invalidResponse', 503: 'modelUnavailable', 504: 'timeout' };
    throw new DetectionError(errors[response.status] ?? 'failed');
  }
  const result: DetectionResponse = await response.json().catch(() => { throw new DetectionError('invalidResponse'); });
  if (!result || result.prediction_type !== 'raw_model_predictions' || !Array.isArray(result.objects)
      || !Number.isInteger(result.image_width) || result.image_width <= 0
      || !Number.isInteger(result.image_height) || result.image_height <= 0
      || !Number.isFinite(result.inference_duration_ms)) throw new DetectionError('invalidResponse');
  return result;
}
export function drawPredictionImage(canvas: HTMLCanvasElement, bitmap: ImageBitmap, data: DetectionResponse, annotated: boolean, minConfidence = 0): void {
  if (bitmap.width !== data.image_width || bitmap.height !== data.image_height) throw new DetectionError('orientation');
  canvas.width = bitmap.width; canvas.height = bitmap.height;
  const context = canvas.getContext('2d');
  if (!context) throw new DetectionError('failed');
  context.drawImage(bitmap, 0, 0);
  if (!annotated) return;
  const scale = Math.max(1, bitmap.width / 640);
  const size = 11 * scale;
  context.lineWidth = 2 * scale; context.font = `bold ${size}px Arial`;
  const labels: Record<string, string> = {
    hairnet: 'Hairnet', mask: 'Mask',
    no_hairnet: 'Possible no hairnet', no_mask: 'Possible no mask',
    person: 'Person',
  };
  const occupied: {x:number;y:number;w:number;h:number}[] = [];
  for (const object of data.objects.filter(o => o.confidence >= minConfidence)) {
    const b = object.bounding_box;
    const colors: Record<string, string> = { person: '#3b82f6', mask: '#22c55e', hairnet: '#14b8a6', no_mask: '#f59e0b', no_hairnet: '#f59e0b' };
    const color = colors[object.class_name] ?? '#64748b';
    context.strokeStyle = color;
    context.strokeRect(b.x1, b.y1, b.x2 - b.x1, b.y2 - b.y1);
    const label = `${labels[object.class_name] ?? object.class_name} ${(object.confidence * 100).toFixed(0)}%`;
    const height = size + 8 * scale;
    const width = Math.min(bitmap.width, context.measureText(label).width + 12 * scale);
    const x = Math.max(0, Math.min(b.x1, bitmap.width - width));
    // Prefer nearby free rows; omit a label if the image is too crowded.
    const candidates = [b.y1-height, b.y1, b.y2, ...Array.from({length: 8}, (_, i) => b.y1 + (i+1)*height)];
    const y = candidates.map(v => Math.max(0, Math.min(bitmap.height-height, v))).find(v => !occupied.some(r => x < r.x+r.w && x+width > r.x && v < r.y+r.h && v+height > r.y));
    if (y === undefined) continue;
    occupied.push({x,y,w:width,h:height});
    context.fillStyle = color; context.fillRect(x, y, width, height);
    context.fillStyle = '#ffffff'; context.fillText(label, x + 6 * scale, y + size + 2 * scale, Math.max(0, width - 12 * scale));
  }
}

// Spatial hints only. Still images cannot establish stable or verified PPE status.
export function associateImageEvidence(data: DetectionResponse) {
 const people = data.objects.map((object, index) => ({object,index})).filter(x => x.object.class_name === 'person' && x.object.confidence >= 0.6);
 return people.map(person => {
  const p=person.object.bounding_box;
  const evidence=data.objects.map((object,index)=>({object,index})).filter(({object})=>{
   if (object.class_name === 'person' || object.confidence < 0.6) return false;
   const b=object.bounding_box, cx=(b.x1+b.x2)/2, cy=(b.y1+b.y2)/2;
   const matches=people.filter(({object: candidate})=>{const c=candidate.bounding_box; const y=(cy-c.y1)/Math.max(1,c.y2-c.y1); const area=(b.x2-b.x1)*(b.y2-b.y1)/Math.max(1,(c.x2-c.x1)*(c.y2-c.y1)); const hair=object.class_name.includes('hairnet'); const overlap=Math.max(0,Math.min(b.x2,c.x2)-Math.max(b.x1,c.x1))*Math.max(0,Math.min(b.y2,c.y2)-Math.max(b.y1,c.y1))/Math.max(1,(b.x2-b.x1)*(b.y2-b.y1)); return cx>=c.x1 && cx<=c.x2 && y >= (hair?0:0.1) && y <= (hair?0.35:0.55) && area<=0.25 && (b.y2-b.y1)/Math.max(1,c.y2-c.y1)<=0.35 && overlap>=0.8;});
   return matches.length===1 && matches[0].index===person.index && cx>=p.x1 && cx<=p.x2;
  });
  return {person, evidence};
 });
}
