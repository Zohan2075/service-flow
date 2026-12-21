import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { addDays, addMonths, differenceInCalendarDays, startOfMonth } from "date-fns";
import type {
  ServiceType,
  TimeEntry,
  UserProfile,
  AppSettings,
  BackupFile,
  GoalDefinition,
  GoalScope,
  InterestedPerson,
  InterestedStatusConfig,
  NotificationPreferences,
  TimeToolsState,
  TimerPrefs,
  DayMoveMode,
  DayMoveResult,
} from "@/types/data";
import { calendarDateKey, DEFAULT_INTERESTED_STATUSES } from "@/types/data";
import { isoWeekKey, isInterestedPersonCompleted } from "@/lib/isoWeek";
import type {
  PresidingConfig,
  PresidingPrefs,
  PresidingSection,
  ProgramWeek,
  SectionGroup,
  MeetingSession,
  TimerLogEntry,
  ProgramTombstone,
} from "@/types/presiding";
import type { Task, TaskLabel, TaskList, TaskRecurrence } from "@/types/tasks";
import {
  buildS38Sections,
  getDefaultPresidingConfig,
  getDefaultPresidingPrefs,
  getDefaultTimerRoles,
  getTimerRoles,
  getProgramWeekId,
  getProgramWeekIdOffset,
  PROGRAM_WEEKS_AHEAD,
  getJwWolWeekCatalogEntry,
} from "@/types/presiding";
import type {
  CommentsConfig,
  CommentBox,
} from "@/types/comments";
import {
  getDefaultCommentsConfig,
  newCommentId,
} from "@/types/comments";

// ─── Workbook program auto-apply helpers ─────────────────────────────────────

type WorkbookProgramGroup = Exclude<SectionGroup, null>;

interface WorkbookProgramPart {
  group: SectionGroup;
  title: string;
  minutes: number;
}

const WK_GROUP_PARENT_IDS: Record<WorkbookProgramGroup, string> = {
  treasures: "treasures",
  fieldMinistry: "field",
  living: "living",
};

const WK_GROUP_SLUGS: Record<WorkbookProgramGroup, string> = {
  treasures: "t",
  fieldMinistry: "f",
  living: "l",
};

const WK_GROUP_HEADERS: Record<WorkbookProgramGroup, { titleEn: string; titleEs: string }> = {
  treasures: { titleEn: "Treasures From God's Word", titleEs: "Tesoros de la Biblia" },
  fieldMinistry: { titleEn: "Apply Yourself to the Field Ministry", titleEs: "Seamos mejores maestros" },
  living: { titleEn: "Living as Christians", titleEs: "Nuestra vida cristiana" },
};

const flatSectionIds = (sections: PresidingSection[]): string[] =>
  sections.flatMap((section) => [section.id, ...flatSectionIds(section.subsections)]);

const isPristineSections = (sections: PresidingSection[]): boolean => {
  const ids = flatSectionIds(sections);
  const templateIds = flatSectionIds(buildS38Sections());
  return ids.length === templateIds.length && ids.every((id, index) => id === templateIds[index]);
};

const hasAnyAssignee = (sections: PresidingSection[]): boolean =>
  sections.some((section) => section.assigneeName !== "" || hasAnyAssignee(section.subsections));

const weekHasLogs = (weekId: string, sessions: MeetingSession[]): boolean =>
  sessions.some((session) => session.weekId === weekId && session.log.length > 0);

/** Replaces-eligibility knowable pre-fetch: no customization + (docid marker OR pristine template). */
const replacesEligible = (week: ProgramWeek, sessions: MeetingSession[]): boolean =>
  !hasAnyAssignee(week.sections) &&
  !weekHasLogs(week.weekId, sessions) &&
  ((typeof week.sourceWolDocid === "string" && week.sourceWolDocid !== "") || isPristineSections(week.sections));

/** Canonical projection used for change detection (excludes updatedAt / scheduled minutes). */
const projectSections = (sections: PresidingSection[]): unknown =>
  sections.map((section) => ({
    id: section.id,
    titleEn: section.titleEn,
    titleEs: section.titleEs,
    duration: section.duration,
    group: section.group,
    assigneeName: section.assigneeName,
    timerRoles: section.timerRoles ?? null,
    subsections: projectSections(section.subsections),
  }));

const weeksEqual = (a: ProgramWeek, b: ProgramWeek): boolean =>
  a.bibleReading === b.bibleReading &&
  a.bibleReadingEs === b.bibleReadingEs &&
  a.sourceWolDocid === b.sourceWolDocid &&
  JSON.stringify(projectSections(a.sections)) === JSON.stringify(projectSections(b.sections));

const parseWorkbookParts = (value: unknown): WorkbookProgramPart[] => {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    const part = item as Record<string, unknown>;
    const title = typeof part.title === "string" ? part.title.trim().replace(/\s+/g, " ") : "";
    const minutes = typeof part.minutes === "number" && Number.isFinite(part.minutes) ? part.minutes : 0;
    const rawGroup = part.group;
    const group: SectionGroup =
      rawGroup === "treasures" || rawGroup === "fieldMinistry" || rawGroup === "living" ? rawGroup : null;
    return { group, title, minutes };
  });
};

const buildWorkbookSections = (
  weekId: string,
  programEn: WorkbookProgramPart[],
  programEs: WorkbookProgramPart[],
): PresidingSection[] => {
  const zipEs = programEs.length === programEn.length;
  const titleEsOf = (index: number) => (zipEs && programEs[index] ? programEs[index].title : "");
  const mkStandalone = (id: string, titleEn: string, titleEs: string, duration: number): PresidingSection => ({
    id,
    titleEn,
    titleEs,
    duration,
    assigneeName: "",
    subsections: [],
    group: null,
    timerRoles: getDefaultTimerRoles({ id, titleEn, titleEs, group: null }),
  });

  const sections: PresidingSection[] = [];

  // Leading standalone opening part
  let index = 0;
  if (programEn.length > 0 && programEn[0].group === null) {
    const part = programEn[0];
    sections.push(mkStandalone(`${weekId}-open`, part.title, titleEsOf(index), part.minutes));
    index = 1;
  }

  // Contiguous grouped runs + trailing standalone parts
  while (index < programEn.length) {
    const part = programEn[index];
    const group: SectionGroup = part.group;
    if (group === null) {
      sections.push(mkStandalone(`${weekId}-concl`, part.title, titleEsOf(index), part.minutes));
      index++;
      continue;
    }

    const slug = WK_GROUP_SLUGS[group];
    const subsections: PresidingSection[] = [];
    let runIndex = 0;
    let total = 0;
    while (index < programEn.length && programEn[index].group === group) {
      runIndex++;
      const runPart = programEn[index];
      const subId = `${weekId}-${slug}${runIndex}`;
      const subTitleEs = titleEsOf(index);
      subsections.push({
        id: subId,
        titleEn: runPart.title,
        titleEs: subTitleEs,
        duration: runPart.minutes,
        assigneeName: "",
        subsections: [],
        group,
        timerRoles: getDefaultTimerRoles({ id: subId, titleEn: runPart.title, titleEs: subTitleEs, group }),
      });
      total += runPart.minutes;
      index++;
    }

    const parentId = `${weekId}-${WK_GROUP_PARENT_IDS[group]}`;
    const header = WK_GROUP_HEADERS[group];
    sections.push({
      id: parentId,
      titleEn: header.titleEn,
      titleEs: header.titleEs,
      duration: total,
      assigneeName: "",
      subsections,
      group,
      timerRoles: getDefaultTimerRoles({ id: parentId, titleEn: header.titleEn, titleEs: header.titleEs, group }),
    });
  }

  return sections;
};

// â”€â”€â”€ IndexedDB storage adapter for Zustand â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function createIDBStorage() {
  const DB_NAME = "serviceflow";
  const STORE_NAME = "kv";
  const DB_VERSION = 1;

  function openDB(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE_NAME)) {
          req.result.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  return createJSONStorage<AppState>(() => ({
    getItem: async (key: string): Promise<string | null> => {
      const db = await openDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => reject(req.error);
      });
    },
    setItem: async (key: string, value: string): Promise<void> => {
      const db = await openDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },
    removeItem: async (key: string): Promise<void> => {
      const db = await openDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },
  }));
}

// â”€â”€â”€ State shape â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

interface AppState {
  // data
  profile: UserProfile | null;
  settings: AppSettings;
  serviceTypes: ServiceType[];
  timeEntries: TimeEntry[];
  goals: GoalDefinition[];
  interestedPeople: InterestedPerson[];
  interestedStatuses: InterestedStatusConfig[];
  syncMetadata: SyncMetadata;
  uiState: UiState;

// presiding
  presidingConfig: PresidingConfig;
  presidingPrefs: PresidingPrefs;
  presidingSession: MeetingSession | null;
  presidingSessions: MeetingSession[];
  presidingTombstones: ProgramTombstone[];

  // comments
  commentsConfig: CommentsConfig;

  // time tools (Tiempo tab)
  timeTools: TimeToolsState;

  // tasks (Tareas)
  taskLists: TaskList[];
  taskLabels: TaskLabel[];
  tasks: Task[];

  // auth actions
  setProfile: (p: UserProfile | null) => void;
  signOut: () => void;

  // settings / profile actions
  updateSettings: (patch: Partial<AppSettings>) => void;
  updateProfile: (patch: Partial<UserProfile>) => void;

  // service type actions
  addServiceType: (st: Omit<ServiceType, "id" | "created_at" | "updated_at" | "sort_order" | "is_active">) => void;
  ensureDefaultServiceType: () => string;
  updateServiceType: (id: string, patch: Partial<ServiceType>) => void;
  moveServiceType: (id: string, direction: "up" | "down") => void;
  reorderServiceTypes: (orderedIds: string[]) => void;
  deleteServiceType: (id: string) => void;

  // time entry actions
  addTimeEntry: (entry: Omit<TimeEntry, "id" | "created_at" | "updated_at">) => void;
  updateTimeEntry: (id: string, patch: Partial<TimeEntry>) => void;
  deleteTimeEntry: (id: string) => void;
  /** Moves/copies/swaps every (or the given) entry of one local day to another. */
  moveDay: (
    fromDate: string,
    toDate: string,
    mode: DayMoveMode,
    sourceIds?: string[],
    targetIds?: string[],
  ) => DayMoveResult | null;
  undoDayMove: (result: DayMoveResult) => void;

  // goal actions
  addGoal: (goal: Omit<GoalDefinition, "id" | "created_at" | "updated_at">) => void;
  updateGoal: (id: string, patch: Partial<GoalDefinition>) => void;
  deleteGoal: (id: string) => void;

  // interested person actions
  addInterestedPerson: (person: Omit<InterestedPerson, "id" | "created_at" | "updated_at">) => void;
  updateInterestedPerson: (id: string, patch: Partial<InterestedPerson>) => void;
  toggleInterestedPersonCompleted: (id: string) => void;
  deleteInterestedPerson: (id: string) => void;

  // interested status config actions
  addInterestedStatus: (name: string, color: string, icon: string, specialEnabled?: boolean) => string;
  deleteInterestedStatus: (id: string) => { reassignedTo: string; affectedCount: number } | null;
  updateInterestedStatus: (id: string, patch: Partial<InterestedStatusConfig>) => void;
  reorderInterestedStatuses: (orderedIds: string[]) => void;

  // task actions
  ensureTaskDefaults: () => string;
  addTaskList: (input: { name: string; color: string; icon: string }) => string;
  updateTaskList: (id: string, patch: Partial<TaskList>) => void;
  deleteTaskList: (id: string) => void;
  reorderTaskLists: (orderedIds: string[]) => void;
  addTaskLabel: (input: { name: string; color: string }) => string;
  updateTaskLabel: (id: string, patch: Partial<TaskLabel>) => void;
  deleteTaskLabel: (id: string) => void;
  addTask: (input: {
    list_id?: string | null;
    parent_id?: string | null;
    title: string;
    notes?: string | null;
    due_date?: string | null;
    due_time?: string | null;
    starred?: boolean;
    recurrence?: TaskRecurrence;
    label_ids?: string[];
  }) => string;
  updateTask: (
    id: string,
    patch: Partial<Omit<Task, "id" | "created_at" | "list_id" | "parent_id">>,
  ) => void;
  toggleTaskCompleted: (id: string) => void;
  deleteTask: (id: string) => Task[];
  restoreTasks: (tasks: Task[]) => void;
  reorderTasks: (orderedIds: string[]) => void;
  moveTaskToList: (id: string, listId: string) => void;
  addSubtask: (parentId: string, title: string) => string;

  // transient navigation state
  setViewedMonth: (date: Date) => void;
  goToPreviousViewedMonth: () => void;
  goToNextViewedMonth: () => void;
  goToToday: () => void;

  // bulk data actions (import / restore)
  importData: (file: BackupFile, options?: ImportDataOptions) => void;
  completeSync: (syncedAt: string) => void;
  resetData: () => void;

  // presiding actions
  setPresidingConfig: (cfg: PresidingConfig) => void;
  setPresidingPrefs: (patch: Partial<PresidingPrefs>) => void;
  startPresidingSession: () => void;
  addPresidingLogEntry: (entry: TimerLogEntry) => void;
  updatePresidingLogEntry: (logId: string, patch: Partial<TimerLogEntry>) => void;
  deletePresidingLogEntry: (logId: string) => void;
resetPresidingConfig: () => void;
  ensureActiveProgramWeek: (date?: Date) => void;
  refreshProgramFromWorkbook: (options?: { force?: boolean }) => Promise<void>;

