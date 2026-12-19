export const dynamic = 'force-dynamic';
export async function GET() {
 const configured=process.env.NEXT_PUBLIC_BACKEND_URL;
 if(!configured)return Response.json({api:false,engine:false});
 try{
  const base=new URL(configured.endsWith('/')?configured:`${configured}/`);
  if(!['http:','https:'].includes(base.protocol)||base.username||base.password||base.search||base.hash)throw new Error();
  const [health,engine]=await Promise.all([fetch(new URL('health',base),{cache:'no-store',signal:AbortSignal.timeout(4000)}),fetch(new URL('health/engine',base),{cache:'no-store',signal:AbortSignal.timeout(4000)})]);
  const h=await health.json(), e=await engine.json();
  return Response.json({api:health.ok&&h.status==='ok'&&h.service==='safevision-backend',engine:engine.ok&&e.ready===true},{headers:{'Cache-Control':'no-store'}});
 }catch{return Response.json({api:false,engine:false},{headers:{'Cache-Control':'no-store'}})}
}
