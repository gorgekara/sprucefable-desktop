import type {
  AutomationSchedulePreview,
  AutomationScheduleType,
} from "../shared/types.js";

export interface ScheduleSpec {
  scheduleType: AutomationScheduleType;
  intervalMinutes?: number | null;
  timeOfDay?: string | null;
  daysOfWeek?: number[] | null;
  cronExpression?: string | null;
  runAt?: string | null;
}

interface ParsedCronField {
  values: Set<number>;
  sorted: number[];
  isWildcard: boolean;
}

interface ParsedCron {
  minute: ParsedCronField;
  hour: ParsedCronField;
  dayOfMonth: ParsedCronField;
  month: ParsedCronField;
  dayOfWeek: ParsedCronField;
}

const MONTH_ALIASES: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const DOW_ALIASES: Record<string, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};

const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function parseCronTokenValue(
  raw: string,
  min: number,
  max: number,
  aliases?: Record<string, number>,
  normalizeSevenToZero = false
): number {
  const clean = raw.trim().toLowerCase();
  if (!clean) {
    throw new Error("Empty cron token.");
  }
  let val: number;
  if (aliases && clean in aliases) {
    val = aliases[clean];
  } else if (/^\d+$/.test(clean)) {
    val = Number(clean);
  } else {
    throw new Error(`Invalid cron value "${raw}".`);
  }
  if (normalizeSevenToZero && val === 7) val = 0;
  if (!Number.isInteger(val) || val < min || val > max) {
    throw new Error(`Cron value "${raw}" is out of range (${min} to ${max}).`);
  }
  return val;
}

function parseCronField(
  expr: string,
  min: number,
  max: number,
  aliases?: Record<string, number>,
  normalizeSevenToZero = false
): ParsedCronField {
  const trimmed = expr.trim();
  if (!trimmed) {
    throw new Error("Cron field cannot be empty.");
  }
  const isWildcard = trimmed === "*";
  const values = new Set<number>();

  for (const part of trimmed.split(",")) {
    const cleanPart = part.trim();
    if (!cleanPart) {
      throw new Error(`Invalid empty list entry in "${expr}".`);
    }
    const slashParts = cleanPart.split("/");
    if (slashParts.length > 2) {
      throw new Error(`Invalid step syntax in "${cleanPart}".`);
    }
    const [rangePart, stepPart] = slashParts;
    let step = 1;
    if (stepPart !== undefined) {
      if (!/^\d+$/.test(stepPart.trim())) {
        throw new Error(`Invalid step value "${stepPart}".`);
      }
      step = Number(stepPart.trim());
      if (!Number.isInteger(step) || step < 1 || step > max - min + 1) {
        throw new Error(`Step "${stepPart}" must be between 1 and ${max - min + 1}.`);
      }
    }

    if (rangePart === "*") {
      for (let v = min; v <= max; v += step) {
        values.add(v);
      }
      continue;
    }

    if (rangePart.includes("-")) {
      const dashParts = rangePart.split("-");
      if (dashParts.length !== 2) {
        throw new Error(`Invalid range "${rangePart}".`);
      }
      const rawStart = parseCronTokenValue(
        dashParts[0],
        min,
        normalizeSevenToZero ? max + 1 : max,
        aliases,
        false
      );
      const end = parseCronTokenValue(
        dashParts[1],
        min,
        normalizeSevenToZero ? max + 1 : max,
        aliases,
        false
      );
      if (normalizeSevenToZero && rawStart === 7 && end === 7) {
        values.add(0);
        continue;
      }
      const start = normalizeSevenToZero && rawStart === 7 ? 0 : rawStart;
      if (normalizeSevenToZero && end === 7) {
        // Allow ranges like FRI-SUN (5-7) cleanly
        for (let v = start; v <= 7; v += step) {
          values.add(v === 7 ? 0 : v);
        }
        continue;
      }
      if (normalizeSevenToZero && end < start) {
        // Wrap-around weekday range like FRI-MON (5-1)
        const seq: number[] = [];
        let cur = start;
        for (let guard = 0; guard < 8; guard++) {
          seq.push(cur);
          if (cur === end) break;
          cur = (cur + 1) % 7;
        }
        for (let i = 0; i < seq.length; i += step) {
          values.add(seq[i]);
        }
        continue;
      }
      if (end < start) {
        throw new Error(`Range start (${start}) cannot exceed end (${end}) in "${rangePart}".`);
      }
      for (let v = start; v <= end; v += step) {
        values.add(v);
      }
      continue;
    }

    const single = parseCronTokenValue(rangePart, min, max, aliases, normalizeSevenToZero);
    if (stepPart !== undefined) {
      for (let v = single; v <= max; v += step) {
        values.add(v);
      }
    } else {
      values.add(single);
    }
  }

  if (values.size === 0) {
    throw new Error(`Cron field "${expr}" matches no values.`);
  }
  const sorted = Array.from(values).sort((a, b) => a - b);
  return { values, sorted, isWildcard };
}

