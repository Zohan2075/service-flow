"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useT } from "@/lib/i18n";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import type { Task, TaskLabel } from "@/types/tasks";
import TaskRow, {
  addDaysToKey,
  localDateKey,
  taskDueStatus,
} from "@/components/tasks/TaskRow";
import TaskDetail from "@/components/tasks/TaskDetail";
import TaskEditorDialog from "@/components/tasks/TaskEditorDialog";
import TaskManageDialog from "@/components/tasks/TaskManageDialog";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import SyncStatusInline from "@/components/SyncStatusInline";
import { SPRING_SNAPPY, SPRING_SOFT } from "@/components/ui/motion";

type TaskView = "all" | "today" | "upcoming" | "starred" | "completed";

type EditorState = { kind: "list" | "label"; itemId: string | null } | null;

const VIEW_OPTIONS = [
  { id: "all", icon: "inbox", labelKey: "tasks.all" },
  { id: "today", icon: "today", labelKey: "tasks.today" },
  { id: "upcoming", icon: "date_range", labelKey: "tasks.upcoming" },
  { id: "starred", icon: "star", labelKey: "tasks.starred" },
  { id: "completed", icon: "task_alt", labelKey: "tasks.completed" },
] as const;

const GROUP_ORDER = ["overdue", "today", "tomorrow", "upcoming", "none"] as const;

const GROUP_LABEL_KEYS = {
  overdue: "tasks.groupOverdue",
  today: "tasks.groupToday",
  tomorrow: "tasks.groupTomorrow",
  upcoming: "tasks.groupUpcoming",
  none: "tasks.groupNoDate",
  completed: "tasks.groupCompleted",
} as const;

interface TaskGroup {
  key: string;
  label: string | null;
  tasks: Task[];
}

