import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';

/**
 * Initializes the data source on first use instead of at startup, like the lazy Redis client:
 * building the application (unit tests, the OpenAPI export) needs no database, and an API that
 * starts while Postgres is down reports itself not ready instead of crash-looping. Concurrent
 * callers share one attempt; after a failure the next call tries again.
 */
@Injectable()
export class DatabaseConnection {
  private pending: Promise<DataSource> | undefined;

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async ready(): Promise<DataSource> {
    if (this.dataSource.isInitialized) return this.dataSource;
    this.pending ??= this.dataSource.initialize().finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }
}
