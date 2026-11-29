import { Module } from '@nestjs/common';

import { CurrentActor } from './current-actor.js';
import { UsersController } from './users.controller.js';

@Module({
  controllers: [UsersController],
  providers: [CurrentActor],
  exports: [CurrentActor],
})
export class UsersModule {}
