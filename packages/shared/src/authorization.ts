import type { IncidentStatus, Role } from './domain.js';

/**
 * What a caller may attempt, one entry per row of the role matrix. The API enforces them on
 * routes (`@RequireCapability`); the web app can use the same table to show only the actions
 * a user may take.
 */
export const CAPABILITIES = [
  /** Read incidents, corrective actions and the dashboard. */
  'read',
  'incident:create',
  /** Edit an incident or move it through the workflow. */
  'incident:edit',
  /** Create corrective actions and assign their owners. */
  'action:manage',
  'action:complete',
  'incident:reopen',
  'user:manage',
  'site:manage',
  'export:csv',
] as const;
export type Capability = (typeof CAPABILITIES)[number];

/**
 * `true`: always granted. `false`: never. A condition: granted only for resources that meet it,
 * which the service layer checks once it has loaded the resource.
 *
 * - `own-incident-while-reported`: the caller reported the incident, and it is still `reported`
 *   (investigation has not started).
 * - `own-action`: the caller owns the corrective action.
 */
export type Grant = boolean | 'own-incident-while-reported' | 'own-action';

/** The role matrix. Every cell is covered by a test, in this package and in the API. */
export const ROLE_MATRIX = {
  read: { admin: true, manager: true, reporter: true, viewer: true },
  'incident:create': { admin: true, manager: true, reporter: true, viewer: false },
  'incident:edit': {
    admin: true,
    manager: true,
    reporter: 'own-incident-while-reported',
    viewer: false,
  },
  'action:manage': { admin: true, manager: true, reporter: false, viewer: false },
  'action:complete': { admin: true, manager: true, reporter: 'own-action', viewer: false },
  'incident:reopen': { admin: true, manager: false, reporter: false, viewer: false },
  'user:manage': { admin: true, manager: false, reporter: false, viewer: false },
  'site:manage': { admin: true, manager: false, reporter: false, viewer: false },
  'export:csv': { admin: true, manager: true, reporter: false, viewer: false },
} as const satisfies Record<Capability, Record<Role, Grant>>;

/**
 * Whether any of the roles may attempt the capability: granted outright or under a condition.
 * This is the route-level check. A conditional grant still needs {@link canEditIncident} or
 * {@link canCompleteAction} on the loaded resource.
 */
export function mayAttempt(roles: readonly Role[], capability: Capability): boolean {
  return roles.some((role) => ROLE_MATRIX[capability][role] !== false);
}

/** The capabilities the roles may attempt, in matrix order. */
export function capabilitiesOf(roles: readonly Role[]): Capability[] {
  return CAPABILITIES.filter((capability) => mayAttempt(roles, capability));
}

/** A caller as resource-level rules see them. */
export interface Actor {
  /** The caller's `users.id`, resolved from the access token's `sub`. */
  readonly userId: string;
  readonly roles: readonly Role[];
}

function granted(
  actor: Actor,
  capability: Capability,
  condition: (grant: Grant) => boolean,
): boolean {
  return actor.roles.some((role) => {
    const grant: Grant = ROLE_MATRIX[capability][role];
    return grant === true || (grant !== false && condition(grant));
  });
}

/** Whether the actor may edit or transition this incident. */
export function canEditIncident(
  actor: Actor,
  incident: { readonly reportedBy: string; readonly status: IncidentStatus },
): boolean {
  return granted(
    actor,
    'incident:edit',
    (grant) =>
      grant === 'own-incident-while-reported' &&
      incident.reportedBy === actor.userId &&
      incident.status === 'reported',
  );
}

/** Whether the actor may mark this corrective action as done. */
export function canCompleteAction(
  actor: Actor,
  action: { readonly ownerId: string | null },
): boolean {
  return granted(
    actor,
    'action:complete',
    (grant) => grant === 'own-action' && action.ownerId === actor.userId,
  );
}
