import { Body, Controller, Delete, Get, Header, HttpCode, Param, ParseIntPipe, Post, Query, Req, Res, Sse, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { defer, interval, map, merge, mergeMap } from 'rxjs';
import { AuthRequest, AuthService, RolesGuard } from '../auth/auth.service';
import { frameUpload, FrameResponse } from '../detection/detection.controller';
import { UploadedImage } from '../detection/detection.types';
import { IncidentService } from './incident.service';
@Controller('api/v1/incidents') @UseGuards(RolesGuard)
export class IncidentController {
 constructor(private readonly incidents:IncidentService,private readonly auth:AuthService){}
 @Get() @Header('Cache-Control','no-store') list(@Query() query:Record<string,string>){return this.incidents.list(query);}
 @Get('cameras') @Header('Cache-Control','no-store') cameras(){return this.incidents.cameras();}
 @Sse('events') events(@Req() req:AuthRequest){const token=req.headers.authorization!.slice(7);
  return merge(defer(()=>this.auth.verify(token)).pipe(map(()=>({type:'ready'}))),this.incidents.changes,interval(10000).pipe(map(()=>({type:'heartbeat'}))))
   .pipe(mergeMap(async event=>{await this.auth.verify(token);return {data:event};}));
 }
 @Get(':id/evidence/:evidenceId') @Header('Cache-Control','no-store') async evidence(@Param('id') id:string,@Param('evidenceId') evidence:string){return new StreamableFile(await this.incidents.evidence(id,evidence),{type:'image/jpeg'});}
 @Post('sessions') @Header('Cache-Control','no-store') open(@Body() body:unknown,@Req() req:AuthRequest){return this.incidents.open(body,req.principal);}
 @Delete('sessions/:id') @HttpCode(204) close(@Param('id') id:string,@Req() req:AuthRequest){return this.incidents.close(id,req.principal);}
 @Post('sessions/:id/frame') @HttpCode(200) @Header('Cache-Control','no-store') @UseInterceptors(frameUpload)
 async frame(@Param('id') id:string,@Query('sequence',ParseIntPipe) sequence:number,@UploadedFile() file:UploadedImage|undefined,@Req() req:AuthRequest,@Res({passthrough:true}) res:FrameResponse){
  const controller=new AbortController();const close=()=>{if(!res.writableEnded)controller.abort();};res.on('close',close);
  try{return await this.incidents.frame(id,sequence,file,req.principal,controller.signal);}finally{res.off('close',close);}
 }
}
