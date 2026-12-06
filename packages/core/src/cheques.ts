import { z } from "zod";
import { coerceAmountMinor } from "./ai";
import { addDaysIso } from "./invoices";
import { normalizeCurrencyCode } from "./money";

/**
 * Cheque domain logic (BUILD_PLAN F9, §5): the explicit status machine,
 * due-date alerts and calendar grouping. Pure functions only; persistence
 * and payment effects live in the web cheque service. Money is integer
 * minor units everywhere.
 */

export const CHEQUE_STATUSES = ["held", "deposited", "cleared", "bounced", "returned", "cancelled"] as const;
export type ChequeStatus = (typeof CHEQUE_STATUSES)[number];
export type ChequeDirection = "receivable" | "payable";

/**
 * The F9 machine, pinned by the acceptance criteria: a cheque is HELD when
 * registered, DEPOSITED at the bank, then CLEARED or BOUNCED (or RETURNED
 * uncashed). A held cheque may also be RETURNED to its drawer or CANCELLED.
 * cleared/bounced/returned/cancelled are terminal.
 */
const TRANSITIONS: Record<ChequeStatus, readonly ChequeStatus[]> = {
  held: ["deposited", "returned", "cancelled"],
  deposited: ["cleared", "bounced", "returned"],
  cleared: [],
  bounced: [],
  returned: [],
  cancelled: [],
};

export function canTransitionCheque(from: ChequeStatus, to: ChequeStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export class ChequeTransitionError extends Error {
  constructor(from: ChequeStatus, to: ChequeStatus) {
    super(`Illegal cheque status transition: ${from} -> ${to}`);
    this.name = "ChequeTransitionError";
  }
}

export function assertChequeTransition(from: ChequeStatus, to: ChequeStatus): void {
  if (!canTransitionCheque(from, to)) throw new ChequeTransitionError(from, to);
}

export function isTerminalChequeStatus(status: ChequeStatus): boolean {
  return TRANSITIONS[status].length === 0;
}

// ------------------------------------------------------------------- alerts
export type ChequeAlertKind = "due_in_3_days" | "due_today";

/**
 * F9 alerts: exactly 3 days before the due date and on the due date itself,
 * for cheques still in play (held or deposited — a cleared/bounced cheque
 * needs no reminder). The caller persists one alert row per (cheque, kind),
 * which is what makes the alert job idempotent.
 */
export function dueAlertKind(
  cheque: { dueDate: string; status: ChequeStatus },
  today: string,
): ChequeAlertKind | null {
  if (cheque.status !== "held" && cheque.status !== "deposited") return null;
  if (cheque.dueDate === today) return "due_today";
  if (cheque.dueDate === addDaysIso(today, 3)) return "due_in_3_days";
  return null;
}

// ----------------------------------------------------------------- calendar
export interface ChequeWeekGroup<T> {
  /** ISO date (YYYY-MM-DD) of the Monday starting the week. */
  weekStart: string;
  cheques: T[];
}

/** Monday (ISO) of the week containing an ISO date. */
export function mondayOfWeek(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dow = new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay(); // 0=Sun..6=Sat
  const offset = (dow + 6) % 7; // days since Monday
  return addDaysIso(isoDate, -offset);
}

/** F9 calendar view: cheques grouped by the ISO week of their due date, weeks ascending, cheques by due date then id. */
export function groupChequesByWeek<T extends { dueDate: string; id: string }>(cheques: readonly T[]): ChequeWeekGroup<T>[] {
  const byWeek = new Map<string, T[]>();
  for (const c of cheques) {
    const week = mondayOfWeek(c.dueDate);
    const list = byWeek.get(week) ?? [];
    list.push(c);
    byWeek.set(week, list);
  }
  return [...byWeek.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([weekStart, list]) => ({
      weekStart,
      cheques: list.sort((a, b) => (a.dueDate === b.dueDate ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.dueDate < b.dueDate ? -1 : 1)),
    }));
}

// ------------------------------------------------- photo extraction (claim)
/**
 * Cheque photo extraction (F9 via the F6/F7 vision pipeline): the model's
 * output is an untrusted CLAIM the merchant reviews in a pre-filled form —
 * it is never registered directly. Zod-validated like every LLM output
 * (hard rule 4); invalid output parses to null and the merchant types the
 * cheque by hand.
 */
function chequeAmountMinorFieldForCurrency(currency: string = "EGP") {
  const code = normalizeCurrencyCode(currency);
  return z.union([z.number(), z.string()]).transform((v, ctx) => {
    const minor = coerceAmountMinor(v, code);
    if (minor === null || minor <= 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `amount_minor must be a positive readable ${code} amount` });
      return z.NEVER;
    }
    return minor;
  });
}
const chequeAmountMinorField = chequeAmountMinorFieldForCurrency("EGP");

function isValidChequeDate(iso: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return false;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

const chequeDateField = z.string().refine(isValidChequeDate, "must be a valid YYYY-MM-DD calendar date");

const chequeExtractionSchema = z.object({
  number: z.string().trim().min(1).max(40).nullable(),
  bank: z.string().trim().min(1).max(120).nullable(),
  amount_minor: chequeAmountMinorField.nullable(),
  issue_date: chequeDateField.nullable(),
  due_date: chequeDateField.nullable(),
  drawer_name: z.string().trim().nullable().optional().default(null),
  payee_name: z.string().trim().nullable().optional().default(null),
  confidence: z.number().min(0).max(1),
});
export type ChequeExtraction = z.infer<typeof chequeExtractionSchema>;

export function parseChequeExtraction(input: unknown, currency: string = "EGP"): ChequeExtraction | null {
  const code = normalizeCurrencyCode(currency);
  const schema = code === "EGP"
    ? chequeExtractionSchema
    : chequeExtractionSchema.extend({ amount_minor: chequeAmountMinorFieldForCurrency(code).nullable() });
  const parsed = schema.safeParse(input);
  return parsed.success ? parsed.data : null;
}
