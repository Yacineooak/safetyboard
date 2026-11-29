import { Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';

import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import {
  ACCESS_TOKEN_KEY_SET,
  AccessTokenVerifier,
  createAccessTokenKeySet,
} from './access-token-verifier.js';
import { UsersModule } from '../users/users.module.js';
import { MeController } from './me.controller.js';
import { RouteAccessAudit } from './route-access-audit.js';

/**
 * Access-token verification and the startup audit of access policies. The guards themselves
 * are registered in AppModule, where their order is visible: authentication, rate limiting,
 * authorization.
 */
@Module({
  imports: [DiscoveryModule, UsersModule],
  controllers: [MeController],
  providers: [
    {
      provide: ACCESS_TOKEN_KEY_SET,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => createAccessTokenKeySet(config.auth.jwksUrl),
    },
    AccessTokenVerifier,
    RouteAccessAudit,
  ],
  exports: [AccessTokenVerifier],
})
export class AuthModule {}
