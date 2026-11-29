import { Column, Entity, PrimaryColumn } from 'typeorm';

/** The last incident reference number handed out for a tenant and year. */
@Entity({ name: 'incident_reference_counters' })
export class IncidentReferenceCounter {
  @PrimaryColumn({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @PrimaryColumn({ type: 'integer' })
  year!: number;

  @Column({ name: 'last_number', type: 'integer' })
  lastNumber!: number;
}
