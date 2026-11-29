import { Injectable, type OnModuleInit } from '@nestjs/common';
import { METHOD_METADATA } from '@nestjs/common/constants.js';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';

import { ACCESS_POLICY, type AccessPolicy } from './access-policy.js';

/** Thrown at startup when a route declares no access policy. */
export class MissingAccessPolicyError extends Error {
  constructor(readonly routes: readonly string[]) {
    super(
      `Every route needs @Public(), @Authenticated() or @RequireCapability(...). Missing on: ${routes.join(', ')}`,
    );
    this.name = 'MissingAccessPolicyError';
  }
}

/**
 * Deny by default, checked before the first request: the application refuses to start if any
 * route handler has no access policy, on itself or on its controller. The authorization guard
 * would answer 403 on such a route anyway; this turns a silent denial into a startup error.
 */
@Injectable()
export class RouteAccessAudit implements OnModuleInit {
  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly reflector: Reflector,
  ) {}

  onModuleInit(): void {
    const missing: string[] = [];
    for (const { metatype } of this.discovery.getControllers()) {
      if (typeof metatype !== 'function') continue;
      const prototype: unknown = metatype.prototype;
      if (typeof prototype !== 'object' || prototype === null) continue;
      for (const name of this.scanner.getAllMethodNames(prototype)) {
        const handler: unknown = Reflect.get(prototype, name);
        if (typeof handler !== 'function') continue;
        if (Reflect.getMetadata(METHOD_METADATA, handler) === undefined) continue;
        const policy = this.reflector.getAllAndOverride<AccessPolicy | undefined>(ACCESS_POLICY, [
          handler,
          metatype,
        ]);
        if (policy === undefined) missing.push(`${metatype.name}.${name}`);
      }
    }
    if (missing.length > 0) throw new MissingAccessPolicyError(missing);
  }
}
