import { HttpException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isRawDetection, MAX_FRAME_BYTES, MAX_IMAGE_BYTES, RawDetection, UploadedImage } from './detection.types';

function fail(status: number, code: string, message: string): never {
  throw new HttpException({ statusCode: status, code, message }, status);
}
export function validateImage(file: UploadedImage | undefined): asserts file is UploadedImage {
  if (!file || !file.buffer?.length) fail(400, 'image_required', 'A nonempty image is required');
  if (file.size > MAX_IMAGE_BYTES || file.buffer.length > MAX_IMAGE_BYTES)
    fail(413, 'image_too_large', 'Image must not exceed 5 MiB');
  const b = file.buffer;
  const png = b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpeg = b.length >= 3 && b[0] === 255 && b[1] === 216 && b[2] === 255;
  if (!(file.mimetype === 'image/png' && png) && !(file.mimetype === 'image/jpeg' && jpeg))
    fail(415, 'unsupported_image', 'Upload a JPEG or PNG with matching content and MIME type');
}
export function validateFrame(file: UploadedImage | undefined): asserts file is UploadedImage {
  if (file && (file.size > MAX_FRAME_BYTES || file.buffer?.length > MAX_FRAME_BYTES))
    fail(413, 'frame_too_large', 'JPEG frame must not exceed 512 KiB');
  validateImage(file);
  if (file.mimetype !== 'image/jpeg') fail(415, 'unsupported_frame', 'Webcam frames must be JPEG');
}
async function boundedBody(response: Response, maximum: number): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader) fail(502, 'invalid_ai_response', 'AI service returned an invalid response');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maximum) fail(502, 'invalid_ai_response', 'AI response exceeded the response limit');
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  return Buffer.concat(chunks);
}

@Injectable()
export class DetectionService {
  constructor(private readonly config: ConfigService) {}

  private async forward(file: UploadedImage | undefined, annotated: boolean, signal?: AbortSignal): Promise<Uint8Array> {
    validateImage(file);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(file.buffer)], { type: file.mimetype }),
      file.mimetype === 'image/png' ? 'upload.png' : 'upload.jpg');
    return this.request(`api/v1/detect/image${annotated ? '/annotated' : ''}`, { method: 'POST', body: form, signal }, annotated);
  }

  // Server-side only: controllers never accept an upstream URL/path from callers.
  async request(path: string, init: RequestInit, annotated = false): Promise<Uint8Array> {
    if (!/^api\/v1\/(?:detect\/image(?:\/annotated)?|tracking\/sessions(?:\/[0-9a-f-]{36}(?:\/frame\?sequence=[1-9][0-9]{0,9})?)?)$/i.test(path))
      fail(503, 'ai_not_configured', 'Invalid internal AI route');
    const configured = this.config.get<string>('AI_SERVICE_URL');
    if (!configured) fail(503, 'ai_not_configured', 'AI service URL is not configured');
    let endpoint: URL;
    try {
      const base = new URL(configured.endsWith('/') ? configured : `${configured}/`);
      if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash)
        throw new Error('Invalid service URL');
      endpoint = new URL(path, base);
    } catch { fail(503, 'ai_not_configured', 'AI service URL is invalid'); }
    try {
      const response = await fetch(endpoint, {
        ...init, redirect: 'error', signal: init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
      });
      if (response.status === 204) {
        if (init.method !== 'DELETE') fail(502, 'invalid_ai_response', 'Unexpected empty AI response');
        return new Uint8Array();
      }
      const bytes = await boundedBody(response, annotated && response.ok ? 32 * 1024 * 1024 : 1024 * 1024);
      if (!response.ok) {
        let code = 'ai_request_failed';
        try {
          const payload = JSON.parse(Buffer.from(bytes).toString()) as { detail?: { code?: string } };
          if (['model_missing', 'model_invalid', 'model_not_ready'].includes(payload.detail?.code ?? ''))
            code = payload.detail!.code!;
        } catch { /* Upstream details are deliberately not exposed. */ }
        const status = [400, 404, 409, 413, 415, 422, 429, 503].includes(response.status) ? response.status : 502;
        fail(status, code, status === 503 ? 'AI model is unavailable; check the local model service' : 'AI service could not process the image');
      }
      if (annotated) {
        if (!response.headers.get('content-type')?.startsWith('image/jpeg') || bytes[0] !== 255 || bytes[1] !== 216)
          fail(502, 'invalid_ai_response', 'AI service returned an invalid annotated image');
      } else if (!response.headers.get('content-type')?.includes('application/json')) {
        fail(502, 'invalid_ai_response', 'AI service returned invalid JSON');
      }
      return bytes;
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name))
        fail(504, 'ai_timeout', 'AI service timed out');
      fail(503, 'ai_unavailable', 'AI service is unavailable');
    }
  }

  async detect(file: UploadedImage | undefined, signal?: AbortSignal): Promise<RawDetection> {
    const bytes = await this.forward(file, false, signal);
    let result: unknown;
    try { result = JSON.parse(Buffer.from(bytes).toString()); }
    catch { fail(502, 'invalid_ai_response', 'AI service returned invalid JSON'); }
    if (!isRawDetection(result)) fail(502, 'invalid_ai_response', 'AI prediction format is invalid');
    // Return only the documented raw contract, never arbitrary upstream metadata.
    return {
      prediction_type: 'raw_model_predictions', image_width: result.image_width,
      image_height: result.image_height, inference_duration_ms: result.inference_duration_ms,
      objects: result.objects.map(o => ({ class_id: o.class_id, class_name: o.class_name,
        confidence: o.confidence, bounding_box: { x1: o.bounding_box.x1, y1: o.bounding_box.y1, x2: o.bounding_box.x2, y2: o.bounding_box.y2 } })),
      safety_notice: 'Raw predictions only. No safety verdict. Gloves, protective coats and safety footwear are unsupported.',
    };
  }
  async annotated(file: UploadedImage | undefined): Promise<Buffer> {
    return Buffer.from(await this.forward(file, true));
  }
}
