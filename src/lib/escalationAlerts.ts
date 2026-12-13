/** An escalation left open this long is overdue; it is reminded again each time this passes. */
export const REMINDER_AFTER_MS = 12 * 60 * 60 * 1000;

export interface PendingEscalation {
  id?: string;
  _id?: string;
  createdAt: string;
}

/** What has already been alerted for each open escalation. */
export type AlertMemory = Record<string, { createdAt: string; alertedAt: number }>;

export function isOverdue(createdAt: string, now: number): boolean {
  return now - Date.parse(createdAt) >= REMINDER_AFTER_MS;
}

/**
 * Decides which desktop alerts are due: one when an escalation is new (or a
 * newer message reset its createdAt), then a reminder every 12 hours while it
 * stays open. Resolved escalations drop out of the returned memory.
 */
export function dueEscalationAlerts<T extends PendingEscalation>(pending: T[], memory: AlertMemory, now: number) {
  const alerts: { escalation: T; id: string; reminder: boolean }[] = [];
  const next: AlertMemory = {};

  for (const escalation of pending) {
    const id = String(escalation.id ?? escalation._id);
    const { createdAt } = escalation;
    const seen = memory[id];
    const overdue = isOverdue(createdAt, now);
    const due = !seen || seen.createdAt !== createdAt || (overdue && now - seen.alertedAt >= REMINDER_AFTER_MS);

    if (due) alerts.push({ escalation, id, reminder: overdue });
    next[id] = due ? { createdAt, alertedAt: now } : seen;
  }

  return { alerts, memory: next };
}

const CLEARED_KEY = "cleared_escalations";

/**
 * Identifies one showing of an open escalation in the bell. "Clear All" hides
 * that showing; a newer message or the next 12-hour reminder shows it again.
 */
export function bellKey(escalation: PendingEscalation, now = Date.now()): string {
  const round = Math.max(0, Math.floor((now - Date.parse(escalation.createdAt)) / REMINDER_AFTER_MS)) || 0;
  return `${escalation.id ?? escalation._id}:${escalation.createdAt}:${round}`;
}

export function readCleared(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(CLEARED_KEY) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeCleared(keys: string[]): string[] {
  const kept = keys.slice(-200);
  try {
    localStorage.setItem(CLEARED_KEY, JSON.stringify(kept));
  } catch {}
  return kept;
}
