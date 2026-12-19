import { Body, Controller, Delete, Header, HttpCode, Param, ParseIntPipe, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { frameUpload, FrameResponse } from './detection.controller';
import { UploadedImage } from './detection.types';
import { TrackingService } from './tracking.service';
@Controller('api/v1/tracking/sessions')
export class TrackingController {
 constructor(private readonly tracking:TrackingService){}
 @Post() @Header('Cache-Control','no-store')
 open(@Body() body:unknown){return this.tracking.open(body);}
 @Delete(':id') @HttpCode(204) @Header('Cache-Control','no-store')
 close(@Param('id') id:string){return this.tracking.close(id);}
 @Post(':id/frame') @HttpCode(200) @Header('Cache-Control','no-store') @UseInterceptors(frameUpload)
 async frame(@Param('id') id:string,@Query('sequence',ParseIntPipe) sequence:number,@UploadedFile() file:UploadedImage|undefined,@Res({passthrough:true}) response:FrameResponse){
  const controller=new AbortController();const close=()=>{if(!response.writableEnded)controller.abort();};
  response.on('close',close);
  try{return await this.tracking.frame(id,sequence,file,controller.signal);}
  finally{response.off('close',close);}
 }
}
