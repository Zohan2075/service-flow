// ─── Domain Types ────────────────────────────────────────────────────────────
// Single-user data model: one JSON file holds everything.

import type { Task, TaskLabel, TaskList } from "./tasks";

export interface UserProfile {
  google_id: string;
  name: string;
  email: string;
  image: string | null;
  // Personalization (editable, synced via Drive)
  displayName?: string | null;
  bio?: string | null;
  customImage?: string | null;
}

export type WeekStart = "sunday" | "monday";

export type Language = "en" | "es";

export type NotificationSound = "off" | "soft" | "chime" | "alert";

export interface NotificationPreferences {
  enabled: boolean;
  leadTimeMinutes: number;  // 0 = notify at time of visit; clamp 0..20160 (14 days)
  frequencyMinutes: number;
  sound: NotificationSound;
  showPreview: boolean;
}

export interface AppSettings {
  theme: "light" | "dark" | "system";
  language: Language;
  // Custom appearance (layered on top of the theme preset)
  accentColor: string;              // hex, e.g. "#2094f3"
  customSurfaceLight: string | null;    // hex or null = light theme default
  customSurfaceDark: string | null;     // hex or null = dark theme default
  customBackgroundLight: string | null; // hex or null = light theme default
  customBackgroundDark: string | null;  // hex or null = dark theme default
  customSurface?: string | null;        // legacy import compatibility
  customBackground?: string | null;     // legacy import compatibility
  // Calendar layout
  weekStartsOn: WeekStart;
  // Entry creation defaults
  defaultEntryMode: "range" | "duration";
  defaultDurationHours: number;
  defaultDurationMinutes: number;
  planModeEnabled: boolean;
  // Reports
  showYearTotals: boolean;
  // Interested People notifications
  notifications: NotificationPreferences;
  // Interested People comment shortcut
  interestedCommentsTimestampShortcutEnabled: boolean;
  // Interested People comment timestamp format
  interestedCommentsTimestampFormat: "12h" | "24h";
  // Auto-sync to Supabase (opt-out)
  autoSync: boolean;
  // Monthly hour cap (self-imposed limit, opt-in)
  monthlyCapEnabled: boolean;
  monthlyCapHours: number;        // e.g. 55
  // Program / Presiding
  programEnabled: boolean;        // show Program nav + functionality
  // Navigation labels (customizable)
  interestedNavLabel?: string;    // custom label for "Interested People" nav item
  interestedSettingsLabel?: string; // custom label for "Interested People" settings section heading
  // Sync metadata (kept for manual backup)
  lastSyncedAt: string | null;      // ISO 8601
}

export interface ServiceType {
  id: string;
  name: string;
  description: string | null;
  entry_type: "time" | "units";
  color: string;          // hex, e.g. "#2094f3"
  icon: string;           // Material Symbols name, e.g. "build"
  sort_order: number;
  is_active: boolean;
  cap_exempt: boolean;  // hours under this type don't count toward the monthly cap
  created_at: string;     // ISO 8601
  updated_at: string;
}

export interface TimeEntry {
  id: string;
  title: string;
  notes: string | null;
  location: string | null;
  start_time: string;     // ISO 8601
  end_time: string | null; // ISO 8601
  duration_seconds: number | null;
  units_quantity: number | null;
  units_label: string | null;
  service_type_id: string;
  is_planned: boolean;
  created_at: string;
  updated_at: string;
}

/** Day-level drag result: move, copy (Alt/Ctrl) or swap (Shift). */
export type DayMoveMode = "move" | "copy" | "swap";

export interface DayMoveResult {
  mode: DayMoveMode;
  fromDate: string;
  toDate: string;
  moved: number;
  /** IDs created by a copy (deleted on undo). */
  createdIds: string[];
  /** Entries as they were before the operation (restored on undo). */
  snapshot: TimeEntry[];
}

export type GoalScope = "service" | "combined";

export interface GoalDefinition {
  id: string;
  name: string;
  scope: GoalScope;
  service_type_id: string | null;
  service_type_ids: string[];
  monthly_duration_seconds: number | null;
  monthly_units_quantity: number | null;
  yearly_duration_seconds: number | null;
  yearly_units_quantity: number | null;
  yearly_start_month: number;
  created_at: string;
  updated_at: string;
}

export type InterestedPersonStatus = string;

export interface InterestedPerson {
  id: string;
  name: string;
  last_name: string;
  gender: "male" | "female" | "other";
  age: number | null;
  address: string | null;
  comments: string | null;
  latitude: number | null;
  longitude: number | null;
  initial_conversation_date: string | null;  // local calendar date YYYY-MM-DD (tolerates legacy ISO timestamps)
  next_visit_date: string | null;  // ISO 8601 date
  next_visit_weekly_day: number | null;  // 0=Sun…6=Sat — when set, next visit repeats weekly on this day
  status: InterestedPersonStatus;
  completed: boolean;
  completedWeekKey?: string | null;  // ISO week key "YYYY-Www" of the week this person was last marked completed
  is_special?: boolean;  // Golden card treatment; only available for statuses with special_enabled
  created_at: string;
  updated_at: string;
}

export interface InterestedStatusConfig {
  id: InterestedPersonStatus;
  name: string;
  color: string;
  icon: string;
  sort_order: number;
  special_enabled?: boolean;  // Allows marking people of this status as special (golden cards)
}

export const DEFAULT_INTERESTED_STATUSES: InterestedStatusConfig[] = [
  { id: "bible_student", name: "Bible Student", color: "#2094f3", icon: "school", sort_order: 0, special_enabled: false },
  { id: "return_visit", name: "Return Visit", color: "#10b981", icon: "location_on", sort_order: 1, special_enabled: false },
  { id: "interested_person", name: "Interested Person", color: "#f97316", icon: "person", sort_order: 2, special_enabled: false },
];

