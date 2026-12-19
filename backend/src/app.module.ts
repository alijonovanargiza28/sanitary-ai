import { IncidentModule } from './incidents/incident.module';
import { DetectionModule } from './detection/detection.module';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module';
import { HealthModule } from './health/health.module';
@Module({ imports: [ConfigModule.forRoot({ isGlobal: true }), HealthModule, PrismaModule, DetectionModule, IncidentModule] })
export class AppModule {}
