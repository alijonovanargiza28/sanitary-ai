import { TrackingController } from './tracking.controller';
import { TrackingService } from './tracking.service';
import { Module } from '@nestjs/common';
import { DetectionController } from './detection.controller';
import { DetectionService } from './detection.service';
@Module({ controllers: [DetectionController, TrackingController], providers: [DetectionService, TrackingService], exports: [TrackingService] })
export class DetectionModule {}
