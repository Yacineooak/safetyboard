import type { EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import { Site } from '../db/entities/index.js';
import { bindTenantScope, unbindTenantScope } from './request-tenant.js';
import { TenantContext, TenantScopeMissingError } from './tenant-context.js';
import { tenantIdSchema } from './tenant-id.js';

const tenantId = tenantIdSchema.parse('8c670997-b241-4217-b1b9-0f25fffe5ec1');

describe('TenantContext', () => {
  it('hands out repositories bound to the request transaction', () => {
    const repository = { marker: 'transaction-repository' };
    const getRepository = vi.fn(() => repository);
    const manager = { getRepository } as unknown as EntityManager;
    const request = {};
    const afterCommit = vi.fn();
    bindTenantScope(request, { tenantId, manager, afterCommit });
    const context = new TenantContext(request);
    const effect = () => undefined;

    expect(context.tenantId).toBe(tenantId);
    expect(context.manager).toBe(manager);
    expect(context.getRepository(Site)).toBe(repository);
    expect(getRepository).toHaveBeenCalledExactlyOnceWith(Site);
    context.afterCommit(effect);
    expect(afterCommit).toHaveBeenCalledExactlyOnceWith(effect);
  });

  it('refuses to work outside a tenant transaction', () => {
    const request = {};
    bindTenantScope(request, { tenantId, manager: {} as EntityManager, afterCommit: vi.fn() });
    unbindTenantScope(request);
    const context = new TenantContext(request);

    expect(() => context.getRepository(Site)).toThrow(TenantScopeMissingError);
    expect(() => new TenantContext({}).tenantId).toThrow(
      'Tenant data was accessed outside a tenant transaction',
    );
  });
});