export default function TasksPage() {
  const { t } = useT();
  const taskLists = useStore((s) => s.taskLists);
  const taskLabels = useStore((s) => s.taskLabels);
  const tasks = useStore((s) => s.tasks);
  const ensureTaskDefaults = useStore((s) => s.ensureTaskDefaults);
  const addTask = useStore((s) => s.addTask);
  const deleteTask = useStore((s) => s.deleteTask);
  const deleteTaskList = useStore((s) => s.deleteTaskList);
  const deleteTaskLabel = useStore((s) => s.deleteTaskLabel);
  const restoreTasks = useStore((s) => s.restoreTasks);
  const reorderTasks = useStore((s) => s.reorderTasks);

  useEffect(() => {
    if (taskLists.length === 0) ensureTaskDefaults();
  }, [ensureTaskDefaults, taskLists.length]);

  const [view, setView] = useState<TaskView>("all");
  const [selectedListId, setSelectedListId] = useState<string | null>(null);
  const [selectedLabelId, setSelectedLabelId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [detailTaskId, setDetailTaskId] = useState<string | null>(null);
  const [editor, setEditor] = useState<EditorState>(null);
  const [manageOpen, setManageOpen] = useState(false);
  const [pendingListDelete, setPendingListDelete] = useState<string | null>(null);
  const [pendingLabelDelete, setPendingLabelDelete] = useState<string | null>(null);
  const [quickTitle, setQuickTitle] = useState("");
  const [quickAddFocused, setQuickAddFocused] = useState(false);
  const [recentTaskIds, setRecentTaskIds] = useState<Set<string>>(() => new Set());
  const [undoTasks, setUndoTasks] = useState<Task[] | null>(null);
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recentTaskTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const todayKey = localDateKey();
  const tomorrowKey = addDaysToKey(todayKey, 1);

  // Drop stale selections (e.g. after a list/label was deleted on another device).
  useEffect(() => {
    if (selectedListId && !taskLists.some((list) => list.id === selectedListId)) {
      setSelectedListId(null);
    }
  }, [taskLists, selectedListId]);

  useEffect(() => {
    if (selectedLabelId && !taskLabels.some((label) => label.id === selectedLabelId)) {
      setSelectedLabelId(null);
    }
  }, [taskLabels, selectedLabelId]);

  useEffect(() => {
    const recentTimers = recentTaskTimersRef.current;
    return () => {
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
      recentTimers.forEach((timer) => clearTimeout(timer));
      recentTimers.clear();
    };
  }, []);

  const markTaskAdded = useCallback((id: string) => {
    setRecentTaskIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    const existing = recentTaskTimersRef.current.get(id);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      recentTaskTimersRef.current.delete(id);
      setRecentTaskIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }, 1800);
    recentTaskTimersRef.current.set(id, timer);
  }, []);

  const showUndo = useCallback((removed: Task[]) => {
    if (removed.length === 0) return;
    setUndoTasks(removed);
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    undoTimerRef.current = setTimeout(() => setUndoTasks(null), 6000);
  }, []);

  const handleUndo = () => {
    if (!undoTasks) return;
    restoreTasks(undoTasks);
    setUndoTasks(null);
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
  };

  const handleDeleteTask = useCallback(
    (task: Task) => {
      const removed = deleteTask(task.id);
      showUndo(removed);
      setDetailTaskId((current) => (current === task.id ? null : current));
    },
    [deleteTask, showUndo],
  );

  const topLevelTasks = useMemo(() => tasks.filter((task) => !task.parent_id), [tasks]);

  const subtasksByParent = useMemo(() => {
    const map = new Map<string, Task[]>();
    tasks.forEach((task) => {
      if (!task.parent_id) return;
      const group = map.get(task.parent_id) ?? [];
      group.push(task);
      map.set(task.parent_id, group);
    });
    map.forEach((group) => group.sort((a, b) => a.sort_order - b.sort_order));
    return map;
  }, [tasks]);

  const labelsById = useMemo(
    () => new Map(taskLabels.map((label) => [label.id, label])),
    [taskLabels],
  );

  const listsById = useMemo(
    () => new Map(taskLists.map((list) => [list.id, list])),
    [taskLists],
  );

  const tasksById = useMemo(
    () => new Map(tasks.map((task) => [task.id, task])),
    [tasks],
  );

  const counts = useMemo(() => {
    const allOpen = tasks.filter((task) => !task.completed);
    const topOpen = topLevelTasks.filter((task) => !task.completed);
    const listCounts = new Map<string, number>();
    const labelCounts = new Map<string, number>();
    // List/label badges describe the list overview (top-level tasks only).
    topOpen.forEach((task) => {
      listCounts.set(task.list_id, (listCounts.get(task.list_id) ?? 0) + 1);
      task.label_ids.forEach((labelId) => {
        labelCounts.set(labelId, (labelCounts.get(labelId) ?? 0) + 1);
      });
    });
    return {
      all: topOpen.length,
      // Smart views surface scheduled/important subtasks too.
      today: allOpen.filter((task) => task.due_date !== null && task.due_date <= todayKey).length,
      upcoming: allOpen.filter((task) => task.due_date !== null && task.due_date > todayKey).length,
      starred: allOpen.filter((task) => task.starred).length,
      completed: tasks.filter((task) => task.completed).length,
      listCounts,
      labelCounts,
    };
  }, [tasks, topLevelTasks, todayKey]);

  const scopedTasks = useMemo(() => {
    const query = search.trim().toLowerCase();
    // "All tasks" and each list stay top-level; smart views include subtasks
    // so scheduled subtasks are not invisible outside their parent.
    const candidates = view === "all" ? topLevelTasks : tasks;
    return candidates.filter((task) => {
      if (selectedListId && task.list_id !== selectedListId) return false;
      if (selectedLabelId && !task.label_ids.includes(selectedLabelId)) return false;
      if (query) {
        const haystack = `${task.title} ${task.notes ?? ""}`.toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      switch (view) {
        case "today":
          return !task.completed && task.due_date !== null && task.due_date <= todayKey;
        case "upcoming":
          return !task.completed && task.due_date !== null && task.due_date > todayKey;
        case "starred":
          return !task.completed && task.starred;
        case "completed":
          return task.completed;
        default:
          return !task.completed;
      }
    });
  }, [tasks, topLevelTasks, selectedListId, selectedLabelId, search, view, todayKey]);

  const groups = useMemo<TaskGroup[]>(() => {
    if (view === "completed") {
      return [
        {
          key: "completed",
          label: null,
          tasks: [...scopedTasks].sort((a, b) =>
            (b.completed_at ?? b.updated_at).localeCompare(a.completed_at ?? a.updated_at),
          ),
        },
      ];
    }

    // A specific list keeps Google Tasks-style manual ordering.
    if (selectedListId && view === "all") {
      return [
        {
          key: "manual",
          label: null,
          tasks: [...scopedTasks].sort(
            (a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at),
          ),
        },
      ];
    }

    const buckets = new Map<string, Task[]>();
    scopedTasks.forEach((task) => {
      const status = taskDueStatus(task.due_date, todayKey);
      const key =
        status === "future"
          ? task.due_date === tomorrowKey
            ? "tomorrow"
            : "upcoming"
          : status;
      const bucket = buckets.get(key) ?? [];
      bucket.push(task);
      buckets.set(key, bucket);
    });

    const order = view === "today"
      ? ["overdue", "today"]
      : view === "upcoming"
        ? ["tomorrow", "upcoming"]
        : [...GROUP_ORDER];

    return order
      .map((key) => ({
        key,
        label: t(GROUP_LABEL_KEYS[key as keyof typeof GROUP_LABEL_KEYS]),
        tasks: (buckets.get(key) ?? []).sort(
          (a, b) =>
            (a.due_date ?? "9999-12-31").localeCompare(b.due_date ?? "9999-12-31") ||
            a.sort_order - b.sort_order,
        ),
      }))
      .filter((group) => group.tasks.length > 0);
  }, [scopedTasks, selectedListId, view, todayKey, tomorrowKey, t]);

  const activeList = selectedListId ? listsById.get(selectedListId) ?? null : null;
  const activeLabel = selectedLabelId ? labelsById.get(selectedLabelId) ?? null : null;
  const activeView = VIEW_OPTIONS.find((option) => option.id === view) ?? VIEW_OPTIONS[0];
  const headerTitle = activeList
    ? activeList.name || t("tasks.defaultListName")
    : t(activeView.labelKey);

  const countLabel =
    scopedTasks.length === 1
      ? t("tasks.taskCountOne")
      : t("tasks.taskCount").replace("{count}", String(scopedTasks.length));

  const canReorder =
    Boolean(selectedListId) && view === "all" && !search.trim() && !selectedLabelId;

  const handleDrop = (targetId: string) => {
    if (!dragTaskId || dragTaskId === targetId) {
      setDragTaskId(null);
      return;
    }
    const ordered = groups[0]?.tasks.map((task) => task.id) ?? [];
    const from = ordered.indexOf(dragTaskId);
    const to = ordered.indexOf(targetId);
    setDragTaskId(null);
    if (from < 0 || to < 0) return;
    const next = [...ordered];
    next.splice(from, 1);
    next.splice(to, 0, dragTaskId);
    reorderTasks(next);
  };

  const handleQuickAdd = () => {
    const title = quickTitle.trim();
    if (!title) return;
    let listId = selectedListId;
    if (!listId) {
      listId = taskLists.find((list) => list.is_default)?.id ?? taskLists[0]?.id ?? null;
    }
    if (!listId) listId = ensureTaskDefaults();
    const addedId = addTask({
      list_id: listId,
      title,
      due_date: view === "today" ? todayKey : view === "upcoming" ? tomorrowKey : null,
      starred: view === "starred" ? true : undefined,
      label_ids: selectedLabelId ? [selectedLabelId] : [],
    });
    setQuickTitle("");
    markTaskAdded(addedId);
  };

  const selectList = (listId: string) => {
    setSelectedListId(listId);
    setView("all");
  };

  const selectView = (next: TaskView) => {
    setSelectedListId(null);
    setView(next);
  };

  const emptyState = search.trim() || selectedLabelId
    ? { icon: "search_off", title: t("tasks.noResults"), hint: t("tasks.noResultsHint") }
    : view === "today"
      ? { icon: "wb_sunny", title: t("tasks.todayEmpty"), hint: t("tasks.todayEmptyHint") }
      : view === "completed"
        ? { icon: "task_alt", title: t("tasks.completedEmpty"), hint: t("tasks.completedEmptyHint") }
        : { icon: "checklist", title: t("tasks.noTasks"), hint: t("tasks.noTasksHint") };

  const pendingListTaskCount = pendingListDelete
    ? tasks.filter((task) => task.list_id === pendingListDelete).length
    : 0;

  const renderTaskRow = (task: Task) => {
    const parentTask = task.parent_id ? tasksById.get(task.parent_id) : undefined;
    const justAdded = recentTaskIds.has(task.id);
    return (
      <motion.div
        key={task.id}
        initial={justAdded ? { opacity: 0, y: -10, scale: 0.985 } : false}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={SPRING_SOFT}
        className="relative"
      >
        <TaskRow
          task={task}
          list={listsById.get(task.list_id)}
          labels={task.label_ids
            .map((labelId) => labelsById.get(labelId))
            .filter((label): label is TaskLabel => Boolean(label))}
          subtasks={subtasksByParent.get(task.id) ?? []}
          parentTask={parentTask}
          showList={!selectedListId}
          draggable={canReorder}
          onOpen={() => setDetailTaskId(task.id)}
          onOpenParent={parentTask ? () => setDetailTaskId(parentTask.id) : undefined}
          onDelete={() => handleDeleteTask(task)}
          onDragStart={() => setDragTaskId(task.id)}
          onDrop={() => handleDrop(task.id)}
        />
        {justAdded && (
          <motion.span
            aria-hidden="true"
            data-task-added-highlight="true"
            className="pointer-events-none absolute inset-0 z-10 rounded-2xl bg-primary/15 dark:bg-primary/25"
            initial={{ opacity: 0.95 }}
            animate={{ opacity: 0 }}
            transition={{ duration: 1.25, ease: "easeOut", delay: 0.1 }}
          />
        )}
      </motion.div>
    );
  };

  const quickCanAdd = quickTitle.trim() !== "";

  return (
    <div className="flex h-full min-h-0 overflow-hidden">
      {/* Desktop sidebar: views, lists, labels */}
      <aside className="hidden w-64 shrink-0 flex-col overflow-y-auto border-r border-slate-200 bg-surface px-3 py-5 lg:flex dark:border-slate-800">
        <div className="px-3">
          <h1 className="text-xl font-extrabold text-slate-800 dark:text-slate-100">
            {t("nav.tasks")}
          </h1>
          <p className="mt-0.5 text-xs font-medium text-slate-400">{t("tasks.subtitle")}</p>
        </div>

        <nav className="mt-4 space-y-0.5" aria-label={t("tasks.views")}>
          {VIEW_OPTIONS.map((option) => {
            const active = !selectedListId && view === option.id;
            const count = counts[option.id];
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => selectView(option.id)}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-semibold transition-colors",
                  active
                    ? "bg-primary/10 text-primary"
                    : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800",
                )}
              >
                <span className="material-symbols-outlined text-xl leading-none">{option.icon}</span>
                <span className="min-w-0 flex-1 truncate">{t(option.labelKey)}</span>
                {count > 0 && (
                  <span className={cn("text-xs font-bold", active ? "text-primary" : "text-slate-400")}>
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="mt-5 flex items-center justify-between px-3">
          <h2 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
            {t("tasks.lists")}
          </h2>
          <button
            type="button"
            onClick={() => setEditor({ kind: "list", itemId: null })}
            aria-label={t("tasks.newList")}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-primary dark:hover:bg-slate-800"
          >
            <span className="material-symbols-outlined text-lg leading-none">add</span>
          </button>
        </div>

        <div className="mt-1 space-y-0.5">
          {taskLists
            .slice()
            .sort((a, b) => a.sort_order - b.sort_order)
            .map((list) => {
              const active = selectedListId === list.id;
              return (
                <div key={list.id} className="group/list flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => selectList(list.id)}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-semibold transition-colors",
                      active
                        ? "bg-primary/10 text-primary"
                        : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800",
                    )}
                  >
                    <span
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
                      style={{ backgroundColor: `${list.color}22`, color: list.color }}
                    >
                      <span className="material-symbols-outlined text-sm leading-none">
                        {list.icon || "checklist"}
                      </span>
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {list.name || t("tasks.defaultListName")}
                    </span>
                    <span className="text-xs font-bold text-slate-400">
                      {counts.listCounts.get(list.id) ?? 0}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditor({ kind: "list", itemId: list.id })}
                    aria-label={t("tasks.editList")}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 opacity-0 transition-opacity hover:bg-slate-100 hover:text-primary group-hover/list:opacity-100 focus-visible:opacity-100 dark:hover:bg-slate-800"
                  >
                    <span className="material-symbols-outlined text-base leading-none">edit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingListDelete(list.id)}
                    aria-label={t("tasks.deleteList")}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 opacity-0 transition-opacity hover:bg-red-50 hover:text-red-500 group-hover/list:opacity-100 focus-visible:opacity-100 dark:hover:bg-red-500/10"
                  >
                    <span className="material-symbols-outlined text-base leading-none">delete</span>
                  </button>
                </div>
              );
            })}
        </div>

        <div className="mt-5 flex items-center justify-between px-3">
          <h2 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
            {t("tasks.labelsSection")}
          </h2>
          <button
            type="button"
            onClick={() => setEditor({ kind: "label", itemId: null })}
            aria-label={t("tasks.newLabel")}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-primary dark:hover:bg-slate-800"
          >
            <span className="material-symbols-outlined text-lg leading-none">add</span>
          </button>
        </div>

        <div className="mt-1 space-y-0.5">
          {taskLabels.length === 0 && (
            <p className="px-3 py-1 text-xs text-slate-400">{t("tasks.filterByLabel")}</p>
          )}
          {taskLabels
            .slice()
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((label) => {
              const active = selectedLabelId === label.id;
              return (
                <div key={label.id} className="group/label flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setSelectedLabelId(active ? null : label.id)}
                    aria-pressed={active}
                    className={cn(
                      "flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-semibold transition-colors",
                      active
                        ? "bg-primary/10 text-primary"
                        : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800",
                    )}
                  >
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: label.color }}
                    />
                    <span className="min-w-0 flex-1 truncate">
                      {label.name || t("tasks.untitledLabel")}
                    </span>
                    <span className="text-xs font-bold text-slate-400">
                      {counts.labelCounts.get(label.id) ?? 0}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditor({ kind: "label", itemId: label.id })}
                    aria-label={t("tasks.editLabel")}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 opacity-0 transition-opacity hover:bg-slate-100 hover:text-primary group-hover/label:opacity-100 focus-visible:opacity-100 dark:hover:bg-slate-800"
                  >
                    <span className="material-symbols-outlined text-base leading-none">edit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingLabelDelete(label.id)}
                    aria-label={t("tasks.deleteLabel")}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 opacity-0 transition-opacity hover:bg-red-50 hover:text-red-500 group-hover/label:opacity-100 focus-visible:opacity-100 dark:hover:bg-red-500/10"
                  >
                    <span className="material-symbols-outlined text-base leading-none">delete</span>
                  </button>
                </div>
              );
            })}
        </div>
      </aside>

      {/* Main panel */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="shrink-0 border-b border-slate-100 bg-canvas/80 px-4 pb-3 pt-4 backdrop-blur-md sm:px-6 lg:px-8 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-2xl font-extrabold text-slate-800 dark:text-slate-100">
                  {headerTitle}
                </h1>
                {activeLabel && (
                  <button
                    type="button"
                    onClick={() => setSelectedLabelId(null)}
                    className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-bold"
                    style={{ backgroundColor: `${activeLabel.color}22`, color: activeLabel.color }}
                  >
                    {activeLabel.name || t("tasks.untitledLabel")}
                    <span className="material-symbols-outlined text-sm leading-none">close</span>
                  </button>
                )}
              </div>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium text-slate-400">
                <span>
                  {countLabel}
                  {activeList && ` · ${t("tasks.list")}`}
                </span>
                <SyncStatusInline />
              </p>
            </div>

            <button
              type="button"
              onClick={() => setManageOpen(true)}
              aria-label={t("tasks.manage")}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-400 transition-colors hover:bg-slate-100 hover:text-primary lg:hidden dark:hover:bg-slate-800"
            >
              <span className="material-symbols-outlined text-xl leading-none">tune</span>
            </button>

            <div className="relative w-full sm:w-72">
              <span className="material-symbols-outlined pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-lg text-slate-400">
                search
              </span>
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t("tasks.searchPlaceholder")}
                aria-label={t("tasks.searchPlaceholder")}
                className="min-h-10 w-full rounded-xl border border-slate-200 bg-surface pl-9 pr-3 text-sm font-medium text-slate-700 outline-none transition-colors placeholder:text-slate-400 focus:border-primary dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              />
            </div>
          </div>

          {/* Mobile chips: views, lists, labels */}
          <div className="mt-3 space-y-2 lg:hidden">
            <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6">
              {VIEW_OPTIONS.map((option) => {
                const active = !selectedListId && view === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => selectView(option.id)}
                    aria-pressed={active}
                    className={cn(
                      "inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition-colors",
                      active
                        ? "border-primary bg-primary/10 text-primary"
                        : "border-slate-200 text-slate-500 dark:border-slate-700 dark:text-slate-400",
                    )}
                  >
                    <span className="material-symbols-outlined text-base leading-none">{option.icon}</span>
                    {t(option.labelKey)}
                  </button>
                );
              })}
              {taskLists
                .slice()
                .sort((a, b) => a.sort_order - b.sort_order)
                .map((list) => {
                  const active = selectedListId === list.id;
                  return (
                    <button
                      key={list.id}
                      type="button"
                      onClick={() => selectList(list.id)}
                      aria-pressed={active}
                      className={cn(
                        "inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition-colors",
                        active
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-slate-200 text-slate-500 dark:border-slate-700 dark:text-slate-400",
                      )}
                    >
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: list.color }}
                      />
                      {list.name || t("tasks.defaultListName")}
                    </button>
                  );
                })}
            </div>
            {taskLabels.length > 0 && (
              <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6">
                {taskLabels
                  .slice()
                  .sort((a, b) => a.name.localeCompare(b.name))
                  .map((label) => {
                    const active = selectedLabelId === label.id;
                    return (
                      <button
                        key={label.id}
                        type="button"
                        onClick={() => setSelectedLabelId(active ? null : label.id)}
                        aria-pressed={active}
                        className={cn(
                          "inline-flex min-h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-bold transition-colors",
                          active ? "text-white" : "",
                        )}
                        style={
                          active
                            ? { backgroundColor: label.color }
                            : { backgroundColor: `${label.color}1f`, color: label.color }
                        }
                      >
                        {label.name || t("tasks.untitledLabel")}
                      </button>
                    );
                  })}
              </div>
            )}
          </div>
        </header>

        <div className="flex-1 overflow-y-auto px-4 pb-28 pt-4 sm:px-6 lg:px-8 lg:pb-10">
          {view !== "completed" && (
            <div
              onFocus={() => setQuickAddFocused(true)}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setQuickAddFocused(false);
                }
              }}
              className="group relative flex items-center gap-2 rounded-2xl border border-slate-200 bg-surface px-3 py-1.5 shadow-card transition-[border-color,box-shadow] duration-200 ease-out hover:border-slate-300 focus-within:border-primary/60 focus-within:shadow-card-hover focus-within:ring-4 focus-within:ring-primary/10 dark:border-slate-700 dark:hover:border-slate-600 dark:focus-within:border-primary/70 dark:focus-within:ring-primary/20"
            >
              <motion.span
                aria-hidden="true"
                animate={{ scale: quickAddFocused ? 1.12 : 1 }}
                transition={SPRING_SNAPPY}
                style={{ fontVariationSettings: quickAddFocused ? "'FILL' 1" : "'FILL' 0" }}
                className="material-symbols-outlined text-xl leading-none text-primary"
              >
                add_circle
              </motion.span>
              <input
                value={quickTitle}
                onChange={(event) => setQuickTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    handleQuickAdd();
                  }
                }}
                enterKeyHint="done"
                placeholder={t("tasks.quickAddPlaceholder")}
                aria-label={t("tasks.addTask")}
                className="min-h-10 min-w-0 flex-1 bg-transparent text-sm font-medium text-slate-700 outline-none focus-visible:outline-none placeholder:text-slate-400 dark:text-slate-200"
              />
              <motion.button
                type="button"
                onClick={handleQuickAdd}
                disabled={!quickCanAdd}
                animate={{ scale: quickCanAdd ? 1 : 0.94, opacity: quickCanAdd ? 1 : 0.45 }}
                whileHover={quickCanAdd ? { scale: 1.03 } : undefined}
                whileTap={quickCanAdd ? { scale: 0.95 } : undefined}
                transition={SPRING_SNAPPY}
                className="min-h-9 shrink-0 rounded-xl bg-primary px-3 text-xs font-bold text-white shadow-sm transition-colors hover:bg-primary/90"
              >
                {t("tasks.addTask")}
              </motion.button>
            </div>
          )}

          {scopedTasks.length === 0 ? (
            <div className="mt-16 flex flex-col items-center justify-center px-4 text-center">
              <span className="flex h-16 w-16 items-center justify-center rounded-3xl bg-primary/10 text-primary">
                <span className="material-symbols-outlined text-3xl leading-none">{emptyState.icon}</span>
              </span>
              <p className="mt-4 text-base font-bold text-slate-700 dark:text-slate-200">
                {emptyState.title}
              </p>
              <p className="mt-1 max-w-xs text-sm text-slate-400">{emptyState.hint}</p>
            </div>
          ) : (
            <div className="mt-3">
              {groups.map((group) => (
                <section key={group.key} className="mb-4 last:mb-0">
                  {group.label && (
                    <h2 className="mb-1 px-2 text-xs font-extrabold uppercase tracking-wider text-slate-400">
                      {group.label}
                      <span className="ml-1.5 font-bold text-slate-300 dark:text-slate-600">
                        {group.tasks.length}
                      </span>
                    </h2>
                  )}
                  <div className="space-y-0.5">
                    {group.tasks.map(renderTaskRow)}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      </div>

      <TaskDetail
        taskId={detailTaskId}
        onClose={() => setDetailTaskId(null)}
        onOpenTask={setDetailTaskId}
        onDelete={handleDeleteTask}
      />

      {editor && (
        <TaskEditorDialog
          key={`${editor.kind}:${editor.itemId ?? "new"}`}
          kind={editor.kind}
          itemId={editor.itemId}
          onClose={() => setEditor(null)}
        />
      )}

      <TaskManageDialog
        open={manageOpen}
        onClose={() => setManageOpen(false)}
        onCreateList={() => setEditor({ kind: "list", itemId: null })}
        onEditList={(listId) => setEditor({ kind: "list", itemId: listId })}
        onDeleteList={(listId) => {
          setManageOpen(false);
          setPendingListDelete(listId);
        }}
        onCreateLabel={() => setEditor({ kind: "label", itemId: null })}
        onEditLabel={(labelId) => setEditor({ kind: "label", itemId: labelId })}
        onDeleteLabel={(labelId) => {
          setManageOpen(false);
          setPendingLabelDelete(labelId);
        }}
      />

      <ConfirmDialog
        open={pendingListDelete !== null}
        title={t("tasks.deleteList")}
        message={`${t("tasks.deleteListQuestion")} ${t("tasks.deleteListHint").replace(
          "{count}",
          String(pendingListTaskCount),
        )}`}
        confirmLabel={t("tasks.deleteList")}
        cancelLabel={t("tasks.cancel")}
        onCancel={() => setPendingListDelete(null)}
        onConfirm={() => {
          if (pendingListDelete) {
            if (selectedListId === pendingListDelete) setSelectedListId(null);
            deleteTaskList(pendingListDelete);
          }
          setPendingListDelete(null);
        }}
      />

      <ConfirmDialog
        open={pendingLabelDelete !== null}
        title={t("tasks.deleteLabel")}
        message={t("tasks.deleteLabelQuestion")}
        confirmLabel={t("tasks.deleteLabel")}
        cancelLabel={t("tasks.cancel")}
        onCancel={() => setPendingLabelDelete(null)}
        onConfirm={() => {
          if (pendingLabelDelete) {
            if (selectedLabelId === pendingLabelDelete) setSelectedLabelId(null);
            deleteTaskLabel(pendingLabelDelete);
          }
          setPendingLabelDelete(null);
        }}
      />

      <AnimatePresence>
        {undoTasks && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={SPRING_SOFT}
            className="fixed bottom-20 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-3 rounded-2xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white shadow-2xl md:bottom-6 dark:bg-slate-700"
            role="status"
          >
            <span>{t("tasks.deleted")}</span>
            <button
              type="button"
              onClick={handleUndo}
              className="rounded-xl bg-white/15 px-2.5 py-1 text-xs font-bold text-white transition-colors hover:bg-white/25"
            >
              {t("tasks.undo")}
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
