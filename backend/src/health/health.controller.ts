import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
@Controller('health')
export class HealthController {
 constructor(private readonly config: ConfigService) {}
 @Get() check() { return { status: 'ok', service: 'safevision-backend' }; }
 @Get('engine') async engine() {
  try {
   const configured = this.config.get<string>('AI_SERVICE_URL');
   if (!configured) throw new Error();
   const base = new URL(configured.endsWith('/') ? configured : `${configured}/`);
   if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) throw new Error();
   const response = await fetch(new URL('ready', base), { signal: AbortSignal.timeout(3000), redirect: 'error' });
   const body = await response.json() as {status?:string;service?:string};
   return { ready: response.ok && body.status === 'ready' && body.service === 'safevision-ai' };
  } catch { return { ready: false }; }
 }
}
