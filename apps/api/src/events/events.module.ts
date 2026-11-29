import { Global, Module } from '@nestjs/common';

import { DomainEvents } from './domain-events.js';
import { EventBus } from './event-bus.js';
import { EventStream } from './event-stream.js';
import { EventsController } from './events.controller.js';

/** Publishing (`DomainEvents`, after commit) and the SSE endpoint. */
@Global()
@Module({
  controllers: [EventsController],
  providers: [EventBus, EventStream, DomainEvents],
  exports: [EventBus, DomainEvents],
})
export class EventsModule {}
