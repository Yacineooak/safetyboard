import { Controller, Get } from '@nestjs/common';

export interface LivenessResponse {
  status: 'ok';
}

@Controller('health')
export class HealthController {
  /** Liveness: the process is up and serving HTTP. Readiness (dependencies) is added in M2. */
  @Get('live')
  live(): LivenessResponse {
    return { status: 'ok' };
  }
}
