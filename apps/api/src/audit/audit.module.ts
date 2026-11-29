import { Module } from '@nestjs/common';

import { UsersModule } from '../users/users.module.js';
import { AuditTrail } from './audit-trail.js';

/** The audit writer, for every module that changes data. */
@Module({
  imports: [UsersModule],
  providers: [AuditTrail],
  exports: [AuditTrail, UsersModule],
})
export class AuditModule {}
