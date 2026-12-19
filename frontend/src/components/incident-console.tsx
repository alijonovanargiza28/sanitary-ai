'use client';
import Link from 'next/link';
import { dictionaries } from '../locales';
import { ROOM_CODES } from '../lib/tracking';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Alert, Box, Button, Chip, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { useLocale } from './locale-provider';
import { AlarmLedger, authStore, incidentFetch, parseEvents, type Incident, type IncidentCamera } from '../lib/incidents';
const labels={en:{title:'Incident Management',CONNECTED:'Connected',CONNECTING:'Connecting',DISCONNECTED:'Disconnected',ERROR:'Error',MASK:'Mask',HAIRNET:'Hairnet',violationImage:'Violation snapshot',correctionImage:'Correction snapshot',login:'Sign in',email:'Email',password:'Password',logout:'Sign out',status:'Status',all:'All',OPEN:'Active',RESOLVED:'Resolved',LOST_TRACKING:'Lost tracking',camera:'Camera',room:'Room',from:'From',to:'To',mute:'Mute',unmute:'Enable alarm',volume:'Alarm volume',frequency:'Alarm frequency (Hz)',experimental:'Experimental AI incidents — not certified safety decisions. Only confirmed explicit negatives can open an incident. No continuous video is stored.',empty:'No matching incidents.',offline:'Real-time disconnected; reconnecting',online:'Real-time connected',total:'Matching incidents',evidence:'Evidence',previous:'Previous',next:'Next',signin:'ADMIN or SUPERVISOR account required. Credentials and access tokens are never persisted by this browser.',service:'Incident service unavailable. A dedicated SafeVision database and authentication configuration are required.',openCamera:'Open Live Camera',error:'Request failed. Check the local backend configuration and connection.'},ko:{title:'사고 관리',CONNECTED:'연결됨',CONNECTING:'연결 중',DISCONNECTED:'연결 끊김',ERROR:'오류',MASK:'마스크',HAIRNET:'위생모',violationImage:'미착용 스냅샷',correctionImage:'교정 스냅샷',login:'로그인',email:'이메일',password:'비밀번호',logout:'로그아웃',status:'상태',all:'전체',OPEN:'진행 중',RESOLVED:'해결됨',LOST_TRACKING:'추적 손실',camera:'카메라',room:'작업실',from:'시작일',to:'종료일',mute:'음소거',unmute:'알람 켜기',volume:'알람 음량',frequency:'알람 주파수 (Hz)',experimental:'실험적 AI 사고이며 공인 안전 판정이 아닙니다. 확인된 명시적 미착용만 사고로 생성됩니다. 연속 영상은 저장하지 않습니다.',empty:'일치하는 사고가 없습니다.',offline:'실시간 연결 끊김 · 재연결 중',online:'실시간 연결됨',total:'검색된 사고',evidence:'증거',previous:'이전',next:'다음',signin:'ADMIN 또는 SUPERVISOR 계정이 필요합니다. 브라우저에 비밀번호나 접근 토큰을 저장하지 않습니다.',service:'사고 서비스를 사용할 수 없습니다. 전용 SafeVision DB와 인증 설정이 필요합니다.',openCamera:'라이브 카메라 열기',error:'요청에 실패했습니다. 로컬 백엔드 설정과 연결을 확인하세요.'}};
export function IncidentConsole(){
 const {locale}=useLocale();const t=labels[locale];const roomLabel=(code:string)=>dictionaries[locale].roomNames[ROOM_CODES.indexOf(code as typeof ROOM_CODES[number])]??code;const auth=useSyncExternalStore(authStore.subscribe,authStore.get,()=>null);
 const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[error,setError]=useState(''),[loading,setLoading]=useState(false);
 const [counts,setCounts]=useState<Record<string,number>>({});
 const [items,setItems]=useState<Incident[]>([]),[cameras,setCameras]=useState<IncidentCamera[]>([]),[total,setTotal]=useState(0),[connected,setConnected]=useState(false);
 const [status,setStatus]=useState(''),[camera,setCamera]=useState(''),[room,setRoom]=useState(''),[from,setFrom]=useState(''),[to,setTo]=useState(''),[page,setPage]=useState(1);
 const [muted,setMuted]=useState(true),[volume,setVolume]=useState(.2),[frequency,setFrequency]=useState(660),[image,setImage]=useState('');
 const audio=useRef<AudioContext|null>(null),ledger=useRef(new AlarmLedger()),settings=useRef({muted,volume,frequency});
 useEffect(()=>{settings.current={muted,volume,frequency};},[muted,volume,frequency]);
 const refresh=useCallback(async(signal?:AbortSignal)=>{const q=new URLSearchParams({page:String(page)});for(const [k,v]of Object.entries({status,camera,room,from,to}))if(v)q.set(k,k==='from'||k==='to'?new Date(v).toISOString():v);
  const [history,cam]=await Promise.all([incidentFetch(`incidents?${q}`,{signal}).then(r=>r.json()),incidentFetch('incidents/cameras',{signal}).then(r=>r.json())]);
  if(signal?.aborted)return;setItems(history.items);setTotal(history.total);setCounts(Object.fromEntries(history.counts.map((g:{status:string;_count:{_all:number}})=>[g.status,g._count._all])));setCameras(cam);ledger.current.seed(history.items);setError('');
 },[page,status,camera,room,from,to]);
 const refreshRef=useRef(refresh);useEffect(()=>{refreshRef.current=refresh;},[refresh]);
 useEffect(()=>{if(!auth)return;const abort=new AbortController();void Promise.resolve().then(() => refresh(abort.signal)).catch(()=>{if(!abort.signal.aborted)setError(t.service);});return()=>abort.abort();},[auth,refresh,t.service]);
 useEffect(()=>{
  if(!auth)return;const abort=new AbortController();let retry:ReturnType<typeof setTimeout>|undefined;
  const run=async()=>{try{
   const response=await incidentFetch('incidents/events',{signal:abort.signal});if(!response.body)throw new Error();setConnected(true);
   const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='';
   while(!abort.signal.aborted){const chunk=await reader.read();if(chunk.done)break;buffer+=decoder.decode(chunk.value,{stream:true});if(buffer.length>65536)throw new Error();const parsed=parseEvents(buffer);buffer=parsed.rest;
    for(const event of parsed.events){if(event.type==='incident'&&event.id&&ledger.current.notify(event.id)){
     const s=settings.current;if(!s.muted&&audio.current?.state==='running'){const oscillator=audio.current.createOscillator(),gain=audio.current.createGain();oscillator.frequency.value=s.frequency;gain.gain.value=s.volume;oscillator.connect(gain);gain.connect(audio.current.destination);oscillator.start();oscillator.stop(audio.current.currentTime+.35);}
    }if(event.type!=='heartbeat')await refreshRef.current(abort.signal);}
   }
  }catch{if(!abort.signal.aborted)setConnected(false);}finally{if(!abort.signal.aborted){setConnected(false);retry=setTimeout(()=>void run(),3000);}}};void run();
  const fallback=setInterval(()=>void refreshRef.current(abort.signal).catch(()=>{if(!abort.signal.aborted)setError(t.error);}),15000);
  const expiry=setTimeout(()=>authStore.set(null),Math.max(0,auth.expiresAt-Date.now()));
  return()=>{abort.abort();clearInterval(fallback);clearTimeout(expiry);if(retry)clearTimeout(retry);setConnected(false);};
 },[auth,t.error]);
 useEffect(()=>()=>{void audio.current?.close();},[]);
 useEffect(()=>()=>{if(image)URL.revokeObjectURL(image);},[image]);
 async function signIn(event:React.FormEvent){event.preventDefault();setLoading(true);setError('');try{const response=await incidentFetch('auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});authStore.set(await response.json());ledger.current=new AlarmLedger();setItems([]);setCameras([]);setCounts({});setImage('');setMuted(true);}catch{setError(t.service);}finally{setPassword('');setLoading(false);}}
 async function logout(){try{await incidentFetch('auth/logout',{method:'POST'});}finally{authStore.set(null);setItems([]);setCameras([]);setImage('');setMuted(true);}}
 async function evidence(incident:string,id:string){try{const response=await incidentFetch(`incidents/${incident}/evidence/${id}`);setImage(URL.createObjectURL(await response.blob()));}catch{setError(t.error);}}
 return <Paper variant="outlined" sx={{p:3,my:4}}><Typography variant="h5">{t.title}{auth?` / ${auth.role}`:''}</Typography><Alert severity="warning" sx={{my:2}}>{t.experimental}</Alert>
 {error&&<Alert severity="error">{error}</Alert>}
 {!auth?<Box component="form" onSubmit={signIn}><Typography color="text.secondary" my={2}>{t.signin}</Typography><Stack direction={{xs:'column',sm:'row'}} gap={2}>
 <TextField label={t.email} type="email" value={email} onChange={e=>setEmail(e.target.value)} required inputProps={{maxLength:254}} autoComplete="username"/>
 <TextField label={t.password} type="password" value={password} onChange={e=>setPassword(e.target.value)} required inputProps={{minLength:12,maxLength:128}} autoComplete="off"/>
 <Button type="submit" variant="contained" disabled={loading}>{t.login}</Button></Stack></Box>:<>
 <Stack direction="row" gap={2} flexWrap="wrap" my={2}><Button onClick={()=>void logout().catch(()=>setError(t.error))}>{t.logout}</Button><Button component={Link} href="/live-camera">{t.openCamera}</Button><Chip label={connected?t.online:t.offline} color={connected?'success':'warning'}/>
 <Button onClick={async()=>{if(muted){audio.current??=new AudioContext();await audio.current.resume();}setMuted(!muted);}}>{muted?t.unmute:t.mute}</Button>
 <TextField label={t.volume} type="number" value={volume} inputProps={{min:0,max:1,step:.1}} onChange={e=>setVolume(Math.min(1,Math.max(0,Number(e.target.value))))}/>
 <TextField label={t.frequency} type="number" value={frequency} inputProps={{min:200,max:2000,step:10}} onChange={e=>setFrequency(Math.min(2000,Math.max(200,Number(e.target.value))))}/></Stack>
 <Stack direction={{xs:'column',sm:'row'}} flexWrap="wrap" gap={2} my={2}>
 <TextField select label={t.status} value={status} onChange={e=>{setPage(1);setStatus(e.target.value);}} sx={{minWidth:150}}><MenuItem value="">{t.all}</MenuItem>{(['OPEN','RESOLVED','LOST_TRACKING']as const).map(s=><MenuItem key={s} value={s}>{t[s]}</MenuItem>)}</TextField>
 <TextField select label={t.room} value={room} onChange={e=>{setPage(1);setRoom(e.target.value);}} sx={{minWidth:180}}><MenuItem value="">{t.all}</MenuItem>{Array.from(new Map(cameras.map(c=>[c.room.code,c.room])).values()).map(r=><MenuItem key={r.code} value={r.code}>{roomLabel(r.code)}</MenuItem>)}</TextField>
 <TextField select label={t.camera} value={camera} onChange={e=>{setPage(1);setCamera(e.target.value);}} sx={{minWidth:150}}><MenuItem value="">{t.all}</MenuItem>{cameras.map(c=><MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}</TextField>
 <TextField label={t.from} type="datetime-local" value={from} onChange={e=>{setPage(1);setFrom(e.target.value);}} slotProps={{inputLabel:{shrink:true}}}/><TextField label={t.to} type="datetime-local" value={to} onChange={e=>{setPage(1);setTo(e.target.value);}} slotProps={{inputLabel:{shrink:true}}}/></Stack>
 <Stack direction="row" gap={1} my={2}>{(['OPEN','RESOLVED','LOST_TRACKING'] as const).map(s=><Chip key={s} label={`${t[s]}: ${counts[s]??0}`} color={s==='OPEN'?'error':s==='RESOLVED'?'success':'warning'}/>)}</Stack><Typography>{t.total}: {total}</Typography><Stack direction="row" flexWrap="wrap" gap={1} my={2}>{cameras.map(c=><Chip key={c.id} label={`${c.name}: ${t[c.connectivityStatus as keyof typeof t]??c.connectivityStatus}`} variant="outlined"/>)}</Stack>
 {!items.length&&<Typography>{t.empty}</Typography>}{items.map(i=><Paper key={i.id} variant="outlined" sx={{p:2,my:2}}><Chip label={t[i.status]} color={i.status==='OPEN'?'error':i.status==='RESOLVED'?'success':'warning'}/><Typography>{roomLabel(i.originatingDetection.camera.room.code)} / {i.originatingDetection.camera.name} / {i.originatingDetection.trackingId}</Typography><Typography>{t[i.originatingDetection.ppeType.code as keyof typeof t]??i.originatingDetection.ppeType.code} · {((i.originatingDetection.confidence??0)*100).toFixed(1)}% · {new Date(i.createdAt).toLocaleString(locale==='ko'?'ko-KR':'en-US')}</Typography><Typography variant="caption">{i.id}</Typography><Stack direction="row" gap={1}>{i.evidence.map(e=><Button key={e.id} onClick={()=>void evidence(i.id,e.id)}>{t.evidence}: {e.type==='VIOLATION'?t.violationImage:t.correctionImage}</Button>)}</Stack></Paper>)}
 {image&&<Box component="img" src={image} alt={t.evidence} sx={{maxWidth:'100%'}}/>}<Button disabled={page===1} onClick={()=>setPage(page-1)}>{t.previous}</Button><Typography component="span">{page}</Typography><Button disabled={page*50>=total} onClick={()=>setPage(page+1)}>{t.next}</Button>
 </>}
 </Paper>;
}
