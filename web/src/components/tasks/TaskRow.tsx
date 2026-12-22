"use client";

import { cn } from "@/lib/utils";
import { useT, shortDate } from "@/lib/i18n";
import type { Language } from "@/types/data";
import { useStore } from "@/lib/store";
import type { Task, TaskLabel, TaskList } from "@/types/tasks";
import TaskCheckbox, { useTaskCompletion } from "@/components/tasks/TaskCheckbox";

export type TaskDueStatus = "overdue" | "today" | "tomorrow" | "future" | "none";

export function localDateKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function addDaysToKey(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  date.setDate(date.getDate() + days);
  return localDateKey(date);
}

export function dateKeyToDate(dateKey: string): Date | null {
  const [year, month, day] = dateKey.split("-").map(Number);
  if (!year || !month || !day) return null;
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Formats a stored local `HH:MM` task time as 12-hour (e.g. 9:00 PM). */
export function formatTaskTime(
  time: string | null | undefined,
  language: Language
): string | null {
  if (!time) return null;
  const match = /^(\d{1,2}):(\d{2})/.exec(time);
  if (!match) return time;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (
    !Number.isFinite(hours) ||
    !Number.isFinite(minutes) ||
    hours > 23 ||
    minutes > 59
  ) {
    return time;
  }
  const date = new Date(2000, 0, 1, hours, minutes);
  return new Intl.DateTimeFormat(language === "es" ? "es-ES" : "en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

export function taskDueStatus(dueDate: string | null, todayKey: string): TaskDueStatus {
  if (!dueDate) return "none";
  if (dueDate < todayKey) return "overdue";
  if (dueDate === todayKey) return "today";
  if (dueDate === addDaysToKey(todayKey, 1)) return "tomorrow";
  return "future";
}

export function formatTaskDue(
  dueDate: string | null,
  todayKey: string,
  t: (key: "tasks.overdue" | "tasks.today" | "tasks.tomorrow") => string,
  language: Language,
): string | null {
  if (!dueDate) return null;
  const status = taskDueStatus(dueDate, todayKey);
  if (status === "overdue") return t("tasks.overdue");
  if (status === "today") return t("tasks.today");
  if (status === "tomorrow") return t("tasks.tomorrow");
  const date = dateKeyToDate(dueDate);
  if (!date) return dueDate;
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return sameYear ? shortDate(date, language) : `${shortDate(date, language)} ${date.getFullYear()}`;
}

const DUE_CLASSES: Record<TaskDueStatus, string> = {
  overdue: "text-red-500",
  today: "text-primary",
  tomorrow: "text-amber-500",
  future: "text-slate-400 dark:text-slate-500",
  none: "text-slate-400",
};

interface TaskRowProps {
  task: Task;
  list?: TaskList;
  labels: TaskLabel[];
  subtasks: Task[];
  parentTask?: Task;
  showList?: boolean;
  draggable?: boolean;
  onOpen: () => void;
  onOpenParent?: () => void;
  onDelete: () => void;
  onDragStart?: (event: React.DragEvent<HTMLElement>) => void;
  onDrop?: (event: React.DragEvent<HTMLElement>) => void;
}

export default function TaskRow({
  task,
  list,
  labels,
  subtasks,
  parentTask,
  showList = false,
  draggable = false,
  onOpen,
  onOpenParent,
  onDelete,
  onDragStart,
  onDrop,
}: TaskRowProps) {
  const { t, language } = useT();
  const updateTask = useStore((s) => s.updateTask);
  const { completing, checked, toggle } = useTaskCompletion(task);
  const completedVisual = task.completed || completing;
  const todayKey = localDateKey();
  const due = formatTaskDue(task.due_date, todayKey, t, language);
  const dueTime = formatTaskTime(task.due_time, language);
  const status = taskDueStatus(task.due_date, todayKey);
  const doneSubtasks = subtasks.filter((subtask) => subtask.completed).length;
  const isSubtask = Boolean(parentTask);

  return (
    <div
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen();
        }
      }}
      role="button"
      tabIndex={0}
      aria-label={
        parentTask
          ? `${task.title} — ${t("tasks.subtaskOf")} ${parentTask.title}`
          : task.title
      }
      onDragOver={(event) => {
        if (draggable) event.preventDefault();
      }}
      onDrop={onDrop}
      className={cn(
        "group flex min-h-14 cursor-pointer items-start gap-3 rounded-2xl border border-transparent px-2 py-2.5 transition-colors hover:border-slate-200 hover:bg-surface dark:hover:border-slate-700 dark:hover:bg-slate-800/70 sm:px-3",
        task.completed && "opacity-70",
        completing && "task-row-completing pointer-events-none",
        isSubtask && "ml-1 border-l-2 border-slate-200/80 pl-2 sm:ml-3 dark:border-slate-700/70",
      )}
    >
      {draggable && (
        <span
          draggable
          onDragStart={(event) => {
            event.dataTransfer.setData("text/plain", task.id);
            event.dataTransfer.effectAllowed = "move";
            onDragStart?.(event);
          }}
          onClick={(event) => event.stopPropagation()}
          aria-hidden="true"
          title={t("tasks.reorderHint")}
          className="mt-2 hidden shrink-0 cursor-grab text-slate-300 hover:text-slate-500 active:cursor-grabbing sm:block dark:text-slate-600"
        >
          <span className="material-symbols-outlined text-lg leading-none">drag_indicator</span>
        </span>
      )}

      <TaskCheckbox
        checked={checked}
        celebrating={completing}
        size={isSubtask ? "sm" : "md"}
        ariaLabel={checked ? t("tasks.incompleteTask") : t("tasks.completeTask")}
        onClick={toggle}
        className={isSubtask ? "mt-4" : "mt-0.5"}
      />

      <div className="min-w-0 flex-1">
        {parentTask && (
          <div className="mb-0.5 flex min-w-0 items-center gap-1 text-[11px] font-semibold text-slate-400">
            <span className="material-symbols-outlined shrink-0 text-sm leading-none text-slate-300 dark:text-slate-500">
              subdirectory_arrow_right
            </span>
            <span className="shrink-0">{t("tasks.subtaskOf")}</span>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onOpenParent?.();
              }}
              disabled={!onOpenParent}
              aria-label={`${t("tasks.openParent")}: ${parentTask.title}`}
              title={parentTask.title}
              className="min-w-0 truncate rounded text-left font-bold text-slate-500 underline-offset-2 transition-colors hover:text-primary hover:underline focus-visible:text-primary dark:text-slate-400"
            >
              {parentTask.title || t("tasks.newTask")}
            </button>
          </div>
        )}

        <div className="flex items-start gap-2">
          <p
            className={cn(
              "min-w-0 flex-1 break-words text-sm font-semibold leading-snug text-slate-700 dark:text-slate-200",
              completedVisual && "line-through",
            )}
          >
            {task.title || t("tasks.newTask")}
          </p>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              updateTask(task.id, { starred: !task.starred });
            }}
            aria-label={task.starred ? t("tasks.unstar") : t("tasks.star")}
            aria-pressed={task.starred}
            className={cn(
              "flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-slate-100 dark:hover:bg-slate-700",
              task.starred ? "text-amber-500" : "text-slate-300 dark:text-slate-600",
            )}
          >
            <span
              className="material-symbols-outlined text-lg leading-none"
              style={task.starred ? { fontVariationSettings: "'FILL' 1" } : undefined}
            >
              star
            </span>
          </button>
        </div>

        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
          {due && (
            <span className={cn("inline-flex items-center gap-1 text-xs font-semibold", DUE_CLASSES[status])}>
              <span className="material-symbols-outlined text-sm leading-none">
                {status === "overdue" ? "error" : "schedule"}
              </span>
              {due}
              {dueTime && <span className="font-medium">· {dueTime}</span>}
            </span>
          )}
          {showList && list && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-400">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: list.color }}
              />
              {list.name || t("tasks.defaultListName")}
            </span>
          )}
          {task.recurrence !== "none" && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-400" title={t("tasks.recurringBadge")}>
              <span className="material-symbols-outlined text-sm leading-none">repeat</span>
            </span>
          )}
          {subtasks.length > 0 && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-400">
              <span className="material-symbols-outlined text-sm leading-none">account_tree</span>
              {t("tasks.subtaskProgress")
                .replace("{done}", String(doneSubtasks))
                .replace("{total}", String(subtasks.length))}
            </span>
          )}
          {labels.map((label) => (
            <span
              key={label.id}
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
              style={{ backgroundColor: `${label.color}22`, color: label.color }}
            >
              {label.name || t("tasks.untitledLabel")}
            </span>
          ))}
        </div>
      </div>

      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onDelete();
        }}
        aria-label={t("tasks.deleteTask")}
        className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-red-50 hover:text-red-500 lg:opacity-0 lg:group-hover:opacity-100 focus-visible:opacity-100 dark:hover:bg-red-500/10"
      >
        <span className="material-symbols-outlined text-lg leading-none">delete</span>
      </button>
    </div>
  );
}