  // comments actions
  setCommentsConfig: (cfg: CommentsConfig) => void;
  updateCommentBox: (weekId: string, boxId: string, patch: Partial<CommentsConfig["boxesByWeek"][string][number]>) => void;
  resetCommentsConfig: () => void;

  // time tools actions
  stopwatchStart: () => void;
  stopwatchPause: () => void;
  stopwatchReset: () => void;
  stopwatchLap: () => void;
  setTimerPrefs: (patch: Partial<TimerPrefs>) => void;
  countdownStart: (totalMs: number) => void;
  countdownPause: () => void;
  countdownResume: () => void;
  countdownReset: () => void;
  finishCountdown: () => void;
  countdownExtend: (extraMs: number) => void;
  markCountdownWarning: (which: 60 | 10) => void;
  setCountryClock: (tz: string | null, label: string | null) => void;
  setWidgetVisible: (visible: boolean) => void;
  setWidgetSize: (w: number | null, h: number | null) => void;
  setWidgetOffset: (x: number, y: number) => void;
  setWidgetMode: (mode: TimeToolsState["widgetMode"]) => void;
}

interface SyncMetadata {
  hasPendingChanges: boolean;
}

interface UiState {
  viewedMonth: Date;
}

interface ImportDataOptions {
  source?: "local" | "remote";
}

interface RemoteProgramPayload {
  config?: unknown;
  prefs?: Partial<PresidingPrefs>;
  sessions?: unknown[];
  tombstones?: unknown[];
}

interface RemoteCommentsPayload {
  config?: unknown;
}

function migrateProgramTombstones(raw: unknown): ProgramTombstone[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((value) => {
    const item = value as Partial<ProgramTombstone>;
    if (
      (item.entityType !== "week" && item.entityType !== "intervention" && item.entityType !== "session" && item.entityType !== "log") ||
      typeof item.entityKey !== "string" ||
      typeof item.deletedAt !== "string"
    ) return [];
    return [{
      entityType: item.entityType,
      entityKey: item.entityKey,
      deletedAt: item.deletedAt,
      updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : item.deletedAt,
    } satisfies ProgramTombstone];
  });
}

function uuid(): string {
  return crypto.randomUUID();
}

function now(): string {
  return new Date().toISOString();
}

function sortServiceTypesByOrder(serviceTypes: ServiceType[]): ServiceType[] {
  return [...serviceTypes].sort((a, b) => a.sort_order - b.sort_order);
}

function normalizeEntryType(entryType: unknown): ServiceType["entry_type"] {
  return entryType === "units" ? "units" : "time";
}

function normalizeServiceTypes(serviceTypes: ServiceType[]): ServiceType[] {
  return [...serviceTypes]
    .map((serviceType, index) => ({
      ...serviceType,
      entry_type: normalizeEntryType(serviceType.entry_type),
      sort_order: index,
    }));
}

function createDefaultServiceType(
  language: AppSettings["language"],
  color: AppSettings["accentColor"],
  sortOrder: number
): ServiceType {
  const timestamp = now();

  return {
    id: uuid(),
    name: language === "es" ? "Por defecto" : "Default",
    description: null,
    entry_type: "time",
    color,
    icon: "category",
    sort_order: sortOrder,
    is_active: true,
    cap_exempt: false,
    created_at: timestamp,
    updated_at: timestamp,
  };
}

function ensureServiceTypesNotEmpty(
  serviceTypes: ServiceType[],
  settings: Pick<AppSettings, "language" | "accentColor">
): ServiceType[] {
  if (serviceTypes.length > 0) {
    return normalizeServiceTypes(serviceTypes);
  }

  return normalizeServiceTypes([
    createDefaultServiceType(settings.language, settings.accentColor, 0),
  ]);
}

const SYNC_ONLY_SETTING_KEYS = new Set<keyof AppSettings>(["lastSyncedAt", "autoSync"]);

function getSyncComparableSettings(settings: AppSettings) {
  return Object.fromEntries(
    Object.entries(settings).filter(([key]) => !SYNC_ONLY_SETTING_KEYS.has(key as keyof AppSettings))
  );
}

function hasSyncRelevantSettingsChange(patch: Partial<AppSettings>) {
  return Object.keys(patch).some((key) => !SYNC_ONLY_SETTING_KEYS.has(key as keyof AppSettings));
}

function createPendingSyncMetadata(): SyncMetadata {
  return { hasPendingChanges: true };
}

function withPendingSync<T extends object>(state: T): T & { syncMetadata: SyncMetadata } {
  return {
    ...state,
    syncMetadata: createPendingSyncMetadata(),
  };
}

// ─── Tasks (Tareas) helpers ──────────────────────────────────────────────────

const TASK_DEFAULT_COLOR = "#2094f3";
const TASK_LABEL_DEFAULT_COLOR = "#64748b";
const TASK_ICON_DEFAULT = "checklist";

function createDefaultTaskList(
  settings: Pick<AppSettings, "accentColor">
): TaskList {
  const timestamp = now();
  return {
    id: uuid(),
    name: "",
    color: settings.accentColor || TASK_DEFAULT_COLOR,
    icon: TASK_ICON_DEFAULT,
    sort_order: 0,
    is_default: true,
    created_at: timestamp,
    updated_at: timestamp,
  };
}

/** Guarantees at least one list and exactly one default list. */
function ensureTaskLists(
  lists: TaskList[],
  settings: Pick<AppSettings, "accentColor">
): TaskList[] {
  if (lists.length === 0) {
    return [createDefaultTaskList(settings)];
  }
  return normalizeTaskLists(lists);
}

function normalizeTaskLists(raw: unknown): TaskList[] {
  if (!Array.isArray(raw)) return [];
  const sorted = raw
    .flatMap((value, index) => {
      const item = value as Partial<TaskList> | null;
      if (!item || typeof item.id !== "string" || item.id === "") return [];
      return [
        {
          id: item.id,
          name: typeof item.name === "string" ? item.name : "",
          color: typeof item.color === "string" ? item.color : TASK_DEFAULT_COLOR,
          icon: typeof item.icon === "string" ? item.icon : TASK_ICON_DEFAULT,
          sort_order:
            typeof item.sort_order === "number" && Number.isFinite(item.sort_order)
              ? item.sort_order
              : index,
          is_default: item.is_default === true,
          created_at: typeof item.created_at === "string" ? item.created_at : now(),
          updated_at: typeof item.updated_at === "string" ? item.updated_at : now(),
        } satisfies TaskList,
      ];
    })
    .sort(
      (a, b) =>
        a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at)
    );
  if (sorted.length === 0) return sorted;
  // Keep exactly one default list. When several were marked default (e.g. a
  // stale device created a second one), preserve the oldest as the default.
  const defaultLists = sorted.filter((list) => list.is_default);
  const chosenDefault =
    defaultLists.length > 0
      ? defaultLists.reduce((oldest, current) =>
          current.created_at.localeCompare(oldest.created_at) < 0
            ? current
            : oldest
        )
      : sorted[0];
  return sorted.map((list) => ({
    ...list,
    is_default: list.id === chosenDefault.id,
  }));
}

function normalizeTaskLabels(raw: unknown): TaskLabel[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((value) => {
    const item = value as Partial<TaskLabel> | null;
    if (!item || typeof item.id !== "string" || item.id === "") return [];
    return [
      {
        id: item.id,
        name: typeof item.name === "string" ? item.name : "",
        color:
          typeof item.color === "string" ? item.color : TASK_LABEL_DEFAULT_COLOR,
        created_at: typeof item.created_at === "string" ? item.created_at : now(),
        updated_at: typeof item.updated_at === "string" ? item.updated_at : now(),
      } satisfies TaskLabel,
    ];
  });
}

function normalizeTask(raw: unknown): Task | null {
  const item = raw as Partial<Task> | null;
  if (!item || typeof item.id !== "string" || item.id === "") return null;
  if (typeof item.list_id !== "string" || item.list_id === "") return null;
  const recurrence: TaskRecurrence =
    item.recurrence === "daily" ||
    item.recurrence === "weekly" ||
    item.recurrence === "monthly"
      ? item.recurrence
      : "none";
  return {
    id: item.id,
    list_id: item.list_id,
    parent_id:
      typeof item.parent_id === "string" && item.parent_id !== ""
        ? item.parent_id
        : null,
    title: typeof item.title === "string" ? item.title : "",
    notes: typeof item.notes === "string" ? item.notes : null,
    due_date:
      typeof item.due_date === "string" && LOCAL_DATE_KEY_PATTERN.test(item.due_date)
        ? item.due_date
        : null,
    due_time:
      typeof item.due_time === "string" && /^\d{2}:\d{2}/.test(item.due_time)
        ? item.due_time.slice(0, 5)
        : null,
    completed: item.completed === true,
    completed_at:
      typeof item.completed_at === "string" ? item.completed_at : null,
    starred: item.starred === true,
    recurrence,
    recurrence_spawned: item.recurrence_spawned === true,
    label_ids: Array.isArray(item.label_ids)
      ? item.label_ids.filter((id): id is string => typeof id === "string")
      : [],
    sort_order:
      typeof item.sort_order === "number" && Number.isFinite(item.sort_order)
        ? item.sort_order
        : 0,
    created_at: typeof item.created_at === "string" ? item.created_at : now(),
    updated_at: typeof item.updated_at === "string" ? item.updated_at : now(),
  };
}

function normalizeTasks(raw: unknown): Task[] {
  if (!Array.isArray(raw)) return [];
  const normalized = raw
    .map(normalizeTask)
    .filter((task): task is Task => task !== null);
  const ids = new Set(normalized.map((task) => task.id));
  return normalized.map((task) =>
    task.parent_id && !ids.has(task.parent_id)
      ? { ...task, parent_id: null }
      : task
  );
}

/** Next due date for a recurring task, preserving the local calendar day. */
function nextRecurrenceDate(
  dateKey: string,
  recurrence: TaskRecurrence,
  floorDateKey?: string
): string | null {
  if (recurrence === "none") return null;
  const base = parseLocalDateKey(dateKey);
  if (!base) return null;
  if (recurrence === "monthly") {
    let months = 1;
    let candidate = addMonths(base, months);
    while (
      floorDateKey &&
      formatLocalDateKey(candidate) <= floorDateKey &&
      months < 2400
    ) {
      months += 1;
      candidate = addMonths(base, months);
    }
    return formatLocalDateKey(candidate);
  }
  const stepDays = recurrence === "daily" ? 1 : 7;
  let steps = 1;
  let candidate = addDays(base, stepDays);
  while (
    floorDateKey &&
    formatLocalDateKey(candidate) <= floorDateKey &&
    steps < 50000
  ) {
    steps += 1;
    candidate = addDays(base, stepDays * steps);
  }
  return formatLocalDateKey(candidate);
}

/**
 * Builds the open copy for the next occurrence of a recurring task. Returns
 * null when the task does not repeat or already spawned its next occurrence.
 * Tasks without a due date use the completion day as the base, and overdue
 * recurring tasks advance to the next future occurrence.
 */
function buildNextTaskOccurrence(task: Task, timestamp: string): Task | null {
  if (task.recurrence === "none" || task.recurrence_spawned) {
    return null;
  }
  const completedDateKey = formatLocalDateKey(new Date(timestamp));
  const baseDateKey = task.due_date ?? completedDateKey;
  const dueDate = nextRecurrenceDate(
    baseDateKey,
    task.recurrence,
    completedDateKey
  );
  if (!dueDate) return null;
  return {
    ...task,
    id: uuid(),
    completed: false,
    completed_at: null,
    recurrence_spawned: false,
    due_date: dueDate,
    created_at: timestamp,
    updated_at: timestamp,
  };
}

