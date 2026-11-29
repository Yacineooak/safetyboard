import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

/**
 * An organization using SafetyBoard. Its id is the `tenant_id` claim Keycloak puts in access
 * tokens, so it is assigned when the tenant is provisioned rather than generated here.
 */
@Entity({ name: 'tenants' })
export class Tenant {
  @PrimaryColumn({ type: 'uuid' })
  id!: string;

  @Column({ type: 'text' })
  name!: string;

  @Column({ type: 'text' })
  slug!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