export interface CalendarDay {
  date: string;           // "yyyy-MM-dd"
  entries: TimeEntry[];
  total_duration_seconds: number;
  total_duration_display: string;
  total_units: number;
  planned_duration_seconds: number;
  planned_duration_display: string;
  planned_units: number;
}

// ─── Time tools (Tiempo tab — persisted locally) ─────────────────────────────

export type TimerPrecision = "s" | "cs" | "ms";
export type TimerFontScale = "compact" | "normal" | "large";

export interface TimerPrefs {
  showSeconds: boolean;
  showDate: boolean;
  precision: TimerPrecision;
  fontScale: TimerFontScale;
  keepAwake: boolean;
  sound: boolean;
  haptics: boolean;
}

export interface TimeToolsState {
  stopwatch: {
    running: boolean;
    startedAtMs: number | null;
    accumulatedMs: number;
    laps: number[];
  };
  countdown: {
    running: boolean;
    endsAtMs: number | null;
    remainingMs: number;
    totalMs: number;
    finishedAtMs: number | null;
    warned60: boolean;
    warned10: boolean;
  };
  countryTz: string | null;      // IANA, e.g. "America/Santo_Domingo"
  countryLabel: string | null;   // e.g. "República Dominicana"
  widgetVisible: boolean;
  widgetSize: { w: number | null; h: number | null }; // px, each 40–4000; null = auto/natural
  widgetOffset: { x: number; y: number }; // px away from the default right/bottom anchor
  widgetMode: "auto" | "clock" | "stopwatch" | "countdown"; // what the floating pill shows
  timerPrefs: TimerPrefs;
}

// ─── Backup file schema ──────────────────────────────────────────────────────

export interface BackupFile {
  version: 1;
  exported_at: string;    // ISO 8601
  profile: UserProfile | null;
  settings: AppSettings;
  service_types: ServiceType[];
  time_entries: TimeEntry[];
  goals?: GoalDefinition[];
  interested_people?: InterestedPerson[];
  interested_statuses?: InterestedStatusConfig[];
program?: {
    config: unknown;
    prefs: unknown;
    sessions: unknown[];
  } | null;
  comments?: {
    config: unknown;
  } | null;
  task_lists?: TaskList[];
  task_labels?: TaskLabel[];
  tasks?: Task[];
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

export function isUnitsEntry(entry: TimeEntry): boolean {
  return entry.units_quantity != null && entry.units_quantity > 0;
}

export function isPlannedEntry(entry: TimeEntry): boolean {
  return entry.is_planned;
}

export function computeDurationSeconds(entry: TimeEntry): number {
  if (entry.duration_seconds != null) return entry.duration_seconds;
  if (entry.start_time && entry.end_time) {
    return Math.max(
      0,
      Math.round(
        (new Date(entry.end_time).getTime() - new Date(entry.start_time).getTime()) / 1000
      )
    );
  }
  return 0;
}

export function durationDisplay(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  return `${minutes}m`;
}

export function calendarDateKey(iso: string): string {
  const date = new Date(iso);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

const LOCAL_DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Normalizes a date-only value (YYYY-MM-DD) or a legacy ISO/Postgres timestamp
 * to a local calendar date key. Legacy timestamps store the intended calendar
 * day at UTC midnight, so the leading date part is preserved.
 */
export function toLocalDateKey(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (LOCAL_DATE_KEY_PATTERN.test(trimmed)) return trimmed;
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})(?:[T\s]|$)/);
  return match ? match[1] : null;
}

/** Parses a date key as a local calendar Date (no UTC day shift). */
export function parseLocalDateKey(value: string | null | undefined): Date | null {
  const dateKey = toLocalDateKey(value);
  if (!dateKey) return null;
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Converts a date key to a UTC-midnight ISO timestamp for TIMESTAMPTZ columns. */
export function toUtcDateTimestamp(value: string | null | undefined): string | null {
  const dateKey = toLocalDateKey(value);
  return dateKey ? `${dateKey}T00:00:00.000Z` : null;
}

export function buildCalendarDays(
  entries: TimeEntry[],
  year: number,
  month: number
): CalendarDay[] {
  const byDate: Record<string, TimeEntry[]> = {};
  const prefix = `${year}-${String(month).padStart(2, "0")}`;

  for (const e of entries) {
    const d = calendarDateKey(e.start_time);
    if (!d.startsWith(prefix)) continue;
    (byDate[d] ??= []).push(e);
  }

  return Object.entries(byDate)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, dayEntries]) => {
      const sorted = dayEntries.sort((a, b) => a.start_time.localeCompare(b.start_time));
      const totalSec = sorted
        .filter((e) => !isUnitsEntry(e) && !isPlannedEntry(e))
        .reduce((sum, e) => sum + computeDurationSeconds(e), 0);
      const plannedSec = sorted
        .filter((e) => !isUnitsEntry(e) && isPlannedEntry(e))
        .reduce((sum, e) => sum + computeDurationSeconds(e), 0);
      const totalUnits = sorted
        .filter((e) => isUnitsEntry(e) && !isPlannedEntry(e))
        .reduce((sum, e) => sum + (e.units_quantity ?? 0), 0);
      const plannedUnits = sorted
        .filter((e) => isUnitsEntry(e) && isPlannedEntry(e))
        .reduce((sum, e) => sum + (e.units_quantity ?? 0), 0);
      return {
        date,
        entries: sorted,
        total_duration_seconds: totalSec,
        total_duration_display: durationDisplay(totalSec),
        total_units: totalUnits,
        planned_duration_seconds: plannedSec,
        planned_duration_display: durationDisplay(plannedSec),
        planned_units: plannedUnits,
      };
    });
}