const LOCAL_DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Parses `YYYY-MM-DD` as a local calendar date (never UTC, so no day shift). */
function parseLocalDateKey(dateKey: string): Date | null {
  if (!LOCAL_DATE_KEY_PATTERN.test(dateKey)) return null;
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Formats a Date as a local calendar key (never UTC, so no day shift). */
function formatLocalDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/**
 * Shifts an entry by whole local calendar days, preserving its wall-clock
 * times (so it lands on the target day in every time zone). Only the dates
 * change: ID, type, title, duration, notes, location and units are kept.
 */
function shiftEntryDate(entry: TimeEntry, deltaDays: number): TimeEntry {
  if (deltaDays === 0) return entry;
  const shift = (iso: string | null): string | null => {
    if (!iso) return null;
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return addDays(date, deltaDays).toISOString();
  };
  return {
    ...entry,
    start_time: shift(entry.start_time) ?? entry.start_time,
    end_time: shift(entry.end_time),
    updated_at: now(),
  };
}

const INITIAL_SETTINGS: AppSettings = {
  theme: "system",
  language: "en",
  accentColor: "#2094f3",
  customSurfaceLight: null,
  customSurfaceDark: null,
  customBackgroundLight: null,
  customBackgroundDark: null,
  weekStartsOn: "sunday",
  defaultEntryMode: "duration",
  defaultDurationHours: 1,
  defaultDurationMinutes: 0,
  planModeEnabled: false,
  showYearTotals: true,
  notifications: {
    enabled: false,
    leadTimeMinutes: 24 * 60, // 1 day
    frequencyMinutes: 30,
    sound: "off",
    showPreview: false,
  },
  interestedCommentsTimestampShortcutEnabled: true,
  interestedCommentsTimestampFormat: "12h",
  autoSync: true,
  monthlyCapEnabled: false,
  monthlyCapHours: 55,
  programEnabled: false,
  lastSyncedAt: null,
};

const INITIAL_SYNC_METADATA: SyncMetadata = {
  hasPendingChanges: false,
};

const INITIAL_UI_STATE: UiState = {
  viewedMonth: startOfMonth(new Date()),
};

function normalizeSettings(settings?: Partial<AppSettings>): AppSettings {
  const input = { ...(settings ?? {}) } as Record<string, unknown>;

  const merged = { ...INITIAL_SETTINGS, ...input };
  const legacySurface = (input.customSurface as string | null) ?? null;
  const legacyBackground = (input.customBackground as string | null) ?? null;
  const rest = { ...merged };
  delete rest.customSurface;
  delete rest.customBackground;

  const rawNotifications = input.notifications as (Partial<NotificationPreferences> & { advanceDays?: number }) | undefined;
  const notificationSounds = new Set(["off", "soft", "chime", "alert"]);
  // Migrate legacy advanceDays (days) â†’ leadTimeMinutes; clamp new value 0..20160.
  const rawLeadTime = typeof rawNotifications?.leadTimeMinutes === "number" && Number.isFinite(rawNotifications.leadTimeMinutes)
    ? Math.min(20160, Math.max(0, Math.floor(rawNotifications.leadTimeMinutes)))
    : typeof rawNotifications?.advanceDays === "number" && Number.isFinite(rawNotifications.advanceDays)
      ? Math.min(7 * 24 * 60, Math.max(0, Math.floor(rawNotifications.advanceDays * 24 * 60)))
      : INITIAL_SETTINGS.notifications.leadTimeMinutes;
  const notifications = {
    ...INITIAL_SETTINGS.notifications,
    ...(rawNotifications ?? {}),
    enabled: rawNotifications?.enabled === true,
    leadTimeMinutes: rawLeadTime,
    frequencyMinutes: typeof rawNotifications?.frequencyMinutes === "number" && Number.isFinite(rawNotifications.frequencyMinutes)
      ? Math.min(1440, Math.max(5, Math.floor(rawNotifications.frequencyMinutes)))
      : INITIAL_SETTINGS.notifications.frequencyMinutes,
    sound: typeof rawNotifications?.sound === "string" && notificationSounds.has(rawNotifications.sound)
      ? rawNotifications.sound as NotificationPreferences["sound"]
      : INITIAL_SETTINGS.notifications.sound,
    showPreview: rawNotifications?.showPreview === true,
  } satisfies NotificationPreferences;

  return {
    ...rest,
    notifications,
    interestedCommentsTimestampShortcutEnabled:
      input.interestedCommentsTimestampShortcutEnabled !== false,
    customSurfaceLight: (settings?.customSurfaceLight as string | null) ?? legacySurface ?? rest.customSurfaceLight,
    customSurfaceDark: (settings?.customSurfaceDark as string | null) ?? legacySurface ?? rest.customSurfaceDark,
    customBackgroundLight: (settings?.customBackgroundLight as string | null) ?? legacyBackground ?? rest.customBackgroundLight,
    customBackgroundDark: (settings?.customBackgroundDark as string | null) ?? legacyBackground ?? rest.customBackgroundDark,
  };
}

function normalizePresidingPrefs(prefs?: Partial<PresidingPrefs>): PresidingPrefs {
  const defaults = getDefaultPresidingPrefs();
  const rawCount = prefs?.chairmanExpectedCount;
  const chairmanExpectedCount = typeof rawCount === "number" && Number.isFinite(rawCount)
    ? Math.min(99, Math.max(1, Math.floor(rawCount)))
    : defaults.chairmanExpectedCount;
  const rawSeconds = prefs?.chairmanExpectedSeconds;
  const chairmanExpectedSeconds = typeof rawSeconds === "number" && Number.isFinite(rawSeconds)
    ? Math.min(59, Math.max(0, Math.floor(rawSeconds)))
    : defaults.chairmanExpectedSeconds;

  return {
    ...defaults,
    ...(prefs ?? {}),
    chairmanExpectedCount,
    chairmanExpectedSeconds,
  };
}

function migratePresidingConfig(raw: unknown, rollToCurrentWeek = true): PresidingConfig {
  const cfg = raw as Record<string, unknown> | null;
  const normalizeSections = (sections: unknown[], inheritedGroup: SectionGroup = null, initialOffset = 0): PresidingSection[] => {
    let cursor = initialOffset;
    return sections.map((value, index) => {
      const section = value as Partial<PresidingSection>;
      const group = section.group ?? inheritedGroup;
      const explicitOffset = typeof section.scheduledStartMinute === "number"
        ? Math.max(0, Math.floor(section.scheduledStartMinute))
        : cursor;
      const scheduledEndMinute = typeof section.scheduledEndMinute === "number"
        ? Math.max(explicitOffset, Math.floor(section.scheduledEndMinute))
        : explicitOffset + Math.max(0, section.duration ?? 0);
      const subsections = Array.isArray(section.subsections)
        ? normalizeSections(section.subsections, group, explicitOffset)
        : [];
      const normalized = {
        ...section,
        group: section.group ?? null,
        scheduledStartMinute: explicitOffset,
        scheduledEndMinute,
        updatedAt: typeof section.updatedAt === "string" ? section.updatedAt : "1970-01-01T00:00:00.000Z",
        timerRoles: getTimerRoles({
          id: section.id ?? "",
          titleEn: section.titleEn ?? "",
          titleEs: section.titleEs ?? "",
          group,
          timerRoles: section.timerRoles,
        }, inheritedGroup),
        subsections,
      } as PresidingSection;
      const end = subsections.length > 0
        ? subsections.reduce((max, child) => Math.max(max, (child.scheduledStartMinute ?? explicitOffset) + child.duration), explicitOffset)
        : explicitOffset + Math.max(0, normalized.duration ?? 0);
      cursor = Math.max(cursor, end) + (index === 0 ? 5 : 0);
      return normalized;
    });
  };

  const normalizeWeek = (value: unknown): ProgramWeek => {
    const week = value as Partial<ProgramWeek>;
    return {
      ...week,
      weekId: typeof week.weekId === "string" && week.weekId ? week.weekId : "default",
      weekRangeEn: week.weekRangeEn ?? "",
      weekRangeEs: week.weekRangeEs ?? "",
      bibleReading: week.bibleReading ?? "",
      bibleReadingEs: typeof week.bibleReadingEs === "string" ? week.bibleReadingEs : "",
      sourceWolDocid: typeof week.sourceWolDocid === "string" ? week.sourceWolDocid : undefined,
      updatedAt: typeof week.updatedAt === "string" ? week.updatedAt : "1970-01-01T00:00:00.000Z",
      sections: Array.isArray(week.sections) ? normalizeSections(week.sections) : [],
    } as ProgramWeek;
  };

  // Migrate old format: { sections, weekRangeEn, ... } â†’ { weeks: [{ ... }], activeWeekId }
  if (cfg && Array.isArray(cfg.sections) && !Array.isArray(cfg.weeks)) {
    const defaultConfig = getDefaultPresidingConfig();
    return migratePresidingConfig({
      weeks: [{
        weekId: "default",
        weekRangeEn: (cfg.weekRangeEn as string) ?? defaultConfig.weeks[0].weekRangeEn,
        weekRangeEs: (cfg.weekRangeEs as string) ?? defaultConfig.weeks[0].weekRangeEs,
        bibleReading: (cfg.bibleReading as string) ?? defaultConfig.weeks[0].bibleReading,
         sections: normalizeSections(cfg.sections),
      }],
      activeWeekId: "default",
    });
  }

  if (!cfg || !Array.isArray(cfg.weeks)) return getDefaultPresidingConfig();
  const weeks = (cfg.weeks as unknown[]).map(normalizeWeek);
  if (!rollToCurrentWeek) {
    return { weeks, activeWeekId: typeof cfg.activeWeekId === "string" ? cfg.activeWeekId : weeks[0]?.weekId ?? null };
  }
  const currentWeekId = getProgramWeekId();
  const defaultWeek = weeks.find((week) => week.weekId === "default");
  const currentWeek = weeks.find((week) => week.weekId === currentWeekId);
  if (defaultWeek && !currentWeek) {
    defaultWeek.weekId = currentWeekId;
    const catalog = getJwWolWeekCatalogEntry(currentWeekId);
    if (catalog) Object.assign(defaultWeek, catalog);
  } else if (!currentWeek) {
    const template = getDefaultPresidingConfig().weeks[0];
    const catalog = getJwWolWeekCatalogEntry(currentWeekId);
    weeks.push({ ...template, ...(catalog ?? {}), weekId: currentWeekId, sections: normalizeSections(template.sections) });
  }
  const existingById = new Map(weeks.map((week) => [week.weekId, week]));
  const template = getDefaultPresidingConfig().weeks[0];
  for (let i = 1; i <= PROGRAM_WEEKS_AHEAD; i++) {
    const wid = getProgramWeekIdOffset(i);
    if (existingById.has(wid)) continue;
    const catalog = getJwWolWeekCatalogEntry(wid);
    weeks.push({ ...template, ...(catalog ?? {}), weekId: wid, sections: normalizeSections(template.sections) });
  }
  const priorActive = typeof cfg.activeWeekId === "string" ? cfg.activeWeekId : null;
  const isIsoWeek = (id: string | null): id is string => Boolean(id && /^\d{4}-W\d{2}$/.test(id));
  const keepActive = isIsoWeek(priorActive) && priorActive >= currentWeekId && weeks.some((week) => week.weekId === priorActive);
  return { weeks, activeWeekId: keepActive ? priorActive : currentWeekId };
}

function migratePresidingSession(raw: unknown): MeetingSession | null {
  if (!raw || typeof raw !== "object") return null;
  const session = raw as Partial<MeetingSession>;
  if (!Array.isArray(session.log)) return null;

  return {
    id: session.id ?? uuid(),
    weekId: session.weekId ?? getProgramWeekId(),
    date: session.date ?? new Date().toISOString().slice(0, 10),
    startedAt: session.startedAt ?? new Date().toISOString(),
    updatedAt: typeof session.updatedAt === "string" ? session.updatedAt : (session.startedAt ?? "1970-01-01T00:00:00.000Z"),
    log: session.log.map((entry) => {
      const log = entry as TimerLogEntry;
      return {
        ...log,
        id: log.id ?? uuid(),
        actualDurationSec: typeof log.actualDurationSec === "number"
          ? log.actualDurationSec
          : Math.max(0, (log.actualDurationMin ?? 0) * 60),
        updatedAt: typeof log.updatedAt === "string" ? log.updatedAt : (log.actualEndISO ?? "1970-01-01T00:00:00.000Z"),
      };
    }),
  };
}

function migratePresidingSessions(raw: unknown, current: MeetingSession | null): MeetingSession[] {
  const values = Array.isArray(raw) ? raw : [];
  const sessions = values
    .map((value) => migratePresidingSession(value))
    .filter((value): value is MeetingSession => Boolean(value));
  if (current && !sessions.some((session) => session.id === current.id)) sessions.push(current);
  return sessions;
}

function normalizeCommentBox(item: Partial<CommentsConfig["boxesByWeek"][string][number]>): CommentBox {
  return {
    id: item.id ?? newCommentId(),
    categoryId: item.categoryId ?? "",
    name: typeof item.name === "string" ? item.name : "",
    accumulatedSec: typeof item.accumulatedSec === "number" && Number.isFinite(item.accumulatedSec)
      ? Math.max(0, Math.round(item.accumulatedSec))
      : 0,
    runningSinceISO: typeof item.runningSinceISO === "string" ? item.runningSinceISO : undefined,
    updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : "1970-01-01T00:00:00.000Z",
  };
}

function migrateCommentsConfig(raw: unknown): CommentsConfig {
  const defaults = getDefaultCommentsConfig();
  if (!raw || typeof raw !== "object") return defaults;
  const cfg = raw as Partial<CommentsConfig> & { boxes?: unknown[] };
  const categories = Array.isArray(cfg.categories)
    ? cfg.categories.map((category, index) => {
        const item = category as Partial<CommentsConfig["categories"][number]>;
        return {
          id: item.id ?? newCommentId(),
          name: typeof item.name === "string" ? item.name : "",
          color: typeof item.color === "string" ? item.color : "#2B579A",
          icon: typeof item.icon === "string" ? item.icon : "category",
          sortOrder: typeof item.sortOrder === "number" ? item.sortOrder : index,
          parentCategoryId: typeof item.parentCategoryId === "string" && item.parentCategoryId
            ? item.parentCategoryId
            : undefined,
          updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : "1970-01-01T00:00:00.000Z",
        };
      })
    : [];
  const categoryIds = new Set(categories.map((category) => category.id));
  // Filter orphaned boxes (e.g. boxes left behind when a category/subsection
  // was deleted on another device) so they never render as ghosts.
  const keepKnownBoxes = (list: CommentBox[]) =>
    list.filter((box) => categoryIds.has(box.categoryId));
  // New shape: per-week boxes keyed by program weekId.
  if (cfg.boxesByWeek && typeof cfg.boxesByWeek === "object") {
    const boxesByWeek: Record<string, CommentBox[]> = {};
    for (const [weekId, list] of Object.entries(cfg.boxesByWeek)) {
      boxesByWeek[weekId] = Array.isArray(list)
        ? keepKnownBoxes(list.map((box) => normalizeCommentBox(box as Partial<CommentBox>)))
        : [];
    }
    return { categories, boxesByWeek };
  }
  // Legacy shape: { categories, boxes } â†’ current program week bucket.
  if (Array.isArray(cfg.boxes)) {
    return {
      categories,
      boxesByWeek: {
        [getProgramWeekId()]: keepKnownBoxes(cfg.boxes.map((box) => normalizeCommentBox(box as Partial<CommentBox>))),
      },
    };
  }
  return { categories, boxesByWeek: {} };
}

// ─── Time tools (Tiempo tab) ────────────────────────────────────────────────

const TIME_WIDGET_SIZE_MIN = 40;
const TIME_WIDGET_SIZE_MAX = 4000;

function getDefaultTimerPrefs(): TimerPrefs {
  return {
    showSeconds: true,
    showDate: true,
    precision: "s",
    fontScale: "normal",
    keepAwake: true,
    sound: true,
    haptics: false,
  };
}

function normalizeTimerPrefs(raw?: Partial<TimerPrefs> | null): TimerPrefs {
  const defaults = getDefaultTimerPrefs();
  return {
    showSeconds: raw?.showSeconds !== false,
    showDate: raw?.showDate !== false,
    precision: raw?.precision === "cs" || raw?.precision === "ms" ? raw.precision : defaults.precision,
    fontScale:
      raw?.fontScale === "compact" || raw?.fontScale === "large" ? raw.fontScale : defaults.fontScale,
    keepAwake: raw?.keepAwake !== false,
    sound: raw?.sound !== false,
    haptics: raw?.haptics === true,
  };
}

function getDefaultTimeTools(): TimeToolsState {
  return {
    stopwatch: { running: false, startedAtMs: null, accumulatedMs: 0, laps: [] },
    countdown: {
      running: false,
      endsAtMs: null,
      remainingMs: 0,
      totalMs: 0,
      finishedAtMs: null,
      warned60: false,
      warned10: false,
    },
    countryTz: null,
    countryLabel: null,
    widgetVisible: false,
    widgetSize: { w: null, h: null },
    widgetOffset: { x: 0, y: 0 },
    widgetMode: "auto",
    timerPrefs: getDefaultTimerPrefs(),
  };
}

/** Crop-style widget size component: finite px within 40–4000, or null (auto). */
function clampWidgetSizeComponent(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.min(TIME_WIDGET_SIZE_MAX, Math.max(TIME_WIDGET_SIZE_MIN, value));
}

const WIDGET_OFFSET_LIMIT = 10_000;

function clampWidgetOffsetComponent(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.min(WIDGET_OFFSET_LIMIT, Math.max(-WIDGET_OFFSET_LIMIT, value));
}

type PersistedTimeTools = Partial<Omit<TimeToolsState, "widgetSize">> & { widgetSize?: unknown };

function normalizeTimeTools(raw?: PersistedTimeTools | null): TimeToolsState {
  const defaults = getDefaultTimeTools();
  const stopwatch = raw?.stopwatch ?? defaults.stopwatch;
  const countdown = raw?.countdown ?? defaults.countdown;
  const positiveMs = (value: unknown): number =>
    typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : 0;
  // Legacy payloads stored scale factors (a single number or an equal {x,y}
  // pair). The resize mechanics changed to px dimensions, so legacy values
  // reset to auto (null) instead of being converted.
  const normalizeWidgetSize = (value: unknown): { w: number | null; h: number | null } => {
    if (typeof value !== "object" || value === null) return { w: null, h: null };
    const size = value as { w?: unknown; h?: unknown };
    if (!("w" in size) && !("h" in size)) return { w: null, h: null };
    return { w: clampWidgetSizeComponent(size.w), h: clampWidgetSizeComponent(size.h) };
  };
  return {
    stopwatch: {
      running: Boolean(stopwatch.running),
      startedAtMs: typeof stopwatch.startedAtMs === "number" ? stopwatch.startedAtMs : null,
      accumulatedMs: positiveMs(stopwatch.accumulatedMs),
      laps: Array.isArray(stopwatch.laps)
        ? stopwatch.laps.filter((lap): lap is number => typeof lap === "number" && Number.isFinite(lap)).map(positiveMs)
        : [],
    },
    countdown: {
      running: Boolean(countdown.running),
      endsAtMs: typeof countdown.endsAtMs === "number" ? countdown.endsAtMs : null,
      remainingMs: positiveMs(countdown.remainingMs),
      totalMs: positiveMs(countdown.totalMs),
      finishedAtMs: typeof countdown.finishedAtMs === "number" ? countdown.finishedAtMs : null,
      warned60: Boolean(countdown.warned60),
      warned10: Boolean(countdown.warned10),
    },
    countryTz: typeof raw?.countryTz === "string" ? raw.countryTz : null,
    countryLabel: typeof raw?.countryLabel === "string" ? raw.countryLabel : null,
    widgetVisible: Boolean(raw?.widgetVisible),
    widgetSize: normalizeWidgetSize(raw?.widgetSize),
    widgetOffset: {
      x: clampWidgetOffsetComponent(raw?.widgetOffset?.x),
      y: clampWidgetOffsetComponent(raw?.widgetOffset?.y),
    },
    timerPrefs: normalizeTimerPrefs(raw?.timerPrefs),
    widgetMode:
      raw?.widgetMode === "clock" || raw?.widgetMode === "stopwatch" || raw?.widgetMode === "countdown"
        ? raw.widgetMode
        : "auto",
  };
}

function preserveLocalAssigneeNames(local: PresidingConfig, remote: PresidingConfig): PresidingConfig {
  const names = new Map<string, string>();
  local.weeks.forEach((week) => {
    const collect = (sections: PresidingSection[]) => sections.forEach((section) => {
      if (section.assigneeName) names.set(`${week.weekId}:${section.id}`, section.assigneeName);
      collect(section.subsections);
    });
    collect(week.sections);
  });
  const copy = (weekId: string, sections: PresidingSection[]): PresidingSection[] => sections.map((section) => ({
    ...section,
    assigneeName: names.get(`${weekId}:${section.id}`) ?? "",
    subsections: copy(weekId, section.subsections),
  }));
  return { ...remote, weeks: remote.weeks.map((week) => ({ ...week, sections: copy(week.weekId, week.sections) })) };
}

function tombstoneKey(type: ProgramTombstone["entityType"], key: string): string {
  return `${type}:${key}`;
}

function addProgramTombstone(
  tombstones: ProgramTombstone[],
  entityType: ProgramTombstone["entityType"],
  entityKey: string,
  timestamp = now(),
): ProgramTombstone[] {
  const next = tombstones.filter((item) => tombstoneKey(item.entityType, item.entityKey) !== tombstoneKey(entityType, entityKey));
  return [...next, { entityType, entityKey, deletedAt: timestamp, updatedAt: timestamp }];
}

function collectProgramTombstones(state: Pick<AppState, "presidingConfig" | "presidingSessions" | "presidingTombstones">): ProgramTombstone[] {
  const timestamp = now();
  let result = [...state.presidingTombstones];
  state.presidingConfig.weeks.forEach((week) => {
    result = addProgramTombstone(result, "week", week.weekId, timestamp);
    const collect = (sections: PresidingSection[]) => sections.forEach((section) => {
      result = addProgramTombstone(result, "intervention", `${week.weekId}:${section.id}`, timestamp);
      collect(section.subsections);
    });
    collect(week.sections);
  });
  state.presidingSessions.forEach((session) => {
    if (session.id) result = addProgramTombstone(result, "session", session.id, timestamp);
    session.log.forEach((entry) => {
      if (entry.id) result = addProgramTombstone(result, "log", entry.id, timestamp);
    });
  });
  return result;
}

function normalizeTimeEntry(entry: TimeEntry): TimeEntry {
  return {
    ...entry,
    units_quantity: entry.units_quantity ?? null,
    units_label: entry.units_label ?? null,
    is_planned: entry.is_planned ?? false,
  };
}

function normalizeProfileImage(value: unknown) {
  if (typeof value !== "string") {
    return null;
  }

  const trimmedValue = value.trim();
  return trimmedValue ? trimmedValue : null;
}

function normalizePersistedProfile(profile: UserProfile | null | undefined): UserProfile | null {
  if (!profile) {
    return null;
  }

  return {
    ...profile,
    image: normalizeProfileImage(profile.image),
    displayName: profile.displayName ?? null,
    bio: profile.bio ?? null,
    customImage: normalizeProfileImage(profile.customImage),
  };
}

function mergeLiveProfile(currentProfile: UserProfile | null, incomingProfile: UserProfile): UserProfile {
  const nextProfile: UserProfile = {
    google_id: incomingProfile.google_id,
    name: incomingProfile.name,
    email: incomingProfile.email,
    image: normalizeProfileImage(incomingProfile.image),
    displayName: currentProfile?.displayName ?? null,
    bio: currentProfile?.bio ?? null,
    customImage: currentProfile?.customImage ?? null,
  };

  if (Object.prototype.hasOwnProperty.call(incomingProfile, "displayName")) {
    nextProfile.displayName = incomingProfile.displayName ?? null;
  }

  if (Object.prototype.hasOwnProperty.call(incomingProfile, "bio")) {
    nextProfile.bio = incomingProfile.bio ?? null;
  }

  if (Object.prototype.hasOwnProperty.call(incomingProfile, "customImage")) {
    nextProfile.customImage = normalizeProfileImage(incomingProfile.customImage);
  }

  return nextProfile;
}

function resolveEntryTitle(title: unknown, serviceTypeId: string, serviceTypes: ServiceType[]) {
  const trimmedTitle = typeof title === "string" ? title.trim() : "";

  if (trimmedTitle) {
    return trimmedTitle;
  }

  return serviceTypes.find((serviceType) => serviceType.id === serviceTypeId)?.name ?? "Entry";
}

function normalizeViewedMonth(date: Date) {
  return startOfMonth(date);
}

function normalizeGoalNumber(value: unknown, options?: { integer?: boolean }) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return null;
  }

  return options?.integer ? Math.floor(value) : Math.round(value);
}

