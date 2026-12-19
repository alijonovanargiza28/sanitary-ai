import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { DetectionModule } from '../detection/detection.module';
import { AuthController } from '../auth/auth.controller';
import { AuthService, RolesGuard } from '../auth/auth.service';
import { IncidentController } from './incident.controller';
import { IncidentService } from './incident.service';
@Module({imports:[PrismaModule,DetectionModule],controllers:[AuthController,IncidentController],providers:[AuthService,RolesGuard,IncidentService]})
export class IncidentModule{}
