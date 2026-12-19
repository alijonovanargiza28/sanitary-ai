'use client';
import Link from 'next/link';
import { IncidentConsole } from '../../components/incident-console';
import { authStore, incidentFetch, type IncidentCamera } from '../../lib/incidents';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Alert, Box, Button, Chip, Container, Paper, Stack, Typography, FormControl, InputLabel, Select, MenuItem } from '@mui/material';
import { useLocale } from '../../components/locale-provider';
import { dictionaries } from '../../locales';
import { DetectionError } from '../../lib/detection';
import { TrackingClient, type TrackedDetection, ROOM_CODES, assessmentColor, violationLabel, VisualViolationGate } from '../../lib/tracking';
import { TrackingAssessments } from '../../components/tracking-display';
import { CameraSession, FrameLoop, cameraError, captureFrame, exclusiveFrame } from '../../lib/live-camera';

export default function LiveCameraPage() {
  const auth = useSyncExternalStore(authStore.subscribe, authStore.get, () => null);
  const [managed, setManaged] = useState(false);
  const [cameras, setCameras] = useState<IncidentCamera[]>([]);
  const [cameraId, setCameraId] = useState('');
  const { locale } = useLocale();
  const t = dictionaries[locale].live;
  const detectionText = dictionaries[locale].detection;
  const [camera, setCamera] = useState(false);
  const [opening, setOpening] = useState(false);
  const [permissionCancelled, setPermissionCancelled] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [connection, setConnection] = useState('idle');
  const [error, setError] = useState('');
  const [result, setResult] = useState<TrackedDetection | null>(null);
  const [room, setRoom] = useState<string>(ROOM_CODES[0]);
  const tracker = useRef<TrackingClient | null>(null);
  const a = dictionaries[locale].assessment;
  const [metrics, setMetrics] = useState<{ inference: number; total: number } | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const capture = useRef<HTMLCanvasElement>(null);
  const session = useRef<CameraSession | null>(null);
  const loop = useRef<FrameLoop<TrackedDetection> | null>(null);
  const alive = useRef(false);
  const cameraGeneration = useRef(0);
  const expires = useRef<ReturnType<typeof setTimeout> | null>(null);
  const violationGate = useRef(new VisualViolationGate());
  const stopRef = useRef<() => void>(() => {});

  function clearOverlay() {
    violationGate.current.clear();
    if (expires.current) clearTimeout(expires.current);
    expires.current = null;
    setResult(null);
    if (capture.current) { capture.current.width = 0; capture.current.height = 0; }
  }
  function stopDetection() {
    loop.current?.stop(); tracker.current?.close(); setDetecting(false); setConnection('idle'); clearOverlay();
  }
  function stopCamera() {
    cameraGeneration.current++;
    if (opening) setPermissionCancelled(true);
    stopDetection(); session.current?.stop();
    if (video.current) { video.current.pause(); video.current.srcObject = null; }
    setCamera(false); setMetrics(null);
  }

  useEffect(() => {
    alive.current = true;
    const previewElement = video.current;
    const captureElement = capture.current;
    session.current = new CameraSession();
    tracker.current = new TrackingClient(process.env.NEXT_PUBLIC_BACKEND_URL, ROOM_CODES[0]);
    loop.current = new FrameLoop<TrackedDetection>({
      capture: async () => video.current && capture.current ? captureFrame(video.current, capture.current) : null,
      send: (file, signal) => {
        if (!tracker.current) throw new DetectionError('sessionExpired');
        return tracker.current.send(file, signal);
      },
      exclusive: exclusiveFrame,
      result: (data, latency) => {
        if (!alive.current) return;
        setResult(violationGate.current.apply(data, performance.now())); setConnection('connected');
        setMetrics({ inference: data.inference_duration_ms, total: latency });
        if (expires.current) clearTimeout(expires.current);
        // Never leave stale boxes over a moving live feed indefinitely.
        expires.current = setTimeout(() => { violationGate.current.clear(); if (alive.current) setResult(null); }, 1500);
      },
      error: caught => {
        if (!alive.current) return;
        tracker.current?.close(); setDetecting(false); setResult(null); setConnection('disconnected');
        setError(caught instanceof DetectionError ? caught.code : 'failed');
      },
    });
    const leave = () => stopRef.current();
    const hide = () => { if (document.hidden) leave(); };
    window.addEventListener('pagehide', leave);
    document.addEventListener('visibilitychange', hide);
    return () => {
      alive.current = false;
      loop.current?.stop(); tracker.current?.close(); session.current?.stop();
      if (expires.current) clearTimeout(expires.current);
      const element = previewElement;
      if (element) { element.pause(); element.srcObject = null; }
      const canvas = captureElement;
      if (canvas) { canvas.width = 0; canvas.height = 0; }
      window.removeEventListener('pagehide', leave);
      document.removeEventListener('visibilitychange', hide);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    if (auth) void incidentFetch('incidents/cameras', { signal: controller.signal }).then(r => r.json()).then(setCameras).catch(() => { if (!controller.signal.aborted) setError('failed'); });
    return () => controller.abort();
  }, [auth]);
  useEffect(() => {
    const stopped = !auth ? setTimeout(() => stopRef.current(), 0) : null;
    const timer = auth ? setTimeout(() => { stopRef.current(); authStore.set(null); }, Math.max(0, auth.expiresAt-Date.now())) : null;
    return () => { if (timer) clearTimeout(timer); if (stopped) clearTimeout(stopped); };
  }, [auth]);

  async function startCamera() {
    if (opening || camera) return;
    const generation = ++cameraGeneration.current;
    setError(''); setPermissionCancelled(false); setOpening(true);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new DetectionError('browserUnsupported');
      const stream = await session.current?.start(constraints => navigator.mediaDevices.getUserMedia(constraints));
      if (!stream || !alive.current || generation !== cameraGeneration.current) return;
      if (!video.current) { session.current?.stop(); return; }
      video.current.srcObject = stream;
      await video.current.play();
      // Stop/route changes can happen while play() is pending.
      if (!alive.current || video.current?.srcObject !== stream) return;
      stream.getVideoTracks().forEach(track => track.addEventListener('ended', () => { if (alive.current) stopRef.current(); }, { once: true }));
      setCamera(true);
    } catch (caught) {
      session.current?.stop();
      if (video.current) video.current.srcObject = null;
      if (alive.current && generation === cameraGeneration.current) setError(caught instanceof DetectionError ? caught.code : cameraError(caught));
    } finally { if (alive.current) setOpening(false); }
  }
  function startDetection() {
    if (!camera || detecting) return;
    tracker.current?.close();
    if (managed && (!auth || !cameraId)) { setError('failed'); return; }
    tracker.current = new TrackingClient(process.env.NEXT_PUBLIC_BACKEND_URL, room, managed && auth ? { token: auth.token, cameraId } : undefined);
    setError(''); setDetecting(true); setConnection('connecting'); setMetrics(null);
    loop.current?.start();
  }
  // Latest stop handler is used by track/page lifecycle events without stale state.
  useEffect(() => { stopRef.current = stopCamera; });
  const errorText = error in a ? a[error as keyof Omit<typeof a, 'reasons' | 'states'>] : error in t ? t[error as keyof typeof t]
    : error in detectionText ? detectionText[error as keyof typeof detectionText] : t.failed;
  const permissionText = permissionCancelled ? t.permissionCancelled : t.requesting;
  const connectionText = connection in t ? t[connection as keyof typeof t] : t.idle;

  return <Container component="main" maxWidth="lg" lang={locale} sx={{ py: { xs: 3, md: 4 } }}>
    <Typography variant="overline" color="primary">SANITARI / LIVE · 2 FPS</Typography>
    <Typography variant="h1" sx={{ fontSize: { xs: 32, md: 48 }, mt: 1 }}>{t.title}</Typography>
    <Typography color="text.secondary" mt={2}>{t.subtitle}</Typography>
      <Alert severity="warning" sx={{ mt: 3 }}>{a.experimental}<br />{detectionText.unsupportedNotice}<br />{locale === 'en' ? 'Live Camera uses the YOLO model only. The separate experimental still-image face classifier does not trigger live violations.' : '라이브 카메라는 YOLO 모델만 사용합니다. 별도의 실험적인 정지 이미지 얼굴 분류기는 라이브 위반을 발생시키지 않습니다.'}<br />{managed ? (locale === 'en' ? 'Incident mode: confirmed violation and verified correction snapshots are stored privately. No continuous recording.' : '사고 모드: 확인된 미착용 및 교정 스냅샷을 비공개 저장합니다. 연속 녹화는 하지 않습니다.') : t.privacy}</Alert>
    <Paper variant="outlined" sx={{ p: 3, my: 3 }}>
      <Button component={Link} href="/incidents">{locale === 'en' ? 'Incident dashboard / Sign in' : '사고 대시보드 / 로그인'}</Button>
      {auth && <Button disabled={camera || opening || detecting} onClick={() => { setManaged(!managed); setCameraId(''); }}>{managed ? (locale === 'en' ? 'Incident mode ON' : '사고 모드 켜짐') : (locale === 'en' ? 'Enable incident mode' : '사고 모드 켜기')}</Button>}
      {managed && <FormControl fullWidth sx={{ my: 2 }}><InputLabel id="incident-camera">{locale === 'en' ? 'Registered camera' : '등록된 카메라'}</InputLabel><Select labelId="incident-camera" label={locale === 'en' ? 'Registered camera' : '등록된 카메라'} value={cameraId} disabled={camera || opening || detecting} onChange={e => { setCameraId(e.target.value); const selected = cameras.find(c => c.id === e.target.value); if (selected) setRoom(selected.room.code); }}>{cameras.map(c => <MenuItem key={c.id} value={c.id}>{c.room.name} / {c.name}</MenuItem>)}</Select></FormControl>}
      <FormControl fullWidth sx={{ mb: 3 }}><InputLabel id="live-room-label">{a.room}</InputLabel>
      <Select labelId="live-room-label" value={room} label={a.room} disabled={managed || camera || opening || detecting} onChange={event => setRoom(event.target.value)}>
        {!managed && <MenuItem value="DEMO_PPE">{locale === 'en' ? 'Demo PPE Policy (mask + hairnet)' : '데모 PPE 정책 (마스크 + 위생모)'}</MenuItem>}
        {ROOM_CODES.map((code, index) => <MenuItem key={code} value={code}>{dictionaries[locale].roomNames[index]}</MenuItem>)}
      </Select></FormControl>
      <Stack direction="row" flexWrap="wrap" gap={2} mb={3}>
        <Button variant="contained" disabled={camera || opening} onClick={startCamera}>{opening ? permissionText : t.startCamera}</Button>
        <Button variant="outlined" disabled={!camera && !opening} onClick={stopCamera}>{t.stopCamera}</Button>
        <Button variant="contained" disabled={!camera || detecting || (managed && (!auth || !cameraId))} onClick={startDetection}>{t.startDetection}</Button>
        <Button variant="outlined" disabled={!detecting} onClick={stopDetection}>{t.stopDetection}</Button>
      </Stack>
      <Stack direction="row" gap={1} flexWrap="wrap" mb={2} role="status" aria-live="polite">
        <Chip label={camera ? t.cameraOn : opening ? permissionText : t.cameraOff} variant="outlined" />
        <Chip label={connectionText} color={connection === 'connected' ? 'primary' : 'default'} />
      </Stack>
      {error && <Alert severity="error" role="alert" sx={{ mb: 2 }}>{errorText}</Alert>}
      <Box sx={{ position: 'relative', bgcolor: '#05090d', minHeight: 160, borderRadius: 2, overflow: 'hidden' }}>
        <Box component="video" ref={video} autoPlay playsInline muted aria-label={t.preview}
          sx={{ display: camera ? 'block' : 'none', width: '100%', height: 'auto' }} />
        {!camera && <Typography sx={{ p: 4 }} color="text.secondary">{opening ? permissionText : t.ready}</Typography>}
        {camera && result && <Box component="svg" viewBox={`0 0 ${result.image_width} ${result.image_height}`}
          preserveAspectRatio="none" aria-label={t.overlay} sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}>
          {result.tracking.tracks.filter(person => person.observed).map(person => {
            const b = person.bounding_box;
            const color = assessmentColor(person.state);
            return <g key={person.tracking_id}><rect x={b.x1} y={b.y1} width={b.x2-b.x1} height={b.y2-b.y1} fill="none" stroke={color} strokeWidth="2" />
              <text x={b.x1+3} y={Math.max(14,b.y1-5)} fill={color} stroke="#0b1118" strokeWidth="3" paintOrder="stroke" fontSize="13">{person.tracking_id} {violationLabel(person, locale) ?? person.state} {(person.person_confidence*100).toFixed(0)}%</text>
              {person.associations.map((item,index) => <rect key={index} x={item.bounding_box.x1} y={item.bounding_box.y1} width={item.bounding_box.x2-item.bounding_box.x1} height={item.bounding_box.y2-item.bounding_box.y1} fill="none" stroke="#88bdeb" strokeDasharray="3 2" />)}
            </g>;
          })}
        </Box>}
      </Box>
      <Box component="canvas" ref={capture} hidden aria-hidden="true" />
      <TrackingAssessments result={result} locale={locale} />
      <Typography mt={2}>{t.inference}: {metrics ? `${metrics.inference.toFixed(1)} ms` : '—'} · {t.roundTrip}: {metrics ? `${metrics.total.toFixed(1)} ms` : '—'}</Typography>
      <Typography variant="body2" color="text.secondary" mt={1}>{t.sampling}</Typography>
      <Typography variant="body2" color="text.secondary" mt={1}>{managed ? (locale === 'en' ? 'Three-second continuous confirmation required. Uncertain identity ends incidents as LOST_TRACKING, never resolved. Experimental assessments; no face recognition or continuous video storage.' : '3초 연속 확인이 필요합니다. 불확실한 신원은 해결이 아닌 추적 손실로 처리됩니다. 실험적 평가이며 얼굴 인식이나 연속 영상 저장은 없습니다.') : a.disclaimer}</Typography>
    </Paper>
    {managed && auth && <IncidentConsole />}
  </Container>;
}
