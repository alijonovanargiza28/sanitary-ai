import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
async function bootstrap() {
 const app = await NestFactory.create(AppModule);
 app.enableShutdownHooks();
 const origins = app.get(ConfigService).get<string>('FRONTEND_ORIGINS')?.split(',').map(value => value.trim()).filter(Boolean) ?? [];
 app.enableCors({ origin: origins, methods: ['GET', 'POST', 'DELETE'], credentials: false });
 await app.listen(4000, '127.0.0.1');
}
void bootstrap();