export function parseCronExpression(raw: string): ParsedCron {
  const clean = raw.trim().replace(/\s+/g, " ");
  const shortcuts: Record<string, string> = {
    "@hourly": "0 * * * *",
    "@daily": "0 9 * * *",
    "@midnight": "0 0 * * *",
    "@weekly": "0 9 * * 1",
    "@weekdays": "0 9 * * 1-5",
    "@monthly": "0 9 1 * *",
    "@yearly": "0 9 1 1 *",
    "@annually": "0 9 1 1 *",
  };
  const expanded = shortcuts[clean.toLowerCase()] ?? clean;
  const fields = expanded.split(" ");
  if (fields.length !== 5) {
    throw new Error(
      "Cron expression must have 5 fields: minute hour day-of-month month day-of-week (for example: 0 9 * * 1-5)."
    );
  }
  return {
    minute: parseCronField(fields[0], 0, 59),
    hour: parseCronField(fields[1], 0, 23),
    dayOfMonth: parseCronField(fields[2], 1, 31),
    month: parseCronField(fields[3], 1, 12, MONTH_ALIASES, false),
    dayOfWeek: parseCronField(fields[4], 0, 6, DOW_ALIASES, true),
  };
}

function cronMatchesDateDay(parsed: ParsedCron, year: number, monthIndex: number, day: number): boolean {
  const d = new Date(year, monthIndex, day);
  if (d.getFullYear() !== year || d.getMonth() !== monthIndex || d.getDate() !== day) {
    return false;
  }
  const domMatch = parsed.dayOfMonth.values.has(day);
  const dowMatch = parsed.dayOfWeek.values.has(d.getDay());
  if (!parsed.dayOfMonth.isWildcard && !parsed.dayOfWeek.isWildcard) {
    return domMatch || dowMatch;
  }
  return domMatch && dowMatch;
}

export function computeNextCronDate(cronExpr: string, fromDate: Date): Date | null {
  const parsed = parseCronExpression(cronExpr);
  const cursor = new Date(fromDate.getTime());
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);

  const maxYear = fromDate.getFullYear() + 5;
  let guard = 0;

  while (cursor.getFullYear() <= maxYear && guard < 200_000) {
    guard++;
    const monthNum = cursor.getMonth() + 1;
    if (!parsed.month.values.has(monthNum)) {
      const nextMonth = parsed.month.sorted.find((m) => m > monthNum);
      if (nextMonth !== undefined) {
        cursor.setMonth(nextMonth - 1, 1);
      } else {
        cursor.setFullYear(cursor.getFullYear() + 1, parsed.month.sorted[0] - 1, 1);
      }
      cursor.setHours(0, 0, 0, 0);
      continue;
    }

    if (!cronMatchesDateDay(parsed, cursor.getFullYear(), cursor.getMonth(), cursor.getDate())) {
      cursor.setDate(cursor.getDate() + 1);
      cursor.setHours(0, 0, 0, 0);
      continue;
    }

    const hour = cursor.getHours();
    if (!parsed.hour.values.has(hour)) {
      const nextHour = parsed.hour.sorted.find((h) => h > hour);
      if (nextHour !== undefined) {
        cursor.setHours(nextHour, parsed.minute.sorted[0], 0, 0);
      } else {
        cursor.setDate(cursor.getDate() + 1);
        cursor.setHours(0, 0, 0, 0);
      }
      continue;
    }

    const minute = cursor.getMinutes();
    if (!parsed.minute.values.has(minute)) {
      const nextMinute = parsed.minute.sorted.find((m) => m > minute);
      if (nextMinute !== undefined) {
        cursor.setMinutes(nextMinute, 0, 0);
      } else {
        cursor.setHours(hour + 1, 0, 0, 0);
      }
      continue;
    }

    return new Date(cursor.getTime());
  }
  return null;
}

export function parseTimeOfDay(raw: string | null | undefined): { hour: number; minute: number; normalized: string } {
  const clean = String(raw ?? "09:00").trim();
  const m = clean.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) {
    throw new Error('Time of day must use 24-hour HH:MM format (for example: 09:00 or 18:30).');
  }
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59) {
    throw new Error("Time of day must be between 00:00 and 23:59.");
  }
  return {
    hour,
    minute,
    normalized: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
  };
}

