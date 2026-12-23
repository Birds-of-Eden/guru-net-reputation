import { createHash } from "node:crypto";
import {
  calendarPostingDueDate, isActiveMonth, POSTING_PERIOD_DAYS,
  postingPeriodCount, type PostingCycle,
} from "./posting-cycle";
import { addCalendarDays, addWorkingDays, isWeekend } from "../utils/working-days";

export type Mode = "auto" | "manual" | "remaining";
export const POST_PREFIX = "task_dep_";
export const COMMUNICATION_PREFIX = "task_desc_";

export class PostingError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export function day(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function parseOverride(value: unknown) {
  if (value == null || value === "") return;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const d = new Date(value + "T00:00:00");
    if (Number.isFinite(d.getTime()) && d.getDate() === Number(value.slice(-2))) return d;
  }
  throw new PostingError("Choose a valid due date (YYYY-MM-DD).");
}

export function postingWindow(client: {
  startDate: Date | null;
  renewalDate: Date | null;
  dueDate: Date | null;
  package: { totalMonths: number | null } | null;
}) {
  const start = client.renewalDate ?? client.startDate;
  if (!start || !client.dueDate) throw new PostingError("Client start and due dates are required.");
  const origin = day(start);
  const end = day(client.dueDate);
  // Renewal already owns its first day. Never shift it by another seven working days.
  const anchor = client.renewalDate ? origin : addWorkingDays(origin, 7);
  const periods = client.package?.totalMonths ?? postingPeriodCount(origin, end);
  const key = client.renewalDate ? "renewal:" + client.renewalDate.toISOString().slice(0, 10) : "initial";
  return { origin, anchor, end, periods, key };
}

type Window = ReturnType<typeof postingWindow>;
export type Site = {
  clientId: string;
  assignmentId: string;
  assetId: number;
  category: string;
  frequency: number;
  cycle: PostingCycle;
};

export type Slot = {
  id: string;
  period: string;
  occurrence: number;
  sequence: number;
  due: Date;
};

export function taskKey(prefix: string, site: Site, ...parts: (string | number)[]) {
  const key = [site.clientId, site.assignmentId, site.assetId, ...parts];
  return prefix + createHash("sha256").update(JSON.stringify(key)).digest("hex");
}

// These categories have one fixed milestone per period, even for higher frequencies.
export const milestones = new Map([
  ["Content Writing", 3], ["Backlinks", 2], ["Review Removal", 3],
  ["Summary Report", 3], ["Guest Posting", 3],
]);

export function schedule(site: Site, window: Window) {
  const slots: Slot[] = [];
  const { frequency, cycle } = site;
  const fixed = milestones.get(site.category);
  const limit = Math.min(window.periods, fixed ?? Infinity);
  if (frequency <= 0) return slots;
  for (let index = 0; index < limit; index++) {
    if (!isActiveMonth(index, cycle)) continue;
    const period = window.key + ":" + index;
    for (let occurrence = 1; occurrence <= (fixed ? 1 : frequency); occurrence++) {
      const sequence = slots.length + 1;
      if (sequence > (cycle.maxPosts ?? Infinity)) return slots;
      const due = fixed
        ? addCalendarDays(window.origin, (index + 1) * POSTING_PERIOD_DAYS)
        : calendarPostingDueDate(window.anchor, sequence, frequency, cycle);
      if (due > window.end) return slots;
      slots.push({
        id: taskKey(POST_PREFIX, site, period, occurrence),
        period, occurrence, sequence, due,
      });
    }
  }
  return slots;
}

function periodOf(date: Date, window: Window, fixed: boolean) {
  const serial = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
  // Fixed milestones fall on days 30, 60, 90 from the package start.
  const delta = fixed
    ? serial(date) - serial(window.origin) - 1
    : serial(date) - serial(window.anchor);
  return window.key + ":" + Math.floor(delta / POSTING_PERIOD_DAYS);
}

export function requestedSlots(
  slots: Slot[], mode: Mode, today: Date, window: Window, site: Site, override?: Date
) {
  if (mode === "auto") return slots.filter(s => s.due <= today);
  if (mode === "remaining") return slots.filter(s => s.due > today);
  if (!override) return slots;
  const fixed = milestones.has(site.category);
  const period = periodOf(override, window, fixed);
  const matching = slots.filter(s => fixed ? +s.due === +override : s.period === period);
  if (!matching.length || override > window.end || (!fixed && isWeekend(override))) {
    throw new PostingError("Choose a working day in an active posting period. Fixed milestones require their scheduled date.");
  }
  return matching.map(s => ({ ...s, due: override }));
}

export type Existing = { id: string; dueDate: Date | null; task_field_01: string | null };

