'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Checkbox, Container, FormControlLabel, MenuItem, Paper, Select, Stack, Typography } from '@mui/material';
import { useLocale } from '../../components/locale-provider';
import { CameraSession } from '../../lib/live-camera';

const labels = ['mask_on_hairnet_on', 'mask_off_hairnet_on', 'mask_on_hairnet_off', 'mask_off_hairnet_off'] as const;
type Label = typeof labels[number];
type Capture = { id: string; label: Label; captured_at: string };
const copy = {
  en: { title: 'Dataset Capture', intro: 'Collect labeled webcam images for local evaluation only. These images are not training data.', consent: 'I confirm that every person visible has explicitly consented to capture and local storage.', start: 'Start Camera', stop: 'Stop Camera', label: 'Ground-truth label', capture: 'Capture Image', auto: 'Automatic capture every 2 seconds', count: 'Automatic captures this session', gallery: 'Captured images', delete: 'Delete', empty: 'No images captured yet.', error: 'Unable to access the camera or local dataset. Check permissions and run the local development server.', local: 'Images and labels are stored on this computer. Stop capturing if consent is withdrawn; delete any affected images below.', states: ['Mask on · Hairnet on', 'Mask off · Hairnet on', 'Mask on · Hairnet off', 'Mask off · Hairnet off'], back: 'Dashboard' },
  ko: { title: '데이터셋 촬영', intro: '로컬 평가를 위해 라벨이 지정된 웹캠 이미지를 수집합니다. 이 이미지는 학습 데이터가 아닙니다.', consent: '화면에 보이는 모든 사람이 촬영 및 로컬 저장에 명시적으로 동의했음을 확인합니다.', start: '카메라 시작', stop: '카메라 중지', label: '정답 라벨', capture: '이미지 촬영', auto: '2초마다 자동 촬영', count: '이번 세션의 자동 촬영', gallery: '촬영된 이미지', delete: '삭제', empty: '아직 촬영된 이미지가 없습니다.', error: '카메라 또는 로컬 데이터셋에 접근할 수 없습니다. 권한과 로컬 개발 서버를 확인하세요.', local: '이미지와 라벨은 이 컴퓨터에 저장됩니다. 동의가 철회되면 촬영을 중지하고 해당 이미지를 아래에서 삭제하세요.', states: ['마스크 착용 · 위생모 착용', '마스크 미착용 · 위생모 착용', '마스크 착용 · 위생모 미착용', '마스크 미착용 · 위생모 미착용'], back: '대시보드' },
};