export function normalizeDaysOfWeek(days: number[] | null | undefined): number[] {
  if (!Array.isArray(days)) return [1, 2, 3, 4, 5];
  const set = new Set<number>();
  for (const d of days) {
    const n = Number(d);
    if (Number.isInteger(n) && n >= 0 && n <= 6) {
      set.add(n);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

export function computeNextRunAt(spec: ScheduleSpec, fromDate = new Date()): string | null {
  switch (spec.scheduleType) {
    case "manual":
      return null;

    case "interval": {
      const mins = Math.round(Number(spec.intervalMinutes ?? 60));
      if (!Number.isFinite(mins) || mins < 1 || mins > 43200) {
        throw new Error("Interval must be between 1 minute and 30 days (43,200 minutes).");
      }
      return new Date(fromDate.getTime() + mins * 60_000).toISOString();
    }

    case "daily": {
      const { hour, minute } = parseTimeOfDay(spec.timeOfDay);
      const next = new Date(fromDate.getTime());
      next.setHours(hour, minute, 0, 0);
      if (next.getTime() <= fromDate.getTime()) {
        next.setDate(next.getDate() + 1);
      }
      return next.toISOString();
    }

    case "weekly": {
      const { hour, minute } = parseTimeOfDay(spec.timeOfDay);
      const days = normalizeDaysOfWeek(spec.daysOfWeek);
      if (days.length === 0) {
        throw new Error("Select at least one day of the week.");
      }
      const daySet = new Set(days);
      for (let offset = 0; offset <= 7; offset++) {
        const candidate = new Date(fromDate.getTime());
        candidate.setDate(candidate.getDate() + offset);
        candidate.setHours(hour, minute, 0, 0);
        if (daySet.has(candidate.getDay()) && candidate.getTime() > fromDate.getTime()) {
          return candidate.toISOString();
        }
      }
      return null;
    }

    case "cron": {
      const expr = String(spec.cronExpression ?? "").trim();
      if (!expr) {
        throw new Error("Cron expression is required.");
      }
      const next = computeNextCronDate(expr, fromDate);
      if (!next) {
        throw new Error("Cron expression has no upcoming run date within the next 5 years.");
      }
      return next.toISOString();
    }

    case "once": {
      const raw = String(spec.runAt ?? "").trim();
      if (!raw) {
        throw new Error("Choose a date and time for a one-shot task.");
      }
      const ms = Date.parse(raw);
      if (!Number.isFinite(ms)) {
        throw new Error("Invalid one-shot date/time.");
      }
      if (ms <= fromDate.getTime()) {
        return null;
      }
      return new Date(ms).toISOString();
    }

    default:
      return null;
  }
}

export function describeSchedule(spec: ScheduleSpec): string {
  switch (spec.scheduleType) {
    case "manual":
      return "Manual only";
    case "interval": {
      const mins = Math.max(1, Math.round(Number(spec.intervalMinutes ?? 60)));
      if (mins % 1440 === 0) {
        const d = mins / 1440;
        return d === 1 ? "Every day" : `Every ${d} days`;
      }
      if (mins % 60 === 0) {
        const h = mins / 60;
        return h === 1 ? "Every hour" : `Every ${h} hours`;
      }
      return mins === 1 ? "Every minute" : `Every ${mins} min`;
    }
    case "daily": {
      try {
        const { normalized } = parseTimeOfDay(spec.timeOfDay);
        return `Daily at ${normalized}`;
      } catch {
        return "Daily";
      }
    }
    case "weekly": {
      const days = normalizeDaysOfWeek(spec.daysOfWeek);
      let timeStr = "09:00";
      try {
        timeStr = parseTimeOfDay(spec.timeOfDay).normalized;
      } catch {
        // fallback
      }
      if (days.length === 7) return `Daily at ${timeStr}`;
      if (days.length === 5 && days.join(",") === "1,2,3,4,5") {
        return `Weekdays at ${timeStr}`;
      }
      if (days.length === 2 && days.join(",") === "0,6") {
        return `Weekends at ${timeStr}`;
      }
      const label = days.map((d) => DAY_LABELS[d]).join(", ");
      return `${label || "Weekly"} at ${timeStr}`;
    }
    case "cron": {
      const expr = String(spec.cronExpression ?? "").trim();
      return expr ? `Cron: ${expr}` : "Cron schedule";
    }
    case "once": {
      if (!spec.runAt) return "One-shot";
      const ms = Date.parse(spec.runAt);
      if (!Number.isFinite(ms)) return "One-shot";
      const d = new Date(ms);
      return `Once: ${d.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })}`;
    }
    default:
      return "Scheduled";
  }
}

export function previewSchedule(spec: ScheduleSpec, count = 3, fromDate = new Date()): AutomationSchedulePreview {
  try {
    if (spec.scheduleType === "manual") {
      return {
        valid: true,
        summary: "Manual only (run on demand)",
        nextRuns: [],
      };
    }
    if (spec.scheduleType === "once") {
      const next = computeNextRunAt(spec, fromDate);
      if (!next) {
        return {
          valid: false,
          summary: describeSchedule(spec),
          nextRuns: [],
          error: "Scheduled time must be in the future.",
        };
      }
      return {
        valid: true,
        summary: describeSchedule(spec),
        nextRuns: [next],
      };
    }
    const nextRuns: string[] = [];
    let cursor = new Date(fromDate.getTime());
    for (let i = 0; i < count; i++) {
      const nextIso = computeNextRunAt(spec, cursor);
      if (!nextIso) break;
      nextRuns.push(nextIso);
      cursor = new Date(Date.parse(nextIso));
    }
    return {
      valid: true,
      summary: describeSchedule(spec),
      nextRuns,
    };
  } catch (err) {
    return {
      valid: false,
      summary: describeSchedule(spec),
      nextRuns: [],
      error: err instanceof Error ? err.message : "Invalid schedule configuration.",
    };
  }
}
