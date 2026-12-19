import { CanActivate, ExecutionContext, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
export interface Principal {id:string;role:'ADMIN'|'SUPERVISOR'}
export interface AuthRequest {headers:Record<string,string|undefined>; principal:Principal; ip?:string}
export function passwordMatches(password:string,encoded:string):boolean {
 const [scheme,salt,hash]=encoded.split('$');
 if(scheme!=='scrypt'||!salt||!/^[a-f0-9]{128}$/.test(hash??'')||!/^[a-f0-9]{32}$/.test(salt))return false;
 const actual=scryptSync(password,salt,64);return timingSafeEqual(actual,Buffer.from(hash,'hex'));
}
@Injectable()
export class AuthService {
 private attempts=new Map<string,{count:number;until:number}>();
 private revoked=new Map<string,number>();
 constructor(private readonly db:PrismaService,private readonly config:ConfigService){}
 private key(){const key=this.config.get<string>('AUTH_SIGNING_SECRET');if(!key||key.startsWith('REPLACE')||Buffer.byteLength(key)<32)throw new ServiceUnavailableException('Configure local authentication before enabling incidents');return key;}
 ready(){this.key();if(this.config.get('SAFEVISION_DATABASE_CONFIRMED')!=='true'||!this.config.get('DATABASE_URL'))throw new ServiceUnavailableException('A confirmed dedicated SafeVision database is required');}
 async login(body:unknown,ip='local') {
  this.ready();
  if(!body||typeof body!=='object'||Object.keys(body).sort().join(',')!=='email,password'||!('email'in body)||!('password'in body)||typeof body.email!=='string'||typeof body.password!=='string'||body.email.length>254||body.password.length<12||body.password.length>128)throw new UnauthorizedException('Invalid credentials');
  const now=Date.now();for(const [k,v]of this.attempts)if(v.until<now)this.attempts.delete(k);
  const key=ip;const a=this.attempts.get(key)??{count:0,until:now+900000};
  if(a.count>=10||this.attempts.size>=1000)throw new UnauthorizedException('Login temporarily unavailable');a.count++;this.attempts.set(key,a);
  let user;try{user=await this.db.admin.findUnique({where:{email:body.email.trim().toLowerCase()}});}catch{throw new ServiceUnavailableException('SafeVision database unavailable');}
  const dummy='scrypt$00000000000000000000000000000000$'+'0'.repeat(128);
  const valid=passwordMatches(body.password,user?.passwordHash??dummy);
  if(!user?.isActive||!valid||!['ADMIN','SUPERVISOR'].includes(user.role))throw new UnauthorizedException('Invalid credentials');
  const payload=Buffer.from(JSON.stringify({id:user.id,role:user.role,exp:now+3600000,nonce:randomBytes(16).toString('hex')})).toString('base64url');
  return {token:`${payload}.${createHmac('sha256',this.key()).update(payload).digest('base64url')}`,role:user.role,expiresAt:now+3600000};
 }
 async verify(token:string):Promise<Principal>{
  this.ready();if(token.length>1000)throw new UnauthorizedException();
  for(const[k,exp]of this.revoked)if(exp<Date.now())this.revoked.delete(k);
  const [payload,signature,...rest]=token.split('.');const expected=createHmac('sha256',this.key()).update(payload??'').digest('base64url');
  if(rest.length||!signature||!/^[A-Za-z0-9_-]{43}$/.test(signature)||signature.length!==expected.length||!timingSafeEqual(Buffer.from(signature),Buffer.from(expected))||this.revoked.has(token))throw new UnauthorizedException();
  let p:{id:string;role:string;exp:number};try{p=JSON.parse(Buffer.from(payload,'base64url').toString());}catch{throw new UnauthorizedException();}
  if(!p.id||!Number.isFinite(p.exp)||p.exp<Date.now()||!['ADMIN','SUPERVISOR'].includes(p.role))throw new UnauthorizedException();
  let user;try{user=await this.db.admin.findUnique({where:{id:p.id}});}catch{throw new ServiceUnavailableException('SafeVision database unavailable');}
  if(!user?.isActive||user.role!==p.role)throw new UnauthorizedException();return {id:user.id,role:user.role};
 }
 logout(token:string){if(this.revoked.size>=10000)throw new ServiceUnavailableException('Restart authentication sessions');this.revoked.set(token,Date.now()+3600000);}
}
@Injectable()
export class RolesGuard implements CanActivate {
 constructor(private readonly auth:AuthService){}
 async canActivate(context:ExecutionContext){const request=context.switchToHttp().getRequest<AuthRequest>();const header=request.headers.authorization??'';if(!header.startsWith('Bearer '))throw new UnauthorizedException();request.principal=await this.auth.verify(header.slice(7));return true;}
}
