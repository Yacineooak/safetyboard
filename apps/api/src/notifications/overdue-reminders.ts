import type { EntityManager } from 'typeorm';

/** Owners with at least one open or in-progress action due before `day`. */
export const OWNERS_TO_REMIND_SQL = `
  SELECT DISTINCT owner_id FROM corrective_actions
   WHERE owner_id IS NOT NULL AND status IN ('open', 'in_progress') AND due_date < $1::date
   ORDER BY owner_id`;

export const OVERDUE_FOR_OWNER_SQL = `
  SELECT u.email, u.display_name, a.title, a.due_date::text AS due_date, i.reference
    FROM corrective_actions a
    JOIN users u ON u.tenant_id = a.tenant_id AND u.id = a.owner_id
    JOIN incidents i ON i.tenant_id = a.tenant_id AND i.id = a.incident_id
   WHERE a.owner_id = $1 AND a.status IN ('open', 'in_progress') AND a.due_date < $2::date
   ORDER BY a.due_date, i.reference`;

export interface ReminderEmail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

export async function ownersToRemind(manager: EntityManager, day: string): Promise<string[]> {
  const rows = await manager.query<{ owner_id: string }[]>(OWNERS_TO_REMIND_SQL, [day]);
  return rows.map((row) => row.owner_id);
}

/**
 * The reminder for one owner, or undefined when nothing is overdue any more (it was completed
 * since the fan-out). Plain text only: titles are user input and are never interpreted.
 */
export async function reminderFor(
  manager: EntityManager,
  ownerId: string,
  day: string,
): Promise<ReminderEmail | undefined> {
  const rows = await manager.query<
    { email: string; display_name: string; title: string; due_date: string; reference: string }[]
  >(OVERDUE_FOR_OWNER_SQL, [ownerId, day]);
  const [first] = rows;
  if (first === undefined) return undefined;
  const lines = rows.map((row) => `- ${row.reference}: ${row.title} (due ${row.due_date})`);
  return {
    to: first.email,
    subject:
      rows.length === 1
        ? '1 corrective action is overdue'
        : `${String(rows.length)} corrective actions are overdue`,
    text: [
      `Hello ${first.display_name},`,
      '',
      `These corrective actions you own were due before ${day} and are still open:`,
      '',
      ...lines,
      '',
      'Complete them, or ask your manager to reschedule them, in SafetyBoard.',
    ].join('\n'),
  };
}