// Reserve the complete schedule BEFORE filtering by today or a manual target.
// Match known identities first. For older rows, reserve matching due days before
// charging moved/duplicate dates to other available occurrences in that period.
export function occupiedSlots(slots: Slot[], rows: Existing[], window: Window, site: Site) {
  const occupied = new Set<string>();
  const byPeriod = new Map<string, Slot[]>();
  for (const slot of slots) {
    if (!byPeriod.has(slot.period)) byPeriod.set(slot.period, []);
    byPeriod.get(slot.period)!.push(slot);
  }
  const fixed = milestones.has(site.category);
  const extra = new Map<string, (Date | null)[]>();
  const ids = new Set(slots.map(s => s.id));
  for (const row of rows) {
    const known = ids.has(row.id);
    if (known) occupied.add(row.id);
    const stored = row.id.startsWith(POST_PREFIX) ? row.task_field_01 : null;
    const actual = row.dueDate && periodOf(row.dueDate, window, fixed);
    if (!actual && !stored) {
      // No safe way to place an undated legacy posting. Leave history alone.
      return ids;
    }
    for (const period of new Set([stored, actual])) {
      if (!period || !byPeriod.has(period) || (known && period === stored)) continue;
      if (!extra.has(period)) extra.set(period, []);
      extra.get(period)!.push(row.dueDate && day(row.dueDate));
    }
  }
  for (const [period, dates] of extra) {
    const free = byPeriod.get(period)!.filter(s => !occupied.has(s.id));
    let unmatched = 0;
    for (const date of dates) {
      const match = date && free.find(s => !occupied.has(s.id) && +s.due === +date);
      if (match) occupied.add(match.id);
      else unmatched++;
    }
    for (const slot of free) {
      if (!unmatched) break;
      if (occupied.has(slot.id)) continue;
      occupied.add(slot.id);
      unmatched--;
    }
  }
  return occupied;
}

type ReviewedRow = Existing & {
  status: string;
  name: string;
  templateSiteAssetId: number | null;
  task_field_03: number | null;
  completionLink: string | null;
  notes: string | null;
  category: { name: string } | null;
};

// Keep the package's original period IDs, offsets and sequence numbers. A
// category can finish ahead of the calendar, but pending future rows don't
// advance it. Multiple sites and occurrences share a single period.
export function reviewedPlan(
  site: Site & { src: { name?: string; completionLink: string | null } },
  window: Window, rows: ReviewedRow[], now: Date,
) {
  const today = day(now);
  const fixed = milestones.has(site.category);
  const periodIndex = (key: string) => Number(key.slice(key.lastIndexOf(":") + 1));
  const current = Math.max(0, periodIndex(periodOf(today, window, fixed)));
  const closed = new Map<number, boolean>();
  const existing: ReviewedRow[] = [];
  const base = (name: string) => name.replace(/\s*-\s*\d+\s*$/, "").trim();
  const sourceName = base(site.src.name ?? "");
  for (const row of rows) {
    if (row.id.startsWith(COMMUNICATION_PREFIX)) continue;
    // A cancelled canonical ID still occupies its unique database key.
    if (row.status === "cancelled" && !row.id.startsWith(POST_PREFIX)) continue;
    const generated = row.id.startsWith(POST_PREFIX) || row.id.startsWith("task_dem_");
    const sameCategory = row.category?.name === site.category;
    if (!generated && !(sameCategory && (
      ["Blog Posting", "Social Activity"].includes(site.category) ||
      row.notes?.startsWith("[AUTO-GENERATED] Posting ") ||
      (!row.templateSiteAssetId && /-\s*\d+$/.test(row.name))
    ))) continue;
    const stored = row.id.startsWith(POST_PREFIX) ? row.task_field_01 : null;
    if (stored && !stored.startsWith(window.key + ":")) continue;
    if (!stored && row.dueDate && (row.dueDate < window.origin || day(row.dueDate) > window.end)) continue;

    const assetId = row.templateSiteAssetId ?? (generated ? row.task_field_03 : null);
    // Distribution's legacy rows have neither an asset FK nor a period.
    // A conflicting link takes precedence over a matching task name.
    const legacyMatch = assetId == null && sameCategory && (
      row.completionLink && site.src.completionLink
        ? row.completionLink === site.src.completionLink
        : sourceName && /-\s*\d+\s*$/.test(row.name) && base(row.name) === sourceName
    );
    if (assetId === site.assetId || legacyMatch) {
      existing.push(row);
    }
    if (row.status === "cancelled" || !sameCategory || row.id.startsWith("task_dem_")) continue;
    const period = stored ?? (row.dueDate && periodOf(row.dueDate, window, fixed));
    const serial = /-\s*(\d+)$/.exec(row.name);
    const index = period ? periodIndex(period) : serial ? Number(serial[1]) - 1 : -1;
    if (index < 0 || index >= window.periods) continue;
    const done = ["qc_approved", "completed", "data_entered"].includes(row.status);
    closed.set(index, (closed.get(index) ?? true) && done);
  }
  const full = schedule(site, window);
  const used = occupiedSlots(full, existing.filter(r => !r.id.startsWith("task_dem_")), window, site);
  const slots: Slot[] = [];
  for (const slot of full) {
    const index = periodIndex(slot.period);
    if (index < current || closed.get(index) || used.has(slot.id)) continue;
    let due = slot.due;
    if (due < today) {
      if (fixed) continue;
      due = isWeekend(today) ? addWorkingDays(today, 1) : today;
      if (periodOf(due, window, false) !== slot.period) continue;
    }
    if (due <= window.end) slots.push({ ...slot, due });
  }
  return { slots, existing };
}
