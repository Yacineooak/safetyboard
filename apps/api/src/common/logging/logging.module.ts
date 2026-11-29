import { type DynamicModule, Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import type { DestinationStream } from 'pino';

import { APP_CONFIG } from '../../config/config.module.js';
import type { AppConfig } from '../../config/env.js';
import { createPinoHttpOptions } from './logger.options.js';

@Module({})
export class LoggingModule {
  /**
   * @param destination where log lines go; stdout by default, a capture stream in tests.
   * @param service the `service` field of every line.
   */
  static forRoot(destination?: DestinationStream, service?: string): DynamicModule {
    return {
      module: LoggingModule,
      imports: [
        LoggerModule.forRootAsync({
          inject: [APP_CONFIG],
          useFactory: (config: AppConfig) => {
            const options = createPinoHttpOptions(config, service);
            return { pinoHttp: destination ? [options, destination] : options };
          },
        }),
      ],
    };
  }
}
