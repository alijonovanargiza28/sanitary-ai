export const MAX_FRAME_BYTES = 512 * 1024;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const CLASS_NAMES = ['hairnet', 'mask', 'no_hairnet', 'no_mask', 'person'] as const;
export interface UploadedImage { buffer: Buffer; mimetype: string; size: number }
export interface RawDetection {
  prediction_type: 'raw_model_predictions';
  image_width: number;
  image_height: number;
  inference_duration_ms: number;
  objects: { class_id: number; class_name: string; confidence: number;
    bounding_box: { x1: number; y1: number; x2: number; y2: number } }[];
  safety_notice: string;
}
export function isRawDetection(value: unknown): value is RawDetection {
  if (!value || typeof value !== 'object') return false;
  const v = value as RawDetection;
  const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
  return v.prediction_type === 'raw_model_predictions'
    && Number.isInteger(v.image_width) && v.image_width > 0
    && Number.isInteger(v.image_height) && v.image_height > 0
    && v.image_width * v.image_height <= 40_000_000
    && finite(v.inference_duration_ms) && v.inference_duration_ms >= 0
    && typeof v.safety_notice === 'string'
    && Array.isArray(v.objects) && v.objects.length <= 1000
    && v.objects.every(o => {
      if (!o || !Number.isInteger(o.class_id) || o.class_id < 0 || o.class_id >= CLASS_NAMES.length || CLASS_NAMES[o.class_id] !== o.class_name
          || !finite(o.confidence) || o.confidence < 0 || o.confidence > 1) return false;
      const b = o.bounding_box;
      return b && [b.x1, b.y1, b.x2, b.y2].every(finite)
        && b.x1 >= 0 && b.y1 >= 0 && b.x2 >= b.x1 && b.y2 >= b.y1
        && b.x2 <= v.image_width && b.y2 <= v.image_height;
    });
}
