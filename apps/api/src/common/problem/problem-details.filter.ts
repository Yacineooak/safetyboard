import { type ArgumentsHost, Catch, type ExceptionFilter, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';

import { requestIdOf } from '../http/request-id.js';
import { pathOf } from '../logging/logger.options.js';
import { toProblem } from './to-problem.js';

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';

/** Renders every error as `application/problem+json` (RFC 9457) with the request id. */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const problem = toProblem(exception, {
      instance: pathOf(req.originalUrl),
      requestId: requestIdOf(req, res),
    });

    // Server faults are logged with the full error; clients only ever see the generic problem.
    if (problem.status >= 500 && problem.status !== 503) {
      this.logger.error(
        { err: exception, request_id: problem.request_id },
        'Request failed with an unexpected error',
      );
    }

    if (res.headersSent) {
      res.end();
      return;
    }
    res.status(problem.status).type(PROBLEM_CONTENT_TYPE).json(problem);
  }
}
