import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const root = path.resolve(process.cwd(), '../ai-service/datasets/webcam-evaluation');
const labels = ['mask_on_hairnet_on', 'mask_off_hairnet_on', 'mask_on_hairnet_off', 'mask_off_hairnet_off'] as const;
type Label = typeof labels[number];
type Entry = { id: string; label: Label; file: string; captured_at: string; consent: true; session: string; automatic: boolean };
const manifest = path.join(root, 'manifest.json');
let queue: Promise<unknown> = Promise.resolve();
const automaticCounts = new Map<string, number>();
function serial<T>(fn: () => Promise<T>): Promise<T> { const result = queue.then(fn, fn); queue = result.catch(() => {}); return result; }
function allowed(req: Request) {
  if (process.env.NODE_ENV !== 'development') return false;
  const host = req.headers.get('host');
  if (!host || !/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host)) return false;
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try { const url = new URL(origin); return url.protocol === 'http:' && url.host === host; } catch { return false; }
}
function sameOrigin(req: Request) { return !!req.headers.get('origin') && allowed(req); }
async function readEntries(): Promise<Entry[]> {
  try { const value = JSON.parse(await readFile(manifest, 'utf8')); if (!Array.isArray(value.images)) throw new Error('Invalid manifest'); return value.images; }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; }
}
async function saveEntries(images: Entry[]) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const temp = path.join(root, `.manifest-${randomUUID()}.tmp`);
  await writeFile(temp, JSON.stringify({ version: 1, images }, null, 2) + '\n', { mode: 0o600 });
  await rename(temp, manifest);
}
function forbidden() { return Response.json({ error: 'Local development only' }, { status: 403 }); }
export async function GET(req: Request) {
  if (!allowed(req)) return forbidden();
  try {
    const entries = await serial(readEntries);
    const id = new URL(req.url).searchParams.get('image');
    if (!id) return Response.json({ images: entries }, { headers: { 'Cache-Control': 'no-store' } });
    const entry = entries.find(item => item.id === id && labels.includes(item.label) && item.file === `${item.label}/${item.id}.jpg`);
    if (!entry) return new Response(null, { status: 404 });
    return new Response(await readFile(path.join(root, entry.file)), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  } catch { return Response.json({ error: 'Cannot read dataset' }, { status: 500 }); }
}
export async function POST(req: Request) {
  if (!sameOrigin(req)) return forbidden();
  try {
    if (Number(req.headers.get('content-length') || 0) > 6_000_000) return Response.json({ error: 'Image too large' }, { status: 413 });
    const form = await req.formData();
    const label = form.get('label'); const image = form.get('image'); const session = form.get('session');
    if (form.get('consent') !== 'true' || typeof label !== 'string' || !labels.includes(label as Label) || !(image instanceof File) || image.size > 5_000_000 || typeof session !== 'string' || !/^[a-f0-9-]{36}$/.test(session)) return Response.json({ error: 'Invalid capture' }, { status: 400 });
    const bytes = Buffer.from(await image.arrayBuffer());
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return Response.json({ error: 'Invalid JPEG' }, { status: 400 });
    const automatic = form.get('automatic') === 'true';
    return await serial(async () => {
      const entries = await readEntries();
      const previousAuto = Math.max(automaticCounts.get(session) ?? 0, entries.filter(e => e.session === session && e.automatic).length);
      if (automatic && previousAuto >= 20) return Response.json({ error: 'Automatic session limit reached' }, { status: 409 });
      const id = randomUUID(); const typed = label as Label; const file = `${typed}/${id}.jpg`;
      const entry: Entry = { id, label: typed, file, captured_at: new Date().toISOString(), consent: true, session, automatic };
      await mkdir(path.join(root, typed), { recursive: true, mode: 0o700 });
      await writeFile(path.join(root, file), bytes, { mode: 0o600, flag: 'wx' });
      try { await saveEntries([...entries, entry]); } catch (e) { await unlink(path.join(root, file)).catch(() => {}); throw e; }
      if (automatic) automaticCounts.set(session, previousAuto + 1);
      return Response.json(entry, { status: 201 });
    });
  } catch { return Response.json({ error: 'Cannot save capture' }, { status: 500 }); }
}
export async function DELETE(req: Request) {
  if (!sameOrigin(req)) return forbidden();
  try {
    const { id } = await req.json();
    return await serial(async () => {
      const entries = await readEntries(); const entry = entries.find(item => item.id === id && labels.includes(item.label) && item.file === `${item.label}/${item.id}.jpg`);
      if (!entry) return new Response(null, { status: 404 });
      await unlink(path.join(root, entry.file));
      await saveEntries(entries.filter(item => item.id !== id));
      return new Response(null, { status: 204 });
    });
  } catch { return Response.json({ error: 'Cannot delete capture' }, { status: 500 }); }
}