export default function DatasetCapturePage() {
  const { locale, setLocale } = useLocale(); const t = copy[locale];
  const [consent, setConsent] = useState(false); const [camera, setCamera] = useState(false); const [opening, setOpening] = useState(false);
  const [auto, setAuto] = useState(false); const [autoCount, setAutoCount] = useState(0); const [label, setLabel] = useState<Label>(labels[0]);
  const [images, setImages] = useState<Capture[]>([]); const [error, setError] = useState(''); const [saving, setSaving] = useState(false);
  const video = useRef<HTMLVideoElement>(null); const canvas = useRef<HTMLCanvasElement>(null); const session = useRef<CameraSession | null>(null);
  const sessionId = useRef(''); const generation = useRef(0); const busy = useRef(false); const active = useRef(true); const consentRef = useRef(false);
  async function refresh() { const r = await fetch('/api/dataset-capture', { cache: 'no-store' }); if (!r.ok) throw Error(); const data = await r.json(); if (active.current) setImages(data.images); }
  function stop() { generation.current++; session.current?.stop(); if (video.current) { video.current.pause(); video.current.srcObject = null; } setCamera(false); setOpening(false); setAuto(false); }
  useEffect(() => {
    active.current = true; session.current = new CameraSession(); void refresh().catch(() => setError('error'));
    const leave = () => { generation.current++; session.current?.stop(); }; const hidden = () => { if (document.hidden) { leave(); setCamera(false); setOpening(false); setAuto(false); } };
    window.addEventListener('pagehide', leave); document.addEventListener('visibilitychange', hidden);
    return () => { active.current = false; leave(); window.removeEventListener('pagehide', leave); document.removeEventListener('visibilitychange', hidden); };
  }, []);
  async function start() {
    if (opening || camera) return; const current = ++generation.current; setOpening(true); setError('');
    try { const stream = await session.current?.start(c => navigator.mediaDevices.getUserMedia(c));
      if (!stream || !active.current || generation.current !== current || !video.current) return;
      video.current.srcObject = stream; await video.current.play();
      if (generation.current !== current || !active.current) return;
      stream.getVideoTracks().forEach(track => track.addEventListener('ended', () => { if (generation.current === current) stop(); }, { once: true }));
      sessionId.current = crypto.randomUUID(); setAutoCount(0); setCamera(true);
    } catch { if (generation.current === current) { session.current?.stop(); setError('error'); } }
    finally { if (active.current && generation.current === current) setOpening(false); }
  }
  async function capture(automatic: boolean) {
    if (!camera || !consent || busy.current || !video.current || !canvas.current || (automatic && autoCount >= 20)) return;
    const v = video.current; if (!v.videoWidth || !v.videoHeight) return; const current = generation.current;
    busy.current = true; setSaving(true);
    try {
      const c = canvas.current; c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d')?.drawImage(v, 0, 0);
      const blob = await new Promise<Blob | null>(resolve => c.toBlob(resolve, 'image/jpeg', .92));
      if (!blob) throw Error();
      if (!consentRef.current || !active.current || generation.current !== current) return;
      const form = new FormData(); form.set('image', blob, 'capture.jpg'); form.set('label', label); form.set('consent', 'true'); form.set('session', sessionId.current); form.set('automatic', String(automatic));
      const r = await fetch('/api/dataset-capture', { method: 'POST', body: form }); if (!r.ok) throw Error();
      if (automatic) setAutoCount(n => n + 1); await refresh();
    } catch { setAuto(false); setError('error'); }
    finally { busy.current = false; if (active.current) setSaving(false); }
  }
  useEffect(() => { if (!auto || !camera || !consent || autoCount >= 20) return; const timer = setInterval(() => { void capture(true); }, 2000); return () => clearInterval(timer); });
  async function remove(id: string) { try { const r = await fetch('/api/dataset-capture', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }); if (!r.ok) throw Error(); await refresh(); } catch { setError('error'); } }
  return <Container component="main" maxWidth="lg" lang={locale} sx={{ py: 5 }}>
    <Stack direction="row" justifyContent="space-between"><Button component={Link} href="/">← {t.back}</Button><Button variant="outlined" onClick={() => setLocale(locale === 'en' ? 'ko' : 'en')}>{locale === 'en' ? '한국어' : 'English'}</Button></Stack>
    <Typography variant="overline" color="primary">SAFEVISION / LOCAL EVALUATION</Typography><Typography variant="h1" sx={{ fontSize: { xs: 32, md: 48 }, mt: 1 }}>{t.title}</Typography><Typography color="text.secondary" mt={2}>{t.intro}</Typography>
    <Alert severity="info" sx={{ my: 3 }}>{t.local}</Alert>{error && <Alert severity="error" sx={{ mb: 2 }}>{t.error}</Alert>}
    <Paper variant="outlined" sx={{ p: 3 }}><FormControlLabel control={<Checkbox checked={consent} onChange={e => { consentRef.current = e.target.checked; setConsent(e.target.checked); if (!e.target.checked) setAuto(false); }} />} label={t.consent} />
      <Stack direction="row" gap={2} flexWrap="wrap" my={2}><Button variant="contained" disabled={camera || opening} onClick={start}>{t.start}</Button><Button variant="outlined" disabled={!camera && !opening} onClick={stop}>{t.stop}</Button></Stack>
      <Box component="video" ref={video} autoPlay muted playsInline sx={{ width: '100%', maxHeight: 500, background: '#0c1116', objectFit: 'contain', borderRadius: 1 }} /><canvas ref={canvas} hidden />
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={2} alignItems={{ sm: 'center' }} mt={2}><Typography id="capture-label">{t.label}</Typography><Select value={label} aria-labelledby="capture-label" onChange={e => setLabel(e.target.value as Label)}>{labels.map((v, i) => <MenuItem key={v} value={v}>{t.states[i]} — {v}</MenuItem>)}</Select><Button variant="contained" disabled={!consent || !camera || saving} onClick={() => void capture(false)}>{t.capture}</Button></Stack>
      <FormControlLabel control={<Checkbox checked={auto && autoCount < 20} disabled={!consent || !camera || autoCount >= 20} onChange={e => setAuto(e.target.checked)} />} label={t.auto} /><Typography color="text.secondary">{t.count}: {autoCount} / 20</Typography>
    </Paper>
    <Stack direction="row" gap={2} flexWrap="wrap" my={3}>{labels.map((v, i) => <Paper key={v} variant="outlined" sx={{ p: 2, flex: '1 1 200px' }}><Typography variant="body2">{t.states[i]}</Typography><Typography variant="h5">{images.filter(image => image.label === v).length}</Typography></Paper>)}</Stack>
    <Typography variant="h5" mb={2}>{t.gallery}</Typography>{!images.length && <Typography color="text.secondary">{t.empty}</Typography>}
    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 2 }}>{[...images].reverse().map(image => <Paper key={image.id} variant="outlined" sx={{ p: 1.5 }}><Box component="img" src={`/api/dataset-capture?image=${encodeURIComponent(image.id)}`} alt={image.label} sx={{ width: '100%', height: 150, objectFit: 'contain', background: '#0c1116' }} /><Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{image.label}</Typography><Button color="error" onClick={() => void remove(image.id)}>{t.delete}</Button></Paper>)}</Box>
  </Container>;
}
