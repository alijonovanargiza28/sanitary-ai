import { DetectionError, type DetectionResponse } from './detection';

export const FRAME_INTERVAL_MS = 500;
export const MAX_FRAME_BYTES = 512 * 1024;

export function cameraError(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  if (['NotAllowedError', 'PermissionDeniedError', 'SecurityError'].includes(name)) return 'permissionDenied';
  if (['NotFoundError', 'DevicesNotFoundError', 'OverconstrainedError'].includes(name)) return 'cameraUnavailable';
  if (['NotReadableError', 'TrackStartError'].includes(name)) return 'cameraBusy';
  return 'cameraFailed';
}
export function stopTracks(stream: Pick<MediaStream, 'getTracks'> | null): void {
  stream?.getTracks().forEach(track => track.stop());
}
export class CameraSession {
  private stream: MediaStream | null = null;
  private generation = 0;
  opening = false;

  async start(getMedia: (constraints: MediaStreamConstraints) => Promise<MediaStream>): Promise<MediaStream | null> {
    if (this.opening) return null;
    this.stop();
    const generation = this.generation;
    this.opening = true;
    try {
      const stream = await getMedia({ audio: false, video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' } });
      if (generation !== this.generation) { stopTracks(stream); return null; }
      this.stream = stream;
      return stream;
    } catch (error) {
      if (generation !== this.generation) return null;
      throw error;
    } finally { this.opening = false; }
  }
  stop(): void { this.generation++; stopTracks(this.stream); this.stream = null; }
}

interface LoopOptions<T extends DetectionResponse> {
  capture: () => Promise<File | null>;
  send: (file: File, signal: AbortSignal) => Promise<T>;
  result: (data: T, latencyMs: number) => void;
  error: (error: unknown) => void;
  exclusive: (work: () => Promise<void>) => Promise<void>;
}
export class FrameLoop<T extends DetectionResponse = DetectionResponse> {
  private timer: ReturnType<typeof setInterval> | null = null;
  private request: AbortController | null = null;
  private running = false;
  private busy = false;
  private generation = 0;
  constructor(private readonly options: LoopOptions<T>) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.generation++;
    this.timer = setInterval(() => { void this.tick(); }, FRAME_INTERVAL_MS);
    void this.tick();
  }
  stop(): void {
    this.running = false; this.generation++;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.request?.abort();
    // Keep busy until the previous capture/request settles, even after restart.
  }
  async tick(): Promise<void> {
    if (!this.running || this.busy) return;
    this.busy = true;
    const generation = this.generation;
    try {
      await this.options.exclusive(async () => {
        if (!this.running || generation !== this.generation) return;
        const controller = new AbortController(); this.request = controller;
        const timeout = setTimeout(() => controller.abort(), 10_000);
        try {
          const start = performance.now();
          const file = await this.options.capture();
          if (!file || !this.running || generation !== this.generation) return;
          if (controller.signal.aborted) throw new DetectionError('timeout');
          if (file.type !== 'image/jpeg' || file.size > MAX_FRAME_BYTES || !file.size) throw new DetectionError('frameTooLarge');
          const data = await this.options.send(file, controller.signal);
          if (!this.running || generation !== this.generation) return;
          if (controller.signal.aborted) throw new DetectionError('timeout');
          this.options.result(data, performance.now() - start);
        } finally { clearTimeout(timeout); this.request = null; }
      });
    } catch (error) {
      if (this.running && generation === this.generation) {
        this.stop(); this.options.error(error);
      }
    } finally { this.busy = false; }
  }
}

export async function captureFrame(video: HTMLVideoElement, canvas: HTMLCanvasElement): Promise<File | null> {
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;
  const ratio = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
  canvas.width = Math.max(1, Math.round(video.videoWidth * ratio));
  canvas.height = Math.max(1, Math.round(video.videoHeight * ratio));
  const context = canvas.getContext('2d');
  if (!context) throw new DetectionError('cameraFailed');
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.8));
  if (!blob) throw new DetectionError('cameraFailed');
  return new File([blob], 'frame.jpg', { type: 'image/jpeg' });
}

export async function exclusiveFrame(work: () => Promise<void>): Promise<void> {
  if (!navigator.locks) throw new DetectionError('browserUnsupported');
  // Same-origin tabs share this lock. ifAvailable drops work instead of queueing it.
  await navigator.locks.request('safevision-live-inference', { ifAvailable: true }, async lock => {
    if (lock) await work();
  });
}