function normalizeGoalStartMonth(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return 9;
  }

  const month = Math.floor(value);
  return month >= 1 && month <= 12 ? month : 9;
}

function hasGoalTargets(goal: Pick<GoalDefinition, "monthly_duration_seconds" | "monthly_units_quantity" | "yearly_duration_seconds" | "yearly_units_quantity">) {
  return Boolean(
    goal.monthly_duration_seconds ||
    goal.monthly_units_quantity ||
    goal.yearly_duration_seconds ||
    goal.yearly_units_quantity
  );
}

function normalizeGoal(
  goal: Partial<GoalDefinition>,
  serviceTypeMap?: Map<string, ServiceType>
): GoalDefinition | null {
  const scope: GoalScope = goal.scope === "combined" ? "combined" : "service";
  const monthly_duration_seconds = normalizeGoalNumber(goal.monthly_duration_seconds);
  const monthly_units_quantity = normalizeGoalNumber(goal.monthly_units_quantity, { integer: true });
  const yearly_duration_seconds = normalizeGoalNumber(goal.yearly_duration_seconds);
  const yearly_units_quantity = normalizeGoalNumber(goal.yearly_units_quantity, { integer: true });
  const yearly_start_month = normalizeGoalStartMonth(goal.yearly_start_month);
  const normalizedName = typeof goal.name === "string" ? goal.name.trim() : "";

  const baseGoal = {
    id: typeof goal.id === "string" && goal.id ? goal.id : uuid(),
    name: normalizedName || "Goal",
    scope,
    monthly_duration_seconds,
    monthly_units_quantity,
    yearly_duration_seconds,
    yearly_units_quantity,
    yearly_start_month,
    created_at: typeof goal.created_at === "string" ? goal.created_at : now(),
    updated_at: typeof goal.updated_at === "string" ? goal.updated_at : now(),
  } satisfies Omit<GoalDefinition, "service_type_id" | "service_type_ids">;

  if (!hasGoalTargets(baseGoal)) {
    return null;
  }

  if (scope === "service") {
    const serviceTypeId = typeof goal.service_type_id === "string" ? goal.service_type_id : null;
    const serviceType = serviceTypeId ? serviceTypeMap?.get(serviceTypeId) : undefined;

    if (!serviceTypeId || (serviceTypeMap && !serviceType)) {
      return null;
    }

    return {
      ...baseGoal,
      name: normalizedName || serviceType?.name || baseGoal.name,
      service_type_id: serviceTypeId,
      service_type_ids: [],
    };
  }

  const nextServiceTypeIds = Array.isArray(goal.service_type_ids)
    ? [...new Set(goal.service_type_ids.filter((id): id is string => typeof id === "string"))]
    : [];
  const filteredServiceTypeIds = serviceTypeMap
    ? nextServiceTypeIds.filter((id) => serviceTypeMap.has(id))
    : nextServiceTypeIds;

  if (filteredServiceTypeIds.length === 0) {
    return null;
  }

  return {
    ...baseGoal,
    service_type_id: null,
    service_type_ids: filteredServiceTypeIds,
  };
}

function normalizeGoals(goals: GoalDefinition[] | undefined, serviceTypeMap?: Map<string, ServiceType>) {
  return (goals ?? []).reduce<GoalDefinition[]>((normalizedGoals, goal) => {
    const normalizedGoal = normalizeGoal(goal, serviceTypeMap);
    if (normalizedGoal) {
      normalizedGoals.push(normalizedGoal);
    }
    return normalizedGoals;
  }, []);
}

