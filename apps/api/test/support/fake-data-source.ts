import type { EntityManager } from 'typeorm';

export interface RecordedQuery {
  readonly sql: string;
  readonly parameters: readonly unknown[] | undefined;
  /** Index of the transaction the query ran in, or undefined outside a transaction. */
  readonly transaction: number | undefined;
}

export interface FakeDataSourceOptions {
  /** Answers every query; resolves to an empty result by default. */
  readonly query?: (sql: string) => Promise<unknown>;
  /** Makes starting a transaction fail, like a lost connection. */
  readonly failToBegin?: Error;
  /** Makes COMMIT fail. */
  readonly failToCommit?: Error;
  /** Makes `initialize()` fail, like an unreachable server. Implies not initialized. */
  readonly failToConnect?: Error;
}

export type TransactionOutcome = 'open' | 'committed' | 'rolled back';

/**
 * Stand-in for the TypeORM DataSource in HTTP unit tests: records every query, which
 * transaction it ran in, how each transaction ended and whether its connection was released.
 */
export class FakeDataSource {
  readonly options = { type: 'postgres' } as const;
  isInitialized: boolean;
  initializeCalls = 0;
  readonly queries: RecordedQuery[] = [];
  readonly outcomes: TransactionOutcome[] = [];
  /** Connections checked out with `createQueryRunner()` and not released yet. */
  checkedOut = 0;

  constructor(private readonly behaviour: FakeDataSourceOptions = {}) {
    this.isInitialized = behaviour.failToConnect === undefined;
  }

  initialize(): Promise<this> {
    this.initializeCalls += 1;
    if (this.behaviour.failToConnect) return Promise.reject(this.behaviour.failToConnect);
    this.isInitialized = true;
    return Promise.resolve(this);
  }

  destroy(): Promise<void> {
    this.isInitialized = false;
    return Promise.resolve();
  }

  query(sql: string, parameters?: readonly unknown[]): Promise<unknown> {
    return this.record(sql, parameters, undefined);
  }

  createQueryRunner() {
    const fake = this.behaviour;
    const outcomes = this.outcomes;
    let index: number | undefined;
    this.checkedOut += 1;
    const runner = {
      isTransactionActive: false,
      manager: undefined as unknown as EntityManager,
      connect: () => Promise.resolve(),
      startTransaction: () => {
        if (fake.failToBegin) return Promise.reject(fake.failToBegin);
        index = outcomes.push('open') - 1;
        runner.isTransactionActive = true;
        return Promise.resolve();
      },
      commitTransaction: () => {
        if (fake.failToCommit) return Promise.reject(fake.failToCommit);
        this.end(index, 'committed');
        runner.isTransactionActive = false;
        return Promise.resolve();
      },
      rollbackTransaction: () => {
        if (!runner.isTransactionActive) return Promise.reject(new Error('no transaction'));
        this.end(index, 'rolled back');
        runner.isTransactionActive = false;
        return Promise.resolve();
      },
      release: () => {
        this.checkedOut -= 1;
        return Promise.resolve();
      },
    };
    runner.manager = {
      queryRunner: runner,
      query: (sql: string, parameters?: readonly unknown[]) => this.record(sql, parameters, index),
    } as unknown as EntityManager;
    return runner;
  }

  private end(index: number | undefined, outcome: TransactionOutcome): void {
    if (index !== undefined) this.outcomes[index] = outcome;
  }

  private record(
    sql: string,
    parameters: readonly unknown[] | undefined,
    transaction: number | undefined,
  ): Promise<unknown> {
    this.queries.push({ sql, parameters, transaction });
    return this.behaviour.query ? this.behaviour.query(sql) : Promise.resolve([]);
  }
}
