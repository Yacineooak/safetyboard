import type { ActionStatus, IncidentStatus, Role, Severity } from '@safetyboard/shared';

/*
 * Synthetic demo data for the two fictional tenants of the local stack. Tenant ids and
 * `keycloakSub` values match docker/keycloak/realm-export.json (a unit test checks it), so a
 * demo user's token resolves to their row here. People, companies, places and events are
 * invented. Dates are relative to the moment the seed runs, so the dashboard has recent data.
 */

export interface DemoUser {
  readonly keycloakSub: string;
  readonly email: string;
  readonly displayName: string;
  readonly role: Role;
}

export interface DemoAction {
  readonly title: string;
  readonly description?: string;
  /** Email of the owner. */
  readonly owner?: string;
  /** Days from the seed date; negative means already due. */
  readonly dueInDays: number;
  readonly status: ActionStatus;
  /** For `done` actions: days after the incident was reported. */
  readonly completedAfterDays?: number;
}

export interface DemoIncident {
  readonly site: string;
  readonly title: string;
  readonly description: string;
  readonly severity: Severity;
  readonly status: IncidentStatus;
  readonly occurredDaysAgo: number;
  /** Emails of the reporter and the assignee. */
  readonly reportedBy: string;
  readonly assignedTo?: string;
  /** For `closed` incidents: days after the incident was reported. */
  readonly closedAfterDays?: number;
  readonly actions?: readonly DemoAction[];
}

export interface DemoTenant {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly users: readonly DemoUser[];
  readonly sites: readonly { readonly name: string; readonly address: string }[];
  readonly incidents: readonly DemoIncident[];
}

const ALDER = {
  admin: 'admin@alder.example',
  manager: 'manager@alder.example',
  reporter: 'reporter@alder.example',
  reporter2: 'reporter2@alder.example',
  viewer: 'viewer@alder.example',
} as const;

const BIRCH = {
  admin: 'admin@birch.example',
  manager: 'manager@birch.example',
  reporter: 'reporter@birch.example',
  reporter2: 'reporter2@birch.example',
  viewer: 'viewer@birch.example',
} as const;

