import { Controller, Get, Req, Res } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Subscription } from 'rxjs';

import { RequireCapability } from '../auth/access-policy.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { Principal } from '../auth/principal.js';
import { ApiProblemResponses } from '../openapi/api-problem-responses.decorator.js';
import { OutsideTenantTransaction } from '../tenancy/request-transactions.js';
import { EventStream } from './event-stream.js';
import { formatEvent, HEARTBEAT_MS, RETRY_MS, STREAM_ID } from './sse.js';

/** The longest timer Node accepts; a token never lives that long anyway. */
const MAX_TIMER_MS = 2_147_483_647;

@ApiTags('events')
@ApiProblemResponses(429, 500)
@Controller('events')
export class EventsController {
  constructor(private readonly stream: EventStream) {}

  @Get()
  @RequireCapability('read')
  @OutsideTenantTransaction()
  @ApiOperation({
    summary: "Server-sent events about the caller's tenant",
    description:
      'text/event-stream of incident.created, incident.updated and action.updated, each with an ' +
      'id. Reconnect with Last-Event-ID to receive what you missed (a "resync" event means ' +
      'some was trimmed: refetch). The stream ends when the access token expires, with a ' +
      '"reauthenticate" event; reconnect with a fresh token.',
  })
  @ApiProduces('text/event-stream')
  @ApiOkResponse({ description: 'The event stream.' })
  @ApiProblemResponses(400)
  subscribe(
    @CurrentUser() user: Principal,
    @Req() request: Request,
    @Res() response: Response,
  ): void {
    // The guards ran first (a token check, then Redis round trips). A client that left
    // meanwhile has already emitted 'close', so listeners added now would never run, and the
    // subscription and timers below would live on with the dead socket.
    if (request.destroyed || response.destroyed || response.writableEnded) return;

    const header = request.headers['last-event-id'];
    const lastEventId = typeof header === 'string' && STREAM_ID.test(header) ? header : undefined;

    response.status(200);
    response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    response.setHeader('Cache-Control', 'no-cache, no-transform');
    response.setHeader('Connection', 'keep-alive');
    // Tells reverse proxies such as nginx not to buffer the stream.
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders();
    response.write(`retry: ${String(RETRY_MS)}\n\n`);

    // Everything the stream holds is released exactly once: when the client leaves, when the
    // response closes for any reason ('close' follows 'finish' too), when the token expires
    // or when the subscription fails.
    const subscription = new Subscription();
    const heartbeat = setInterval(() => response.write(': keep-alive\n\n'), HEARTBEAT_MS);
    const expiry = setTimeout(
      () => {
        response.write('event: reauthenticate\ndata: {}\n\n');
        end();
      },
      Math.min(Math.max(user.expiresAt.getTime() - Date.now(), 0), MAX_TIMER_MS),
    );
    let open = true;
    const release = () => {
      if (!open) return;
      open = false;
      subscription.unsubscribe();
      clearInterval(heartbeat);
      clearTimeout(expiry);
    };
    const end = () => {
      release();
      if (!response.writableEnded) response.end();
    };
    request.on('close', release);
    response.on('close', release);

    // Added last: if it failed at once, `end` already released everything, and adding to a
    // released subscription unsubscribes straight away.
    subscription.add(
      this.stream.events(user.tenantId, lastEventId).subscribe({
        next: (item) => response.write(formatEvent(item)),
        error: end,
      }),
    );
  }
}