function mergeImportedProfile(
  currentProfile: UserProfile | null,
  importedProfile: UserProfile | null
): UserProfile | null {
  if (!currentProfile) {
    return null;
  }

  if (!importedProfile) {
    return currentProfile;
  }

  const nextProfile: UserProfile = { ...currentProfile };

  if (Object.prototype.hasOwnProperty.call(importedProfile, "displayName")) {
    nextProfile.displayName = importedProfile.displayName ?? null;
  }

  if (Object.prototype.hasOwnProperty.call(importedProfile, "bio")) {
    nextProfile.bio = importedProfile.bio ?? null;
  }

  if (Object.prototype.hasOwnProperty.call(importedProfile, "customImage")) {
    nextProfile.customImage = normalizeProfileImage(importedProfile.customImage);
  }

  return nextProfile;
}

export const useStore = create<AppState>()(
  persist(
    (set, get) => ({
      profile: null,
      settings: INITIAL_SETTINGS,
      serviceTypes: ensureServiceTypesNotEmpty([], INITIAL_SETTINGS),
      timeEntries: [],
      goals: [],
      interestedPeople: [],
      interestedStatuses: [...DEFAULT_INTERESTED_STATUSES],
      syncMetadata: INITIAL_SYNC_METADATA,
      uiState: INITIAL_UI_STATE,
presidingConfig: getDefaultPresidingConfig(),
      presidingPrefs: getDefaultPresidingPrefs(),
      presidingSession: null,
      presidingSessions: [],
      presidingTombstones: [],
      commentsConfig: getDefaultCommentsConfig(),
      timeTools: getDefaultTimeTools(),
      taskLists: [],
      taskLabels: [],
      tasks: [],

      // â”€â”€ Auth â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
      setProfile: (p) =>
        set((s) => {
          const isAccountSwitch =
            p?.google_id &&
            s.profile?.google_id &&
            p.google_id !== s.profile.google_id;

          const nextProfile = p
            ? mergeLiveProfile(isAccountSwitch ? null : s.profile, p)
            : null;

          if (isAccountSwitch) {
            return {
              profile: nextProfile,
              settings: INITIAL_SETTINGS,
              serviceTypes: ensureServiceTypesNotEmpty([], INITIAL_SETTINGS),
              timeEntries: [],
              goals: [],
              interestedPeople: [],
              syncMetadata: INITIAL_SYNC_METADATA,
              uiState: INITIAL_UI_STATE,
presidingConfig: getDefaultPresidingConfig(),
               presidingPrefs: getDefaultPresidingPrefs(),
                presidingSession: null,
                presidingSessions: [],
                presidingTombstones: [],
                commentsConfig: getDefaultCommentsConfig(),
                taskLists: [],
                taskLabels: [],
                tasks: [],
            };
          }

          return { profile: nextProfile };
        }),

      signOut: () =>
        set({
          profile: null,
          settings: INITIAL_SETTINGS,
          serviceTypes: ensureServiceTypesNotEmpty([], INITIAL_SETTINGS),
          timeEntries: [],
          goals: [],
          interestedPeople: [],
          syncMetadata: INITIAL_SYNC_METADATA,
          uiState: INITIAL_UI_STATE,
presidingConfig: getDefaultPresidingConfig(),
           presidingPrefs: getDefaultPresidingPrefs(),
            presidingSession: null,
            presidingSessions: [],
            presidingTombstones: [],
            commentsConfig: getDefaultCommentsConfig(),
            taskLists: [],
            taskLabels: [],
            tasks: [],
        }),

      // â”€â”€ Settings / Profile â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
      updateSettings: (patch) =>
        set((s) => {
          const nextSettings = normalizeSettings({ ...s.settings, ...patch });
          const changed =
            JSON.stringify(getSyncComparableSettings(nextSettings)) !==
            JSON.stringify(getSyncComparableSettings(s.settings));

          if (changed && hasSyncRelevantSettingsChange(patch)) {
            return withPendingSync({ settings: nextSettings });
          }

          return { settings: nextSettings };
        }),
      updateProfile: (patch) =>
        set((s) => {
          if (!s.profile) {
            return { profile: null };
          }

          const nextProfile: UserProfile = {
            ...s.profile,
            ...patch,
          };

          if (Object.prototype.hasOwnProperty.call(patch, "customImage")) {
            nextProfile.customImage = normalizeProfileImage(patch.customImage);
          }

          return withPendingSync({ profile: nextProfile });
        }),

      // â”€â”€ Service Types â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
      addServiceType: (st) =>
        set((s) =>
          withPendingSync({
            serviceTypes: ensureServiceTypesNotEmpty([
              ...s.serviceTypes,
              {
                ...st,
                entry_type: normalizeEntryType(st.entry_type),
                id: uuid(),
                sort_order: s.serviceTypes.length,
                is_active: true,
                created_at: now(),
                updated_at: now(),
              },
            ], s.settings),
          })
        ),

      ensureDefaultServiceType: () => {
        const existing = get().serviceTypes[0];
        if (existing) return existing.id;

        set((s) =>
          withPendingSync({
            serviceTypes: ensureServiceTypesNotEmpty(s.serviceTypes, s.settings),
          })
        );

        return get().serviceTypes[0]?.id ?? "";
      },

      updateServiceType: (id, patch) =>
        set((s) =>
          withPendingSync({
            serviceTypes: normalizeServiceTypes(
              s.serviceTypes.map((st) =>
                st.id === id ? { ...st, ...patch, updated_at: now() } : st
              )
            ),
          })
        ),

      moveServiceType: (id, direction) =>
        set((s) => {
          const sorted = normalizeServiceTypes(s.serviceTypes);
          const currentIndex = sorted.findIndex((serviceType) => serviceType.id === id);

          if (currentIndex === -1) {
            return { serviceTypes: sorted };
          }

          const targetIndex = direction === "up" ? currentIndex - 1 : currentIndex + 1;
          if (targetIndex < 0 || targetIndex >= sorted.length) {
            return { serviceTypes: sorted };
          }

          const reordered = [...sorted];
          [reordered[currentIndex], reordered[targetIndex]] = [
            { ...reordered[targetIndex], updated_at: now() },
            { ...reordered[currentIndex], updated_at: now() },
          ];

          return withPendingSync({ serviceTypes: normalizeServiceTypes(reordered) });
        }),

      reorderServiceTypes: (orderedIds) =>
        set((s) => {
          const serviceTypeMap = new Map(
            s.serviceTypes.map((serviceType) => [serviceType.id, serviceType])
          );

          const reordered = orderedIds
            .map((id) => serviceTypeMap.get(id))
            .filter((serviceType): serviceType is ServiceType => Boolean(serviceType))
            .map((serviceType) => ({ ...serviceType, updated_at: now() }));

          const missing = s.serviceTypes
            .filter((serviceType) => !orderedIds.includes(serviceType.id))
            .map((serviceType) => ({ ...serviceType, updated_at: now() }));

          return {
            ...withPendingSync({
              serviceTypes: normalizeServiceTypes([...reordered, ...missing]),
            }),
          };
        }),

      deleteServiceType: (id) =>
        set((s) => {
          if (s.serviceTypes.length <= 1) return s;

          const nextServiceTypes = normalizeServiceTypes(
            s.serviceTypes.filter((st) => st.id !== id)
          );
          const nextServiceTypeMap = new Map(nextServiceTypes.map((serviceType) => [serviceType.id, serviceType]));

          return withPendingSync({
            serviceTypes: nextServiceTypes,
            goals: normalizeGoals(
              s.goals
                .filter((goal) => !(goal.scope === "service" && goal.service_type_id === id))
                .map((goal) =>
                  goal.scope === "combined"
                    ? { ...goal, service_type_ids: goal.service_type_ids.filter((serviceTypeId) => serviceTypeId !== id) }
                    : goal
                ),
              nextServiceTypeMap
            ),
          });
        }),

      // â”€â”€ Time Entries â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
      addTimeEntry: (entry) =>
        set((s) => {
          const serviceTypes = ensureServiceTypesNotEmpty(s.serviceTypes, s.settings);
          const idExists = serviceTypes.some((st) => st.id === entry.service_type_id);
          const serviceTypeId = idExists ? entry.service_type_id : serviceTypes[0].id;
          const title = resolveEntryTitle(entry.title, serviceTypeId, serviceTypes);

          return withPendingSync({
            serviceTypes,
            timeEntries: [
              ...s.timeEntries,
              {
                ...entry,
                title,
                service_type_id: serviceTypeId,
                id: uuid(),
                created_at: now(),
                updated_at: now(),
              },
            ],
          });
        }),

      updateTimeEntry: (id, patch) =>
        set((s) => {
          const serviceTypes = ensureServiceTypesNotEmpty(s.serviceTypes, s.settings);

          return withPendingSync({
            serviceTypes,
            timeEntries: s.timeEntries.map((timeEntry) => {
              if (timeEntry.id !== id) {
                return timeEntry;
              }

              const requestedServiceTypeId = typeof patch.service_type_id === "string"
                ? patch.service_type_id
                : timeEntry.service_type_id;
              const nextServiceTypeId = serviceTypes.some((serviceType) => serviceType.id === requestedServiceTypeId)
                ? requestedServiceTypeId
                : serviceTypes[0].id;

              return {
                ...timeEntry,
                ...patch,
                title: resolveEntryTitle(patch.title ?? timeEntry.title, nextServiceTypeId, serviceTypes),
                service_type_id: nextServiceTypeId,
                updated_at: now(),
              };
            }),
          });
        }),

      deleteTimeEntry: (id) =>
        set((s) =>
          withPendingSync({
            timeEntries: s.timeEntries.filter((te) => te.id !== id),
          })
        ),

      moveDay: (fromDate, toDate, mode, sourceIds, targetIds) => {
        const from = parseLocalDateKey(fromDate);
        const to = parseLocalDateKey(toDate);
        if (!from || !to || fromDate === toDate) return null;
        const deltaDays = differenceInCalendarDays(to, from);
        if (deltaDays === 0) return null;

        const state = get();
        const sourceFilter = sourceIds ? new Set(sourceIds) : null;
        const targetFilter = targetIds ? new Set(targetIds) : null;
        const sourceEntries = state.timeEntries.filter(
          (entry) =>
            calendarDateKey(entry.start_time) === fromDate &&
            (!sourceFilter || sourceFilter.has(entry.id)),
        );
        if (sourceEntries.length === 0) return null;

        const targetEntries =
          mode === "swap"
            ? state.timeEntries.filter(
                (entry) =>
                  calendarDateKey(entry.start_time) === toDate &&
                  (!targetFilter || targetFilter.has(entry.id)),
              )
            : [];

        const movedSource = sourceEntries.map((entry) => shiftEntryDate(entry, deltaDays));
        const movedTarget = targetEntries.map((entry) => shiftEntryDate(entry, -deltaDays));
        const createdIds: string[] = [];
        let nextEntries: TimeEntry[];

        if (mode === "copy") {
          const copies = sourceEntries.map((entry) => {
            const copy: TimeEntry = {
              ...shiftEntryDate(entry, deltaDays),
              id: uuid(),
              created_at: now(),
              updated_at: now(),
            };
            createdIds.push(copy.id);
            return copy;
          });
          nextEntries = [...state.timeEntries, ...copies];
        } else {
          const shiftedById = new Map(
            [...movedSource, ...movedTarget].map((entry) => [entry.id, entry]),
          );
          nextEntries = state.timeEntries.map((entry) => shiftedById.get(entry.id) ?? entry);
        }

        const snapshot =
          mode === "swap"
            ? [...sourceEntries, ...targetEntries]
            : mode === "move"
              ? sourceEntries
              : [];

        set(withPendingSync({ timeEntries: nextEntries }));
        return { mode, fromDate, toDate, moved: sourceEntries.length, createdIds, snapshot };
      },

      undoDayMove: (result) =>
        set((s) => {
          const removed = new Set(result.createdIds);
          const restored = new Set(result.snapshot.map((entry) => entry.id));
          const kept = s.timeEntries.filter(
            (entry) => !removed.has(entry.id) && !restored.has(entry.id),
          );
          return withPendingSync({
            timeEntries: [
              ...kept,
              ...result.snapshot.map((entry) => ({ ...entry, updated_at: now() })),
            ],
          });
        }),

      // â”€â”€ Goals â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
      addGoal: (goal) =>
        set((s) => {
          const serviceTypeMap = new Map(s.serviceTypes.map((serviceType) => [serviceType.id, serviceType]));
          const normalizedGoal = normalizeGoal(
            {
              ...goal,
              id: uuid(),
              created_at: now(),
              updated_at: now(),
            },
            serviceTypeMap
          );

          if (!normalizedGoal) {
            return { goals: s.goals };
          }

          return withPendingSync({
            goals: [...s.goals, normalizedGoal],
          });
        }),

      updateGoal: (id, patch) =>
        set((s) => {
          const currentGoal = s.goals.find((goal) => goal.id === id);
          if (!currentGoal) {
            return { goals: s.goals };
          }

          const serviceTypeMap = new Map(s.serviceTypes.map((serviceType) => [serviceType.id, serviceType]));
          const normalizedGoal = normalizeGoal(
            {
              ...currentGoal,
              ...patch,
              id: currentGoal.id,
              created_at: currentGoal.created_at,
              updated_at: now(),
            },
            serviceTypeMap
          );

          if (!normalizedGoal) {
            return withPendingSync({
              goals: s.goals.filter((goal) => goal.id !== id),
            });
          }

          return withPendingSync({
            goals: s.goals.map((goal) => (goal.id === id ? normalizedGoal : goal)),
          });
        }),

      deleteGoal: (id) =>
        set((s) =>
          withPendingSync({
            goals: s.goals.filter((goal) => goal.id !== id),
          })
        ),

      // â”€â”€ Interested People â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
      addInterestedPerson: (person) =>
        set((s) =>
          withPendingSync({
            interestedPeople: [
              ...s.interestedPeople,
              {
                ...person,
                id: uuid(),
                created_at: now(),
                updated_at: now(),
              },
            ],
          })
        ),

      updateInterestedPerson: (id, patch) =>
        set((s) =>
          withPendingSync({
            interestedPeople: s.interestedPeople.map((person) =>
              person.id === id
                ? { ...person, ...patch, updated_at: now() }
                : person
            ),
          })
        ),

      toggleInterestedPersonCompleted: (id) =>
        set((s) => {
          const person = s.interestedPeople.find((p) => p.id === id);
          if (!person) return { interestedPeople: s.interestedPeople };
          const done = isInterestedPersonCompleted(person);
          const patch = done
            ? { completed: false, completedWeekKey: null }
            : { completed: true, completedWeekKey: isoWeekKey(new Date()) };
          return withPendingSync({
            interestedPeople: s.interestedPeople.map((p) =>
              p.id === id ? { ...p, ...patch, updated_at: now() } : p
            ),
          });
        }),

      deleteInterestedPerson: (id) =>
        set((s) =>
          withPendingSync({
            interestedPeople: s.interestedPeople.filter((person) => person.id !== id),
          })
        ),

      // â”€â”€ Interested Status Config â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
      addInterestedStatus: (name, color, icon, specialEnabled) => {
        const id = `custom_${crypto.randomUUID()}`;
        set((s) =>
          withPendingSync({
            interestedStatuses: [
              ...s.interestedStatuses,
              {
                id,
                name,
                color,
                icon,
                sort_order: s.interestedStatuses.length,
                special_enabled: specialEnabled === true,
              },
            ],
          })
        );
        return id;
      },

      deleteInterestedStatus: (id) => {
        const state = get();
        // Guard: prevent deleting the last status
        if (state.interestedStatuses.length <= 1) return null;

        const remaining = state.interestedStatuses
          .filter((s) => s.id !== id)
          .sort((a, b) => a.sort_order - b.sort_order);
        const fallbackStatusId = remaining[0]?.id ?? "interested_person";
        const affectedCount = state.interestedPeople.filter((p) => p.status === id).length;

        set(
          withPendingSync({
            interestedStatuses: remaining.map((s, i) => ({ ...s, sort_order: i })),
            interestedPeople: state.interestedPeople.map((p) =>
              p.status === id ? { ...p, status: fallbackStatusId } : p
            ),
          })
        );
        return { reassignedTo: fallbackStatusId, affectedCount };
      },

      updateInterestedStatus: (id, patch) =>
        set((s) =>
          withPendingSync({
            interestedStatuses: s.interestedStatuses.map((status) =>
              status.id === id ? { ...status, ...patch } : status
            ),
          })
        ),

      reorderInterestedStatuses: (orderedIds) =>
        set((s) =>
          withPendingSync({
            interestedStatuses: s.interestedStatuses
              .map((status) => ({
                ...status,
                sort_order: orderedIds.indexOf(status.id),
              }))
              .sort((a, b) => a.sort_order - b.sort_order),
          })
        ),

      // â”€â”€ Transient Month Navigation â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
      setViewedMonth: (date) =>
        set({
          uiState: {
            viewedMonth: normalizeViewedMonth(date),
          },
        }),

      goToPreviousViewedMonth: () =>
        set((s) => ({
          uiState: {
            viewedMonth: addMonths(s.uiState.viewedMonth, -1),
          },
        })),

      goToNextViewedMonth: () =>
        set((s) => ({
          uiState: {
            viewedMonth: addMonths(s.uiState.viewedMonth, 1),
          },
        })),

      goToToday: () =>
        set({
          uiState: {
            viewedMonth: startOfMonth(new Date()),
          },
        }),

      // â”€â”€ Bulk â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
      importData: (file, options) =>
        set((s) => {
          const remoteProgram = (file as BackupFile & { program?: RemoteProgramPayload }).program;
          const remoteComments = (file as BackupFile & { comments?: RemoteCommentsPayload }).comments;
          // Guard: refuse to import if all data arrays are empty (non-remote source).
          // Prevents importing a blank/empty backup file from wiping existing data.
          if (options?.source !== "remote") {
            const hasTimeEntries = (file.time_entries ?? []).length > 0;
            const hasGoals = Array.isArray(file.goals) && file.goals.length > 0;
            const hasInterested = (file.interested_people ?? []).length > 0;
            const hasTasks = Array.isArray(file.tasks) && file.tasks.length > 0;
            const hasTaskLists = Array.isArray(file.task_lists) && file.task_lists.length > 0;
            if (!hasTimeEntries && !hasGoals && !hasInterested && !hasTasks && !hasTaskLists) {
              console.warn("[ServiceFlow] importData blocked: backup file has no data arrays");
              return {}; // No-op â€” preserve existing data
            }
          }

          const settings = normalizeSettings({ ...s.settings, ...(file.settings ?? {}) });
          const serviceTypes = ensureServiceTypesNotEmpty(
            sortServiceTypesByOrder(file.service_types),
            settings
          );
          const serviceTypeMap = new Map(serviceTypes.map((serviceType) => [serviceType.id, serviceType]));

          const nextProgramConfig = remoteProgram?.config
            ? migratePresidingConfig(remoteProgram.config)
            : s.presidingConfig;
           const nextSessions = remoteProgram?.sessions
             ? migratePresidingSessions(remoteProgram.sessions, null)
             : s.presidingSessions;
const nextTombstones = remoteProgram?.tombstones
             ? migrateProgramTombstones(remoteProgram.tombstones)
             : s.presidingTombstones;
          return {
            settings,
            profile: mergeImportedProfile(s.profile, file.profile),
            serviceTypes,
            timeEntries: (file.time_entries ?? []).map(normalizeTimeEntry),
            goals: normalizeGoals(file.goals, serviceTypeMap),
            interestedPeople: file.interested_people ?? [],
            interestedStatuses: file.interested_statuses?.length ? file.interested_statuses : get().interestedStatuses,
            presidingConfig: remoteProgram?.config ? preserveLocalAssigneeNames(s.presidingConfig, nextProgramConfig) : nextProgramConfig,
             presidingPrefs: remoteProgram?.prefs && typeof remoteProgram.prefs === "object"
               ? normalizePresidingPrefs({ ...s.presidingPrefs, ...(remoteProgram.prefs as Partial<PresidingPrefs>) })
               : normalizePresidingPrefs(s.presidingPrefs),
             presidingSession:
               nextSessions
                 .filter((session) => (session.weekId ?? getProgramWeekId()) === getProgramWeekId())
                 .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0] ?? null,
             presidingSessions: nextSessions,
             presidingTombstones: nextTombstones,
            commentsConfig: remoteComments?.config ? migrateCommentsConfig(remoteComments.config) : s.commentsConfig,
            taskLists: Array.isArray(file.task_lists)
              ? ensureTaskLists(normalizeTaskLists(file.task_lists), settings)
              : s.taskLists,
            taskLabels: Array.isArray(file.task_labels)
              ? normalizeTaskLabels(file.task_labels)
              : s.taskLabels,
            tasks: Array.isArray(file.tasks)
              ? normalizeTasks(file.tasks)
              : s.tasks,
            syncMetadata:
              options?.source === "remote"
                ? INITIAL_SYNC_METADATA
                : createPendingSyncMetadata(),
          };
        }),

      completeSync: (syncedAt) =>
        set((s) => ({
          settings: normalizeSettings({
            ...s.settings,
            lastSyncedAt: syncedAt,
          }),
          syncMetadata: INITIAL_SYNC_METADATA,
        })),

      // â”€â”€ Presiding â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
      setPresidingConfig: (cfg) => set((s) => {
        const normalized = migratePresidingConfig(cfg, false);
        const requestedWeekId = cfg.activeWeekId;
        const timestamp = now();
        const stampSections = (sections: PresidingSection[]): PresidingSection[] => sections.map((section) => ({
          ...section,
          updatedAt: timestamp,
          subsections: stampSections(section.subsections),
        }));
        const weeks = normalized.weeks.map((week) => ({
          ...week,
          updatedAt: timestamp,
          sections: stampSections(week.sections),
        }));
        const nextWeekIds = new Set(weeks.map((week) => week.weekId));
        let tombstones = [...s.presidingTombstones];
        s.presidingConfig.weeks.forEach((oldWeek) => {
          if (!nextWeekIds.has(oldWeek.weekId)) tombstones = addProgramTombstone(tombstones, "week", oldWeek.weekId, timestamp);
          const nextWeek = weeks.find((week) => week.weekId === oldWeek.weekId);
          const nextSectionIds = new Set<string>();
          const collectNext = (sections: PresidingSection[]) => sections.forEach((section) => { nextSectionIds.add(section.id); collectNext(section.subsections); });
          collectNext(nextWeek?.sections ?? []);
          const collectOld = (sections: PresidingSection[]) => sections.forEach((section) => {
            if (!nextSectionIds.has(section.id)) tombstones = addProgramTombstone(tombstones, "intervention", `${oldWeek.weekId}:${section.id}`, timestamp);
            collectOld(section.subsections);
          });
          collectOld(oldWeek.sections);
        });
        return withPendingSync({
          presidingConfig: requestedWeekId && weeks.some((week) => week.weekId === requestedWeekId)
            ? { ...normalized, weeks, activeWeekId: requestedWeekId }
            : { ...normalized, weeks },
          presidingTombstones: tombstones,
        });
      }),
      setPresidingPrefs: (patch) =>
        set((s) => withPendingSync({
          presidingPrefs: normalizePresidingPrefs({ ...s.presidingPrefs, ...patch, updatedAt: now() }),
        })),
      ensureActiveProgramWeek: (date = new Date()) =>
        set((s) => {
          const currentWeekId = getProgramWeekId(date);
          const existingById = new Map(s.presidingConfig.weeks.map((week) => [week.weekId, week]));
          const template = getDefaultPresidingConfig().weeks[0];
          let weeksChanged = false;
          let weeks = s.presidingConfig.weeks;
          for (let i = 0; i <= PROGRAM_WEEKS_AHEAD; i++) {
            const wid = getProgramWeekIdOffset(i, date);
            if (existingById.has(wid)) continue;
            const catalog = getJwWolWeekCatalogEntry(wid);
            const sections = template.sections.map((section) => ({
              ...section,
              subsections: section.subsections.map((sub) => ({ ...sub })),
            }));
            weeks = [...weeks, { ...template, ...(catalog ?? {}), weekId: wid, sections, updatedAt: now() }];
            weeksChanged = true;
          }
          const priorActive = s.presidingConfig.activeWeekId;
          const isIsoWeek = (id: string | null): id is string => Boolean(id && /^\d{4}-W\d{2}$/.test(id));
          const keepActive = isIsoWeek(priorActive) && priorActive >= currentWeekId;
          const nextActiveWeekId = keepActive ? priorActive : currentWeekId;
          const nextSession = s.presidingSession && s.presidingSession.weekId !== nextActiveWeekId ? null : s.presidingSession;
          if (!weeksChanged && s.presidingConfig.activeWeekId === nextActiveWeekId && s.presidingSession === nextSession) return {};
          return withPendingSync({
            presidingConfig: { weeks, activeWeekId: nextActiveWeekId },
            presidingSession: nextSession,
          });
        }),
      refreshProgramFromWorkbook: async (options = {}) => {
        try {
          const s = get();
          const targets = s.presidingConfig.weeks.filter((week) =>
            options.force || !week.bibleReading || !week.bibleReadingEs || replacesEligible(week, s.presidingSessions)
          );
          if (targets.length === 0) return;
          const results = await Promise.allSettled(targets.map(async (week) => {
            try {
              const res = await fetch("/api/jw-workbook?weekId=" + encodeURIComponent(week.weekId));
              if (!res.ok) return null;
              const data = (await res.json()) as {
                bibleReadingEn?: unknown;
                bibleReadingEs?: unknown;
                programEn?: unknown;
                programEs?: unknown;
              };
              if (typeof data.bibleReadingEn !== "string") return null;
              return {
                week,
                bibleReading: data.bibleReadingEn,
                bibleReadingEs: typeof data.bibleReadingEs === "string" ? data.bibleReadingEs : "",
                programEn: parseWorkbookParts(data.programEn),
                programEs: parseWorkbookParts(data.programEs),
              };
            } catch {
              return null;
            }
          }));
          const merged = new Map(results
            .filter((r): r is PromiseFulfilledResult<{ week: ProgramWeek; bibleReading: string; bibleReadingEs: string; programEn: WorkbookProgramPart[]; programEs: WorkbookProgramPart[] } | null> => r.status === "fulfilled")
            .map((r) => r.value)
            .filter((value): value is { week: ProgramWeek; bibleReading: string; bibleReadingEs: string; programEn: WorkbookProgramPart[]; programEs: WorkbookProgramPart[] } => value !== null)
            .map((value) => [value.week.weekId, value]));
          if (merged.size === 0) return;
          // Apply against fresh state so safety checks see the latest customization/logs.
          const state = get();
          let changed = false;
          const nextWeeks = state.presidingConfig.weeks.map((week) => {
            const update = merged.get(week.weekId);
            if (!update) return week;
            let candidate: ProgramWeek = { ...week, bibleReading: update.bibleReading, bibleReadingEs: update.bibleReadingEs };
            const canApplyProgram =
              update.programEn.length > 0 &&
              !hasAnyAssignee(week.sections) &&
              !weekHasLogs(week.weekId, state.presidingSessions) &&
              ((typeof week.sourceWolDocid === "string" && week.sourceWolDocid !== "") || isPristineSections(week.sections));
            if (canApplyProgram) {
              candidate = {
                ...candidate,
                sections: buildWorkbookSections(week.weekId, update.programEn, update.programEs),
                sourceWolDocid: "workbook",
              };
            }
            if (!weeksEqual(candidate, week)) {
              changed = true;
              return candidate;
            }
            return week;
          });
          if (!changed) return;
          // Single write via setPresidingConfig: normalization, stamping, tombstones, pending sync.
          get().setPresidingConfig({ ...state.presidingConfig, weeks: nextWeeks });
        } catch {
          // Never throw out of the refresh action.
        }
      },
      startPresidingSession: () =>
        set((s) => {
          const session: MeetingSession = {
            id: uuid(),
            weekId: s.presidingConfig.activeWeekId ?? getProgramWeekId(),
            date: new Date().toISOString().slice(0, 10),
             startedAt: new Date().toISOString(),
             log: [],
             updatedAt: now(),
          };
          return withPendingSync({ presidingSession: session, presidingSessions: [...s.presidingSessions, session] });
        }),
      addPresidingLogEntry: (entry) =>
        set((s) => {
          const activeWeekId = s.presidingConfig.activeWeekId ?? getProgramWeekId();
          const current = s.presidingSession && s.presidingSession.weekId === activeWeekId
            ? s.presidingSession
            : {
                id: uuid(),
                weekId: activeWeekId,
                date: new Date().toISOString().slice(0, 10),
                startedAt: new Date().toISOString(),
                log: [],
                updatedAt: now(),
              };
           const timestamp = now();
           const nextSession = {
             ...current,
             updatedAt: timestamp,
             log: [...current.log, {
               ...entry,
               id: entry.id ?? uuid(),
               actualDurationSec: entry.actualDurationSec ?? Math.max(0, entry.actualDurationMin * 60),
               updatedAt: timestamp,
             }],
          };
          const sessions = s.presidingSessions.some((session) => session.id === nextSession.id)
            ? s.presidingSessions.map((session) => session.id === nextSession.id ? nextSession : session)
            : [...s.presidingSessions, nextSession];
           return withPendingSync({
             presidingSession: nextSession,
             presidingSessions: sessions,
             presidingTombstones: s.presidingTombstones.filter((item) => !(item.entityType === "log" && item.entityKey === (entry.id ?? ""))),
           });
         }),
      updatePresidingLogEntry: (logId, patch) =>
        set((s) => {
          const timestamp = now();
          let found = false;
          const updateEntry = (entry: TimerLogEntry): TimerLogEntry => {
            if (entry.id !== logId) return entry;
            found = true;
            const next = { ...entry, ...patch };
            const startMs = Date.parse(next.actualStartISO);
            const endMs = Date.parse(next.actualEndISO);
             const hasExplicitDuration = typeof patch.actualDurationSec === "number" && Number.isFinite(patch.actualDurationSec);
             const durationSec = hasExplicitDuration
               ? Math.max(0, Math.round(patch.actualDurationSec as number))
               : Number.isFinite(startMs) && Number.isFinite(endMs)
                 ? Math.max(0, Math.round((endMs - startMs) / 1000))
                 : Math.max(0, next.actualDurationSec ?? next.actualDurationMin * 60);
            return {
              ...next,
              actualDurationSec: durationSec,
              actualDurationMin: Math.round(durationSec / 60),
              wasOvertime: durationSec > next.scheduledDurationMin * 60,
              updatedAt: timestamp,
            };
          };
          const nextSessions = s.presidingSessions.map((session) => {
            const nextLog = session.log.map(updateEntry);
            return nextLog.some((entry, index) => entry !== session.log[index])
              ? { ...session, log: nextLog, updatedAt: timestamp }
              : session;
          });
          if (!found) return {};
          const nextSession = s.presidingSession
            ? nextSessions.find((session) => session.id === s.presidingSession?.id) ?? s.presidingSession
            : null;
          return withPendingSync({ presidingSession: nextSession, presidingSessions: nextSessions });
        }),
      deletePresidingLogEntry: (logId) =>
        set((s) => {
          const timestamp = now();
          const removeFromLog = (log: TimerLogEntry[]) => log.filter((entry) => entry.id !== logId);
          const nextSession = s.presidingSession
            ? { ...s.presidingSession, log: removeFromLog(s.presidingSession.log) }
            : null;
          const nextSessions = s.presidingSessions.map((session) => ({
            ...session,
            log: removeFromLog(session.log),
          })).filter((session) => session.log.length > 0 || session.id === nextSession?.id);
           return withPendingSync({
             presidingSession: nextSession,
             presidingSessions: nextSessions,
             presidingTombstones: addProgramTombstone(s.presidingTombstones, "log", logId, timestamp),
           });
        }),
resetPresidingConfig: () =>
        set((s) => withPendingSync({
           presidingConfig: getDefaultPresidingConfig(),
           presidingPrefs: getDefaultPresidingPrefs(),
            presidingSession: null,
            presidingSessions: [],
            presidingTombstones: collectProgramTombstones(s),
         })),

      // â”€â”€ Comments â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
      setCommentsConfig: (cfg) =>
        set(withPendingSync({
          commentsConfig: migrateCommentsConfig(cfg),
        })),
      updateCommentBox: (weekId, boxId, patch) =>
        set((s) => withPendingSync({
          commentsConfig: {
            ...s.commentsConfig,
            boxesByWeek: {
              ...s.commentsConfig.boxesByWeek,
              [weekId]: (s.commentsConfig.boxesByWeek[weekId] ?? []).map((box) =>
                box.id === boxId ? { ...box, ...patch, updatedAt: now() } : box
              ),
            },
          },
        })),
      resetCommentsConfig: () =>
        set(withPendingSync({
          commentsConfig: getDefaultCommentsConfig(),
        })),

      // ── Time tools (Tiempo tab) ───────────────────────────────────────────
      stopwatchStart: () =>
        set((s) => {
          if (s.timeTools.stopwatch.running || s.timeTools.countdown.running) return {};
          return {
            timeTools: {
              ...s.timeTools,
              widgetVisible: true,
              stopwatch: {
                ...s.timeTools.stopwatch,
                running: true,
                startedAtMs: Date.now(),
              },
            },
          };
        }),
      stopwatchPause: () =>
        set((s) => {
          const sw = s.timeTools.stopwatch;
          if (!sw.running || sw.startedAtMs == null) return {};
          return {
            timeTools: {
              ...s.timeTools,
              stopwatch: {
                ...sw,
                running: false,
                startedAtMs: null,
                accumulatedMs: sw.accumulatedMs + Math.max(0, Date.now() - sw.startedAtMs),
              },
            },
          };
        }),
      stopwatchReset: () =>
        set((s) => ({
          timeTools: {
            ...s.timeTools,
            stopwatch: { running: false, startedAtMs: null, accumulatedMs: 0, laps: [] },
          },
        })),
      stopwatchLap: () =>
        set((s) => {
          const sw = s.timeTools.stopwatch;
          if (!sw.running || sw.startedAtMs == null) return {};
          const elapsed = sw.accumulatedMs + Math.max(0, Date.now() - sw.startedAtMs);
          return {
            timeTools: {
              ...s.timeTools,
              stopwatch: { ...sw, laps: [...sw.laps, elapsed] },
            },
          };
        }),
      setTimerPrefs: (patch) =>
        set((s) => ({
          timeTools: {
            ...s.timeTools,
            timerPrefs: normalizeTimerPrefs({ ...s.timeTools.timerPrefs, ...patch }),
          },
        })),
      countdownStart: (totalMs) =>
        set((s) => {
          const total = Math.max(0, Math.floor(totalMs));
          if (total <= 0 || s.timeTools.stopwatch.running) return {};
          return {
            timeTools: {
              ...s.timeTools,
              widgetVisible: true,
              countdown: {
                running: true,
                endsAtMs: Date.now() + total,
                remainingMs: 0,
                totalMs: total,
                finishedAtMs: null,
                warned60: false,
                warned10: false,
              },
            },
          };
        }),
      countdownPause: () =>
        set((s) => {
          const cd = s.timeTools.countdown;
          if (!cd.running || cd.endsAtMs == null) return {};
          return {
            timeTools: {
              ...s.timeTools,
              countdown: {
                ...cd,
                running: false,
                endsAtMs: null,
                remainingMs: Math.max(0, cd.endsAtMs - Date.now()),
              },
            },
          };
        }),
      countdownResume: () =>
        set((s) => {
          const cd = s.timeTools.countdown;
          if (cd.running || cd.remainingMs <= 0 || cd.finishedAtMs != null) return {};
          // Mutual exclusion: never resume the countdown while the stopwatch runs.
          if (s.timeTools.stopwatch.running) return {};
          return {
            timeTools: {
              ...s.timeTools,
              widgetVisible: true,
              countdown: {
                ...cd,
                running: true,
                endsAtMs: Date.now() + cd.remainingMs,
                remainingMs: 0,
              },
            },
          };
        }),
      countdownReset: () =>
        set((s) => ({
          timeTools: {
            ...s.timeTools,
            countdown: {
              running: false,
              endsAtMs: null,
              remainingMs: 0,
              totalMs: 0,
              finishedAtMs: null,
              warned60: false,
              warned10: false,
            },
          },
        })),
      finishCountdown: () =>
        set((s) => {
          const cd = s.timeTools.countdown;
          if (!cd.running) return {};
          return {
            timeTools: {
              ...s.timeTools,
              countdown: { ...cd, running: false, endsAtMs: null, remainingMs: 0, finishedAtMs: Date.now() },
            },
          };
        }),
      countdownExtend: (extraMs) =>
        set((s) => {
          const cd = s.timeTools.countdown;
          const extra = Math.max(0, Math.floor(extraMs));
          if (extra <= 0) return {};
          if (cd.running && cd.endsAtMs != null) {
            const endsAtMs = cd.endsAtMs + extra;
            const remaining = Math.max(0, endsAtMs - Date.now());
            return {
              timeTools: {
                ...s.timeTools,
                countdown: {
                  ...cd,
                  endsAtMs,
                  totalMs: cd.totalMs + extra,
                  warned60: remaining > 60_000 ? false : cd.warned60,
                  warned10: remaining > 10_000 ? false : cd.warned10,
                },
              },
            };
          }
          if (!cd.running && cd.remainingMs > 0) {
            const remainingMs = cd.remainingMs + extra;
            return {
              timeTools: {
                ...s.timeTools,
                countdown: {
                  ...cd,
                  remainingMs,
                  totalMs: cd.totalMs + extra,
                  warned60: remainingMs > 60_000 ? false : cd.warned60,
                  warned10: remainingMs > 10_000 ? false : cd.warned10,
                },
              },
            };
          }
          return {};
        }),
      markCountdownWarning: (which) =>
        set((s) => {
          const cd = s.timeTools.countdown;
          if (!cd.running) return {};
          if (which === 60 ? cd.warned60 : cd.warned10) return {};
          return {
            timeTools: {
              ...s.timeTools,
              countdown: which === 60 ? { ...cd, warned60: true } : { ...cd, warned10: true },
            },
          };
        }),
      setCountryClock: (tz, label) =>
        set((s) => ({
          timeTools: { ...s.timeTools, countryTz: tz, countryLabel: label },
        })),
      setWidgetVisible: (visible) =>
        set((s) => ({
          timeTools: { ...s.timeTools, widgetVisible: visible },
        })),
      setWidgetSize: (w, h) =>
        set((s) => ({
          timeTools: {
            ...s.timeTools,
            widgetSize: { w: clampWidgetSizeComponent(w), h: clampWidgetSizeComponent(h) },
          },
        })),
      setWidgetOffset: (x, y) =>
        set((s) => ({
          timeTools: {
            ...s.timeTools,
            widgetOffset: { x: clampWidgetOffsetComponent(x), y: clampWidgetOffsetComponent(y) },
          },
        })),
      setWidgetMode: (mode) =>
        set((s) => ({
          timeTools: { ...s.timeTools, widgetMode: mode },
        })),

      // ── Tasks (Tareas) ──────────────────────────────────────────────────
      ensureTaskDefaults: () => {
        const state = get();
        if (state.taskLists.length > 0) {
          return (
            state.taskLists.find((list) => list.is_default) ??
            state.taskLists[0]
          ).id;
        }
        const list = createDefaultTaskList(state.settings);
        set(withPendingSync({ taskLists: [list] }));
        return list.id;
      },

      addTaskList: (input) => {
        const id = uuid();
        set((s) =>
          withPendingSync({
            taskLists: [
              ...s.taskLists,
              {
                id,
                name: input.name.trim(),
                color: input.color || s.settings.accentColor,
                icon: input.icon || TASK_ICON_DEFAULT,
                sort_order: s.taskLists.length,
                is_default: s.taskLists.length === 0,
                created_at: now(),
                updated_at: now(),
              },
            ],
          })
        );
        return id;
      },

      updateTaskList: (id, patch) =>
        set((s) =>
          withPendingSync({
            taskLists: s.taskLists.map((list) =>
              list.id === id
                ? {
                    ...list,
                    ...patch,
                    id: list.id,
                    sort_order:
                      typeof patch.sort_order === "number"
                        ? patch.sort_order
                        : list.sort_order,
                    updated_at: now(),
                  }
                : list
            ),
          })
        ),

      deleteTaskList: (id) =>
        set((s) => {
          const removedTaskIds = new Set(
            s.tasks.filter((task) => task.list_id === id).map((task) => task.id)
          );
          s.tasks.forEach((task) => {
            if (task.parent_id && removedTaskIds.has(task.parent_id)) {
              removedTaskIds.add(task.id);
            }
          });
          return withPendingSync({
            taskLists: ensureTaskLists(
              s.taskLists.filter((list) => list.id !== id),
              s.settings
            ),
            tasks: s.tasks.filter((task) => !removedTaskIds.has(task.id)),
          });
        }),

      reorderTaskLists: (orderedIds) =>
        set((s) => {
          const byId = new Map(s.taskLists.map((list) => [list.id, list]));
          const ordered = orderedIds
            .map((id) => byId.get(id))
            .filter((list): list is TaskList => Boolean(list));
          if (ordered.length === 0) return {};
          const rest = s.taskLists.filter(
            (list) => !orderedIds.includes(list.id)
          );
          return withPendingSync({
            taskLists: [...ordered, ...rest].map((list, index) => ({
              ...list,
              sort_order: index,
            })),
          });
        }),

      addTaskLabel: (input) => {
        const id = uuid();
        set((s) =>
          withPendingSync({
            taskLabels: [
              ...s.taskLabels,
              {
                id,
                name: input.name.trim(),
                color: input.color || TASK_LABEL_DEFAULT_COLOR,
                created_at: now(),
                updated_at: now(),
              },
            ],
          })
        );
        return id;
      },

      updateTaskLabel: (id, patch) =>
        set((s) =>
          withPendingSync({
            taskLabels: s.taskLabels.map((label) =>
              label.id === id
                ? { ...label, ...patch, id: label.id, updated_at: now() }
                : label
            ),
          })
        ),

      deleteTaskLabel: (id) =>
        set((s) =>
          withPendingSync({
            taskLabels: s.taskLabels.filter((label) => label.id !== id),
            tasks: s.tasks.map((task) =>
              task.label_ids.includes(id)
                ? {
                    ...task,
                    label_ids: task.label_ids.filter(
                      (labelId) => labelId !== id
                    ),
                    updated_at: now(),
                  }
                : task
            ),
          })
        ),

      addTask: (input) => {
        let listId = input.list_id ?? null;
        if (!listId) {
          listId = get().ensureTaskDefaults();
        }
        const state = get();
        const parent = input.parent_id
          ? state.tasks.find((task) => task.id === input.parent_id)
          : undefined;
        if (parent) {
          listId = parent.list_id;
        }
        const timestamp = now();
        const siblings = state.tasks.filter(
          (task) =>
            task.list_id === listId &&
            (task.parent_id ?? null) === (input.parent_id ?? null)
        );
        const task: Task = {
          id: uuid(),
          list_id: listId,
          parent_id: input.parent_id ?? null,
          title: input.title.trim(),
          notes:
            typeof input.notes === "string" && input.notes.trim() !== ""
              ? input.notes
              : null,
          due_date: input.due_date ?? parent?.due_date ?? null,
          due_time: input.due_time ?? null,
          completed: false,
          completed_at: null,
          starred: input.starred ?? false,
          recurrence: input.recurrence ?? "none",
          recurrence_spawned: false,
          label_ids: input.label_ids ?? [],
          sort_order: siblings.length,
          created_at: timestamp,
          updated_at: timestamp,
        };
        set((s) => withPendingSync({ tasks: [...s.tasks, task] }));
        return task.id;
      },

      updateTask: (id, patch) =>
        set((s) => {
          const timestamp = now();
          return withPendingSync({
            tasks: s.tasks.map((task) => {
              if (task.id !== id) return task;
              const next: Task = { ...task, ...patch, updated_at: timestamp };
              if (Object.prototype.hasOwnProperty.call(patch, "completed")) {
                next.completed_at = patch.completed
                  ? task.completed_at ?? timestamp
                  : null;
              }
              return next;
            }),
          });
        }),

      toggleTaskCompleted: (id) =>
        set((s) => {
          const task = s.tasks.find((candidate) => candidate.id === id);
          if (!task) return {};
          const timestamp = now();
          const completing = !task.completed;
          let tasks = s.tasks.map((candidate) =>
            candidate.id === id
              ? {
                  ...candidate,
                  completed: completing,
                  completed_at: completing ? timestamp : null,
                  // Keep recurrence_spawned on reopen: the next occurrence
                  // already exists, so re-completing must not duplicate it.
                  updated_at: timestamp,
                }
              : candidate
          );
          if (completing) {
            const nextOccurrence = buildNextTaskOccurrence(task, timestamp);
            if (nextOccurrence) {
              tasks = tasks.map((candidate) =>
                candidate.id === id
                  ? { ...candidate, recurrence_spawned: true }
                  : candidate
              );
              tasks = [...tasks, nextOccurrence];
            }
          }
          return withPendingSync({ tasks });
        }),

      deleteTask: (id) => {
        const state = get();
        if (!state.tasks.some((task) => task.id === id)) return [];
        const removedIds = new Set<string>([id]);
        state.tasks.forEach((task) => {
          if (task.parent_id === id) removedIds.add(task.id);
        });
        const removed = state.tasks.filter((task) => removedIds.has(task.id));
        set(
          withPendingSync({
            tasks: state.tasks.filter((task) => !removedIds.has(task.id)),
          })
        );
        return removed;
      },

      restoreTasks: (items) =>
        set((s) => {
          const existing = new Set(s.tasks.map((task) => task.id));
          const restored = items.filter((task) => !existing.has(task.id));
          return restored.length > 0
            ? withPendingSync({ tasks: [...s.tasks, ...restored] })
            : {};
        }),

      reorderTasks: (orderedIds) =>
        set((s) => {
          const orderMap = new Map(
            orderedIds.map((id, index) => [id, index] as const)
          );
          if (orderMap.size === 0) return {};
          return withPendingSync({
            tasks: s.tasks.map((task) =>
              orderMap.has(task.id)
                ? {
                    ...task,
                    sort_order: orderMap.get(task.id) ?? task.sort_order,
                    updated_at: now(),
                  }
                : task
            ),
          });
        }),

      moveTaskToList: (id, listId) =>
        set((s) => {
          const timestamp = now();
          return withPendingSync({
            tasks: s.tasks.map((task) =>
              task.id === id || task.parent_id === id
                ? { ...task, list_id: listId, updated_at: timestamp }
                : task
            ),
          });
        }),

      addSubtask: (parentId, title) =>
        get().addTask({ parent_id: parentId, title }),

      resetData: () =>
        set(
           withPendingSync({
            profile: null,
            settings: INITIAL_SETTINGS,
            serviceTypes: ensureServiceTypesNotEmpty([], INITIAL_SETTINGS),
            timeEntries: [],
            goals: [],
            interestedPeople: [],
            interestedStatuses: [...DEFAULT_INTERESTED_STATUSES],
            uiState: INITIAL_UI_STATE,
presidingConfig: getDefaultPresidingConfig(),
             presidingPrefs: getDefaultPresidingPrefs(),
             presidingSession: null,
             presidingSessions: [],
             presidingTombstones: collectProgramTombstones(get()),
             commentsConfig: getDefaultCommentsConfig(),
             taskLists: ensureTaskLists([], INITIAL_SETTINGS),
             taskLabels: [],
             tasks: [],
           })
        ),
    }),
    {
      name: "serviceflow-data",
      storage: typeof window !== "undefined" ? createIDBStorage() : undefined,
      // Only persist data fields, not actions
      partialize: (state) => ({
        profile: state.profile,
        settings: state.settings,
        serviceTypes: state.serviceTypes,
        timeEntries: state.timeEntries,
        goals: state.goals,
        interestedPeople: state.interestedPeople,
        interestedStatuses: state.interestedStatuses,
        syncMetadata: state.syncMetadata,
presidingConfig: state.presidingConfig,
         presidingPrefs: state.presidingPrefs,
          presidingSession: state.presidingSession,
          presidingSessions: state.presidingSessions,
          presidingTombstones: state.presidingTombstones,
          commentsConfig: state.commentsConfig,
          timeTools: state.timeTools,
          taskLists: state.taskLists,
          taskLabels: state.taskLabels,
          tasks: state.tasks,
      }) as unknown as AppState,
      // CRITICAL: Prevent stale IndexedDB data from overwriting freshly-synced
      // Supabase data. If current state has real data (sync already imported),
      // prefer it over persisted data. Otherwise use persisted (normal hydration).
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<AppState>;

        const hasCurrentData =
          current.timeEntries.length > 0 ||
          current.interestedPeople.length > 0 ||
          current.goals.length > 0 ||
          current.tasks.length > 0;

        const settings = normalizeSettings({
          ...current.settings,
          ...(hasCurrentData ? {} : (p.settings ?? {})),
        });

        const serviceTypes = ensureServiceTypesNotEmpty(
          sortServiceTypesByOrder(
            hasCurrentData ? current.serviceTypes : (p.serviceTypes ?? current.serviceTypes),
          ),
          settings,
        );
        const serviceTypeMap = new Map(serviceTypes.map((st) => [st.id, st]));

        return {
          ...current,
          ...(hasCurrentData ? {} : p),
          profile: normalizePersistedProfile(
            hasCurrentData && current.profile?.google_id ? current.profile : (p.profile ?? current.profile),
          ),
          settings,
          serviceTypes,
          timeEntries: (hasCurrentData ? current.timeEntries : (p.timeEntries ?? current.timeEntries)).map(normalizeTimeEntry),
          goals: normalizeGoals(hasCurrentData ? current.goals : (p.goals ?? current.goals), serviceTypeMap),
          interestedPeople: hasCurrentData ? current.interestedPeople : (p.interestedPeople ?? current.interestedPeople),
          interestedStatuses: hasCurrentData && current.interestedStatuses?.length
            ? current.interestedStatuses
            : (p.interestedStatuses?.length ? p.interestedStatuses : current.interestedStatuses),
          syncMetadata: hasCurrentData ? current.syncMetadata : (p.syncMetadata ?? current.syncMetadata),
          uiState: current.uiState,
presidingConfig: migratePresidingConfig(p.presidingConfig ?? current.presidingConfig),
             presidingPrefs: normalizePresidingPrefs(p.presidingPrefs ?? current.presidingPrefs),
             presidingSession: migratePresidingSession(p.presidingSession ?? current.presidingSession),
             presidingSessions: migratePresidingSessions(p.presidingSessions, migratePresidingSession(p.presidingSession ?? current.presidingSession)),
             presidingTombstones: migrateProgramTombstones(p.presidingTombstones ?? current.presidingTombstones),
             commentsConfig: migrateCommentsConfig(p.commentsConfig ?? current.commentsConfig),
             timeTools: normalizeTimeTools(p.timeTools ?? current.timeTools),
             taskLists: normalizeTaskLists(
               hasCurrentData ? current.taskLists : (p.taskLists ?? current.taskLists),
             ),
             taskLabels: normalizeTaskLabels(
               hasCurrentData ? current.taskLabels : (p.taskLabels ?? current.taskLabels),
             ),
             tasks: normalizeTasks(
               hasCurrentData ? current.tasks : (p.tasks ?? current.tasks),
             ),
        };
      },
    }
  )
);

