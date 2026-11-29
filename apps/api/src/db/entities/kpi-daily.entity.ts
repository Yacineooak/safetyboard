import type { Severity } from '@safetyboard/shared';
import { Column, Entity, PrimaryColumn } from 'typeorm';

/** Dashboard figures for one tenant and day, written by the nightly aggregation job. */
@Entity({ name: 'kpi_daily' })
export class KpiDaily {
  @PrimaryColumn({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  /** Calendar date (`YYYY-MM-DD`). */
  @PrimaryColumn({ type: 'date' })
  day!: string;

  @Column({ name: 'open_incidents', type: 'integer' })
  openIncidents!: number;

  @Column({ name: 'overdue_actions', type: 'integer' })
  overdueActions!: number;

  /** numeric: the driver returns it as a string so no precision is lost. Null with no closures. */
  @Column({ name: 'mean_hours_to_close', type: 'numeric', precision: 10, scale: 2, nullable: true })
  meanHoursToClose!: string | null;

  @Column({ name: 'severity_counts', type: 'jsonb' })
  severityCounts!: Partial<Record<Severity, number>>;
}
