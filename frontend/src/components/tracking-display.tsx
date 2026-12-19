'use client';
import { Alert, Box, Chip, Divider, Paper, Stack, Typography } from '@mui/material';
import { dictionaries, type Locale } from '../locales';
import { type TrackedDetection, assessmentColor, violationLabel } from '../lib/tracking';

export function TrackingAssessments({ result, locale }: { result: TrackedDetection | null; locale: Locale }) {
 const a = dictionaries[locale].assessment;
 const reasonText = (code:string) => a.reasons[code as keyof typeof a.reasons] ?? code;
 return <>      <Typography variant="h6" mt={3}>{a.active}: {result?.tracking.active_tracks ?? '—'} · {a.observed}: {result ? result.tracking.tracks.filter(person => person.observed).length : '—'}</Typography>
      {result && <>
        <Typography color="text.secondary">{a.required}: {result.tracking.required_ppe.join(', ') || '—'}</Typography>
        {!!result.tracking.unsupported_ppe.length && <Alert severity="warning" sx={{ my: 2 }}>{a.unsupported}: {result.tracking.unsupported_ppe.join(', ')}</Alert>}
        <Stack spacing={2} mt={2}>{result.tracking.tracks.map(person => <Paper key={person.tracking_id} variant="outlined" sx={{ p: 2, borderLeft: `4px solid ${assessmentColor(person.state)}` }}>
          <Stack direction="row" justifyContent="space-between" gap={2}><Typography variant="h6">{person.tracking_id} · {person.confirmed ? a.confirmed : a.candidate}</Typography><Chip label={a.states[person.state]} sx={{ color: assessmentColor(person.state) }} /></Stack>
          <Typography mt={1}>{reasonText(person.reason)}</Typography>
          {violationLabel(person, locale) && <Typography color="error" fontWeight={700}>{violationLabel(person, locale)}</Typography>}
          <Typography variant="body2" color="text.secondary">{a.personConfidence}: {(person.person_confidence*100).toFixed(1)}% · {a.confidence}: {person.confidence === null ? '—' : `${(person.confidence*100).toFixed(1)}%`}</Typography>
          <Typography variant="body2" color="text.secondary">{a.lastConfirmed}: {person.last_confirmed_at ? new Date(person.last_confirmed_at).toLocaleTimeString(locale === 'ko' ? 'ko-KR' : 'en-US') : '—'}</Typography>
          <Divider sx={{ my: 1 }} />
          {person.ppe.map(item => <Typography key={item.ppe} variant="body2">{item.ppe}: {a.states[item.state]} · {reasonText(item.reason)}</Typography>)}
          <Typography variant="body2" mt={1}>{a.associated}: {person.associations.map(item => `${item.class_name} ${(item.confidence*100).toFixed(1)}%`).join(', ') || '—'}</Typography>
        </Paper>)}</Stack>
        <Box component="section" aria-label={locale === 'ko' ? '실시간 예측 진단' : 'Live prediction diagnostics'} sx={{ mt: 3 }}><Typography variant="h6">{locale === 'ko' ? '실시간 예측 진단' : 'Live prediction diagnostics'}</Typography>
          <Typography variant="body2" color="text.secondary">{locale === 'ko' ? '분석된 프레임' : 'Analyzed frame'}: {result.image_width} × {result.image_height}. {locale === 'ko' ? '모델 임계값 및 NMS 이전에 제거된 후보는 표시되지 않습니다.' : 'Candidates suppressed by the model confidence threshold or NMS are not shown.'}</Typography>
          {!result.objects.length && <Typography>{locale === 'ko' ? '현재 프레임에서 감지된 객체가 없습니다.' : 'No objects detected in this frame.'}</Typography>}
          {result.objects.map((object, index) => { const association = result.tracking.tracks.flatMap(track => track.associations.map(item => ({...item, track: track.tracking_id}))).find(item => item.detection_index === index); const filtered = [...result.tracking.filtered_people, ...(result.tracking.filtered_ppe ?? [])].find(item => item.detection_index === index); return <Typography key={index} variant="body2">{object.class_name} · {(object.confidence * 100).toFixed(1)}% · {association ? `${locale === 'ko' ? '연결됨' : 'associated'} ${association.track}` : filtered ? filtered.reason : object.class_name === 'person' ? (locale === 'ko' ? '사람 후보' : 'person candidate') : (locale === 'ko' ? '연결되지 않음' : 'not associated')}</Typography>; })}
        </Box>
      </>}
</>;
}
