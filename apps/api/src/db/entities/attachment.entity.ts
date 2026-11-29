import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** File evidence for an incident. The bytes live in object storage under `object_key`. */
@Entity({ name: 'attachments' })
export class Attachment {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ name: 'incident_id', type: 'uuid' })
  incidentId!: string;

  /** Random key prefixed with the tenant id (`<tenant_id>/...`); the database enforces the prefix. */
  @Column({ name: 'object_key', type: 'text' })
  objectKey!: string;

  @Column({ type: 'text' })
  filename!: string;

  @Column({ name: 'content_type', type: 'text' })
  contentType!: string;

  @Column({ name: 'size_bytes', type: 'integer' })
  sizeBytes!: number;

  @Column({ name: 'uploaded_by', type: 'uuid' })
  uploadedBy!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