// â”€â”€â”€ Serializer (single source of truth for JSON format) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export function serializeBackup(state: {
  profile: UserProfile | null;
  settings: AppSettings;
  serviceTypes: ServiceType[];
  timeEntries: TimeEntry[];
  goals?: GoalDefinition[];
  interestedPeople?: InterestedPerson[];
  interestedStatuses?: InterestedStatusConfig[];
  taskLists?: TaskList[];
  taskLabels?: TaskLabel[];
  tasks?: Task[];
}): BackupFile {
  return {
    version: 1,
    exported_at: new Date().toISOString(),
    profile: state.profile,
    settings: state.settings,
    service_types: state.serviceTypes,
    time_entries: state.timeEntries,
    goals: state.goals ?? [],
    interested_people: state.interestedPeople ?? [],
    interested_statuses: state.interestedStatuses ?? [],
    task_lists: state.taskLists ?? [],
    task_labels: state.taskLabels ?? [],
    tasks: state.tasks ?? [],
  };
}

export function deserializeBackup(raw: unknown): BackupFile {
  if (typeof raw !== "object" || raw === null) {
    throw new Error("Invalid backup file: not an object");
  }
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1) {
    throw new Error(`Unsupported backup version: ${obj.version}`);
  }
  if (!Array.isArray(obj.service_types) || !Array.isArray(obj.time_entries)) {
    throw new Error("Invalid backup file: missing data arrays");
  }
  if (Object.prototype.hasOwnProperty.call(obj, "goals") && !Array.isArray(obj.goals)) {
    throw new Error("Invalid backup file: goals must be an array");
  }
  if (Object.prototype.hasOwnProperty.call(obj, "interested_people") && !Array.isArray(obj.interested_people)) {
    throw new Error("Invalid backup file: interested_people must be an array");
  }
  if (Object.prototype.hasOwnProperty.call(obj, "task_lists") && obj.task_lists != null && !Array.isArray(obj.task_lists)) {
    throw new Error("Invalid backup file: task_lists must be an array");
  }
  if (Object.prototype.hasOwnProperty.call(obj, "task_labels") && obj.task_labels != null && !Array.isArray(obj.task_labels)) {
    throw new Error("Invalid backup file: task_labels must be an array");
  }
  if (Object.prototype.hasOwnProperty.call(obj, "tasks") && obj.tasks != null && !Array.isArray(obj.tasks)) {
    throw new Error("Invalid backup file: tasks must be an array");
  }
  return obj as unknown as BackupFile;
}
