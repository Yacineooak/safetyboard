import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * One row of the append-only audit trail. The runtime role may only insert and read; a trigger
 * rejects UPDATE, DELETE and TRUNCATE for every role, the schema owner included.
 */
@Entity({ name: 'audit_log' })
export class AuditLogEntry {
  /** bigint: the driver returns it as a string so no precision is lost. */
  @PrimaryGeneratedColumn('identity', { type: 'bigint', generatedIdentity: 'ALWAYS' })
  id!: string;

  /**
   * The id clients see: random, so it says nothing about other tenants (the identity above is
   * one sequence for all of them). Set by the database.
   */
  @Column({ name: 'public_id', type: 'uuid', insert: false, update: false })
  publicId!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  /** Null for system actors such as background jobs. */
  @Column({ name: 'actor_id', type: 'uuid', nullable: true })
  actorId!: string | null;

  @Column({ type: 'text' })
  action!: string;

  @Column({ name: 'entity_type', type: 'text' })
  entityType!: string;

  @Column({ name: 'entity_id', type: 'uuid', nullable: true })
  entityId!: string | null;

  @Column({ type: 'jsonb' })
  diff!: Record<string, unknown>;

  @Column({ name: 'request_id', type: 'text', nullable: true })
  requestId!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
