import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { ActionsController, IncidentActionsController } from './actions.controller.js';
import { ActionsService } from './actions.service.js';

@Module({
  imports: [AuditModule],
  controllers: [IncidentActionsController, ActionsController],
  providers: [ActionsService],
})
export class ActionsModule {}
