import {
  Controller, Header, HttpCode, Post, StreamableFile, UnsupportedMediaTypeException,
  UploadedFile, UseInterceptors, Res,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { DetectionService, validateFrame } from './detection.service';
import { MAX_IMAGE_BYTES, MAX_FRAME_BYTES, UploadedImage } from './detection.types';

const imageUpload = FileInterceptor('file', {
  // Multer's default memory storage: never write uploads to disk.
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1, fields: 0, parts: 2 },
  fileFilter: (_request, file, callback) => {
    if (!['image/jpeg', 'image/png'].includes(file.mimetype))
      callback(new UnsupportedMediaTypeException('JPEG or PNG required'), false);
    else callback(null, true);
  },
});

export const frameUpload = FileInterceptor('file', {
  limits: { fileSize: MAX_FRAME_BYTES, files: 1, fields: 0, parts: 2 },
  fileFilter: (_request, file, callback) => {
    if (file.mimetype !== 'image/jpeg')
      callback(new UnsupportedMediaTypeException('JPEG frame required'), false);
    else callback(null, true);
  },
});
export interface FrameResponse {
  writableEnded: boolean;
  on(event: 'close', listener: () => void): unknown;
  off(event: 'close', listener: () => void): unknown;
}

@Controller('api/v1/detect')
export class DetectionController {
  constructor(private readonly detection: DetectionService) {}

  @Post('image')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @UseInterceptors(imageUpload)
  detect(@UploadedFile() file: UploadedImage | undefined) { return this.detection.detect(file); }

  @Post('frame')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @UseInterceptors(frameUpload)
  async frame(@UploadedFile() file: UploadedImage | undefined,
              @Res({ passthrough: true }) response: FrameResponse) {
    validateFrame(file);
    const controller = new AbortController();
    const disconnected = () => { if (!response.writableEnded) controller.abort(); };
    response.on('close', disconnected);
    try { return await this.detection.detect(file, controller.signal); }
    finally { response.off('close', disconnected); }
  }

  @Post('image/annotated')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @UseInterceptors(imageUpload)
  async annotated(@UploadedFile() file: UploadedImage | undefined) {
    return new StreamableFile(await this.detection.annotated(file), { type: 'image/jpeg' });
  }
}
