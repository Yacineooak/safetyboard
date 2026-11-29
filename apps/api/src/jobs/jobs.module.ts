import { Global, Module } from '@nestjs/common';

import { JobQueues } from './job-queues.js';

/** The queue producers, for the API (exports) and the worker (fan-out). */
@Global()
@Module({
  providers: [JobQueues],
  exports: [JobQueues],
})
export class JobsModule {}