export const DEMO_TENANTS: readonly DemoTenant[] = [
  {
    id: '8c670997-b241-4217-b1b9-0f25fffe5ec1',
    name: 'Alder Works',
    slug: 'alder-works',
    users: [
      {
        keycloakSub: '55c3b478-763e-492a-ac82-35c7a7358c25',
        email: ALDER.admin,
        displayName: 'Amara Okafor',
        role: 'admin',
      },
      {
        keycloakSub: 'f4bb00cf-64f8-4535-b9a2-71149ec141f7',
        email: ALDER.manager,
        displayName: 'Lukas Brandt',
        role: 'manager',
      },
      {
        keycloakSub: '48c3e366-adf9-41dd-86d9-73cd31f7bb0c',
        email: ALDER.reporter,
        displayName: 'Priya Raman',
        role: 'reporter',
      },
      {
        keycloakSub: 'f83bf4a8-f454-4af4-87d6-17f3f593dc7f',
        email: ALDER.reporter2,
        displayName: 'Tomás Ferreira',
        role: 'reporter',
      },
      {
        keycloakSub: 'e5c18ad9-c141-42cb-a1e3-6488174a1239',
        email: ALDER.viewer,
        displayName: 'Hana Sato',
        role: 'viewer',
      },
    ],
    sites: [
      { name: 'North Assembly Hall', address: '1 Foundry Lane, Alderton' },
      { name: 'Riverside Warehouse', address: '48 Quay Road, Alderton' },
      { name: 'Materials Test Lab', address: '1 Foundry Lane, Building C, Alderton' },
    ],
    incidents: [
      {
        site: 'North Assembly Hall',
        title: 'Slip on wet floor at the canteen entrance',
        description:
          'An employee slipped on rainwater tracked in at the canteen entrance and bruised a knee. First aid was given on site.',
        severity: 'low',
        status: 'closed',
        occurredDaysAgo: 40,
        reportedBy: ALDER.reporter2,
        assignedTo: ALDER.manager,
        closedAfterDays: 10,
        actions: [
          {
            title: 'Install entrance matting at the canteen',
            owner: ALDER.manager,
            dueInDays: -33,
            status: 'done',
            completedAfterDays: 6,
          },
          {
            title: 'Add a wet-floor sign to the entrance cleaning routine',
            owner: ALDER.admin,
            dueInDays: -33,
            status: 'done',
            completedAfterDays: 8,
          },
        ],
      },
      {
        site: 'North Assembly Hall',
        title: 'Bench grinder used without its guard in the maintenance workshop',
        description:
          'The tool rest and spark guard of the bench grinder had been removed. An operator used the grinder without eye protection; no injury.',
        severity: 'high',
        status: 'corrective_action',
        occurredDaysAgo: 15,
        reportedBy: ALDER.reporter,
        assignedTo: ALDER.manager,
        actions: [
          {
            title: 'Refit the tool rest and spark guard; lock out the grinder until inspected',
            owner: ALDER.manager,
            dueInDays: -5,
            status: 'open',
          },
          {
            title: 'Brief the maintenance team on grinder pre-use checks',
            description:
              'Cover guards, eye protection and the lock-out tag at the next toolbox talk.',
            owner: ALDER.reporter,
            dueInDays: 7,
            status: 'open',
          },
        ],
      },
      {
        site: 'Materials Test Lab',
        title: 'Chemical splash while preparing tensile samples',
        description:
          'A technician was splashed on the forearm with diluted etching solution while decanting it. The safety shower was used immediately and the technician was checked at the clinic.',
        severity: 'critical',
        status: 'investigating',
        occurredDaysAgo: 9,
        reportedBy: ALDER.reporter,
        assignedTo: ALDER.admin,
        actions: [
          {
            title: 'Review the decanting procedure and provide a dispensing pump',
            owner: ALDER.admin,
            dueInDays: 10,
            status: 'open',
          },
          {
            title: 'Assess a lower-hazard etching solution',
            description: 'Not assigned yet: waiting for the supplier data sheets.',
            dueInDays: 21,
            status: 'open',
          },
        ],
      },
      {
        site: 'North Assembly Hall',
        title: 'Hydraulic oil leak under press line 2',
        description:
          'Oil pooled under the press during the night shift. The area was coned off and absorbent applied. Maintenance suspects a split hose on the main cylinder.',
        severity: 'high',
        status: 'investigating',
        occurredDaysAgo: 6,
        reportedBy: ALDER.reporter2,
        assignedTo: ALDER.manager,
        actions: [
          {
            title: 'Replace the hydraulic hose on the main cylinder of press line 2',
            owner: ALDER.manager,
            dueInDays: 3,
            status: 'in_progress',
          },
        ],
      },
      {
        site: 'Riverside Warehouse',
        title: 'Forklift reversed without a spotter at loading bay 3',
        description:
          'A forklift reversed out of bay 3 while a picker was walking behind it. No contact was made. The reversing alarm worked, but the aisle mirror was fogged.',
        severity: 'medium',
        status: 'reported',
        occurredDaysAgo: 2,
        reportedBy: ALDER.reporter,
      },
      {
        site: 'Riverside Warehouse',
        title: 'Pallet racking upright struck by a reach truck',
        description:
          'Upright 14B is visibly bent at the base after a reach truck strike. The bay was unloaded and taped off until the racking is inspected.',
        severity: 'critical',
        status: 'reported',
        occurredDaysAgo: 1,
        reportedBy: ALDER.reporter2,
      },
    ],
  },
  {
    id: '5de35dab-80d5-4903-85bc-3be5d3c93421',
    name: 'Birch Freight',
    slug: 'birch-freight',
    users: [
      {
        keycloakSub: 'e65aa4cf-bd43-4381-9870-f4161e916364',
        email: BIRCH.admin,
        displayName: 'Daniel Mensah',
        role: 'admin',
      },
      {
        keycloakSub: 'be3f876c-1ac4-4cbf-998d-4ec4af17896c',
        email: BIRCH.manager,
        displayName: 'Sofia Lindqvist',
        role: 'manager',
      },
      {
        keycloakSub: 'ed48ec96-d212-4e21-9be9-4c001f759c77',
        email: BIRCH.reporter,
        displayName: 'Omar Haddad',
        role: 'reporter',
      },
      {
        keycloakSub: '31b7b332-3ec8-4a92-9909-ef6e9bb635a1',
        email: BIRCH.reporter2,
        displayName: 'Grace Whitfield',
        role: 'reporter',
      },
      {
        keycloakSub: 'cb4924d9-662b-4f92-a641-7f88cddad38f',
        email: BIRCH.viewer,
        displayName: 'Mei Chen',
        role: 'viewer',
      },
    ],
    sites: [
      { name: 'Central Cross-Dock', address: '200 Junction Way, Birchfield' },
      { name: 'Harbour Depot', address: '7 Pier Street, Birchfield' },
      { name: 'Fleet Workshop', address: '15 Mill Road, Birchfield' },
    ],
    incidents: [
      {
        site: 'Fleet Workshop',
        title: 'Mechanic cut a hand on a sharp brake dust shield',
        description:
          'A mechanic cut the back of a hand on a sharp edge while removing a brake dust shield. Gloves were not worn for the task.',
        severity: 'medium',
        status: 'closed',
        occurredDaysAgo: 35,
        reportedBy: BIRCH.reporter2,
        assignedTo: BIRCH.admin,
        closedAfterDays: 15,
        actions: [
          {
            title: 'Add cut-resistant gloves to the brake job card',
            owner: BIRCH.admin,
            dueInDays: -25,
            status: 'done',
            completedAfterDays: 5,
          },
          {
            title: 'Deburr dust shields before refitting them',
            description: 'Superseded: worn shields are now replaced instead of refitted.',
            owner: BIRCH.manager,
            dueInDays: -25,
            status: 'cancelled',
          },
        ],
      },
      {
        site: 'Central Cross-Dock',
        title: 'Battery charging area blocked by stored pallets',
        description:
          'Empty pallets were stacked against the forklift chargers, blocking access to the isolation switch and the eyewash station.',
        severity: 'low',
        status: 'corrective_action',
        occurredDaysAgo: 12,
        reportedBy: BIRCH.reporter,
        assignedTo: BIRCH.manager,
        actions: [
          {
            title: 'Mark and enforce a keep-clear zone around the chargers',
            owner: BIRCH.manager,
            dueInDays: -2,
            status: 'open',
          },
          {
            title: 'Move empty pallet storage to yard bay B',
            owner: BIRCH.reporter,
            dueInDays: -6,
            status: 'done',
            completedAfterDays: 4,
          },
        ],
      },
      {
        site: 'Central Cross-Dock',
        title: 'Trailer pulled away while the dock leveller was deployed',
        description:
          'A driver pulled away from door 12 with the dock leveller still deployed. The leveller lip dropped; nobody was on the plate.',
        severity: 'critical',
        status: 'investigating',
        occurredDaysAgo: 4,
        reportedBy: BIRCH.reporter,
        assignedTo: BIRCH.manager,
        actions: [
          {
            title: 'Fit a wheel-chock interlock at doors 10 to 14',
            owner: BIRCH.manager,
            dueInDays: 14,
            status: 'in_progress',
          },
        ],
      },
      {
        site: 'Harbour Depot',
        title: 'Near miss: pedestrian crossed behind a reversing truck',
        description:
          'A visitor walked across the yard behind a reversing truck outside the marked walkway. The banksman stopped the truck in time.',
        severity: 'high',
        status: 'reported',
        occurredDaysAgo: 3,
        reportedBy: BIRCH.reporter,
      },
      {
        site: 'Harbour Depot',
        title: 'Ratchet strap snapped while securing a load',
        description:
          'A ratchet strap broke under tension and its hook struck the trailer side next to the driver. The strap was past its inspection date.',
        severity: 'medium',
        status: 'reported',
        occurredDaysAgo: 1,
        reportedBy: BIRCH.reporter2,
      },
    ],
  },
];
