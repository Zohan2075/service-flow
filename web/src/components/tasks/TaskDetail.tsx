"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { cn } from "@/lib/utils";
import { useT, dateTimeString } from "@/lib/i18n";
import { useStore } from "@/lib/store";
import { useStandaloneOrTouch } from "@/lib/pwa";
import type { Task, TaskRecurrence } from "@/types/tasks";
import TaskCheckbox, { useTaskCompletion } from "@/components/tasks/TaskCheckbox";
import { EASE_OUT, SPRING_SOFT } from "@/components/ui/motion";

interface TaskDetailProps {
  taskId: string | null;
  onClose: () => void;
  onOpenTask: (taskId: string) => void;
  onDelete: (task: Task) => void;
}

const RECURRENCE_OPTIONS: { value: TaskRecurrence; key: "tasks.recurrenceNone" | "tasks.recurrenceDaily" | "tasks.recurrenceWeekly" | "tasks.recurrenceMonthly" }[] = [
  { value: "none", key: "tasks.recurrenceNone" },
  { value: "daily", key: "tasks.recurrenceDaily" },
  { value: "weekly", key: "tasks.recurrenceWeekly" },
  { value: "monthly", key: "tasks.recurrenceMonthly" },
];

function localTodayDateKey(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export default function TaskDetail({ taskId, onClose, onOpenTask, onDelete }: TaskDetailProps) {
  const { t, language } = useT();
  const tasks = useStore((s) => s.tasks);
  const taskLists = useStore((s) => s.taskLists);
  const taskLabels = useStore((s) => s.taskLabels);
  const updateTask = useStore((s) => s.updateTask);
  const moveTaskToList = useStore((s) => s.moveTaskToList);
  const addSubtask = useStore((s) => s.addSubtask);
  const reorderTasks = useStore((s) => s.reorderTasks);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const task = taskId ? tasks.find((candidate) => candidate.id === taskId) ?? null : null;
  const { completing, checked, toggle } = useTaskCompletion(task);
  const completedVisual = Boolean(task?.completed) || completing;

  const [title, setTitle] = useState(task?.title ?? "");
  const [notes, setNotes] = useState(task?.notes ?? "");
  const [subtaskTitle, setSubtaskTitle] = useState("");
  const [activeSubtaskId, setActiveSubtaskId] = useState<string | null>(null);
  const [overSubtaskId, setOverSubtaskId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const draftsRef = useRef({
    taskId: task?.id ?? null,
    title,
    notes,
  });
  draftsRef.current = {
    taskId: task?.id ?? null,
    title,
    notes,
  };

  useEffect(() => {
    // Safety net for touch/PWA/route changes: flush in-flight drafts on unmount.
    return () => {
      const draft = draftsRef.current;
      if (!draft.taskId) return;
      const current = useStore
        .getState()
        .tasks.find((candidate) => candidate.id === draft.taskId);
      if (!current) return;
      const nextTitle = draft.title.trim();
      if (nextTitle && nextTitle !== current.title) {
        updateTask(draft.taskId, { title: nextTitle });
      }
      const nextNotes = draft.notes.trim() === "" ? null : draft.notes;
      if (nextNotes !== current.notes) {
        updateTask(draft.taskId, { notes: nextNotes });
      }
    };
  }, [updateTask]);

  useEffect(() => {
    setTitle(task?.title ?? "");
    setNotes(task?.notes ?? "");
    setSubtaskTitle("");
    setActiveSubtaskId(null);
    setOverSubtaskId(null);
    // Reset drafts only when switching tasks; store edits while typing are intentional.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task?.id]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [task?.id]);

  const commitDrafts = useCallback(() => {
    if (!task) return;
    const nextTitle = title.trim();
    if (nextTitle && nextTitle !== task.title) {
      updateTask(task.id, { title: nextTitle });
    }
    const nextNotes = notes.trim() === "" ? null : notes;
    if (nextNotes !== task.notes) {
      updateTask(task.id, { notes: nextNotes });
    }
  }, [task, title, notes, updateTask]);

  useEffect(() => {
    if (!taskId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Commit drafts before unmounting so an Escape close doesn't lose edits.
      commitDrafts();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [taskId, commitDrafts, onClose]);

  const subtasks = useMemo(() => {
    if (!task) return [];
    return tasks
      .filter((candidate) => candidate.parent_id === task.id)
      .sort((a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at));
  }, [tasks, task]);
  const activeSubtaskIndex = activeSubtaskId
    ? subtasks.findIndex((subtask) => subtask.id === activeSubtaskId)
    : -1;

  const list = task ? taskLists.find((candidate) => candidate.id === task.list_id) : null;
  const parentTask = task?.parent_id
    ? tasks.find((candidate) => candidate.id === task.parent_id) ?? null
    : null;

  const commitTitle = () => {
    if (!task) return;
    const next = title.trim();
    if (next === "") {
      setTitle(task.title);
      return;
    }
    if (next !== task.title) updateTask(task.id, { title: next });
  };

  const commitNotes = () => {
    if (!task) return;
    const next = notes.trim() === "" ? null : notes;
    if (next !== task.notes) updateTask(task.id, { notes: next });
  };

  const handleAddSubtask = () => {
    if (!task) return;
    const next = subtaskTitle.trim();
    if (!next) return;
    addSubtask(task.id, next);
    setSubtaskTitle("");
  };

  const handleOpenTask = (nextTaskId: string) => {
    // Save any in-flight title/notes edits before switching tasks.
    commitDrafts();
    onOpenTask(nextTaskId);
  };

  const handleBackToParent = () => {
    if (!parentTask) return;
    handleOpenTask(parentTask.id);
  };

  const handleClose = () => {
    commitDrafts();
    onClose();
  };

  const handleDelete = () => {
    if (!task) return;
    onDelete(task);
    onClose();
  };

  const handleSubtaskDragStart = (event: DragStartEvent) => {
    setActiveSubtaskId(String(event.active.id));
    setOverSubtaskId(null);
  };

  const handleSubtaskDragOver = (event: DragOverEvent) => {
    setOverSubtaskId(event.over ? String(event.over.id) : null);
  };

  const clearSubtaskDrag = () => {
    setActiveSubtaskId(null);
    setOverSubtaskId(null);
  };

  const handleSubtaskDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    clearSubtaskDrag();
    if (!over || active.id === over.id) return;
    const oldIndex = subtasks.findIndex((subtask) => subtask.id === active.id);
    const newIndex = subtasks.findIndex((subtask) => subtask.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    reorderTasks(arrayMove(subtasks, oldIndex, newIndex).map((subtask) => subtask.id));
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {task && (
        <motion.div
          className="fixed inset-0 z-[70] flex items-end justify-center lg:items-stretch lg:justify-end"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: EASE_OUT }}
        >
          <button
            type="button"
            aria-label={t("tasks.close")}
            className="absolute inset-0 bg-slate-950/40 backdrop-blur-[2px]"
            onClick={handleClose}
          />
          <motion.section
            role="dialog"
            aria-modal="true"
            aria-label={t("tasks.details")}
            initial={{ y: 32, opacity: 0.6 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            transition={SPRING_SOFT}
            className="relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-slate-200 bg-surface shadow-2xl dark:border-slate-700 lg:h-full lg:max-h-none lg:w-[420px] lg:rounded-none lg:rounded-l-3xl"
          >
            <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4 dark:border-slate-800">
              <div className="flex min-w-0 items-center gap-2">
                {parentTask && (
                  <button
                    type="button"
                    onClick={handleBackToParent}
                    aria-label={t("tasks.backToParent")}
                    title={`${t("tasks.backToParent")}: ${parentTask.title}`}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-600 transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200"
                  >
                    <span className="material-symbols-outlined text-xl leading-none">arrow_back</span>
                  </button>
                )}
                <span
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
                  style={{ backgroundColor: `${list?.color ?? "#2094f3"}22`, color: list?.color ?? "#2094f3" }}
                >
                  <span className="material-symbols-outlined text-lg leading-none">
                    {list?.icon || "checklist"}
                  </span>
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-slate-800 dark:text-slate-100">
                    {list?.name || t("tasks.defaultListName")}
                  </p>
                  <p className="text-[11px] text-slate-400">{t("tasks.autoSaved")}</p>
                </div>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => updateTask(task.id, { starred: !task.starred })}
                  aria-label={task.starred ? t("tasks.unstar") : t("tasks.star")}
                  aria-pressed={task.starred}
                  className={cn(
                    "flex h-10 w-10 items-center justify-center rounded-full transition-colors hover:bg-slate-100 dark:hover:bg-slate-800",
                    task.starred ? "text-amber-500" : "text-slate-400",
                  )}
                >
                  <span
                    className="material-symbols-outlined"
                    style={task.starred ? { fontVariationSettings: "'FILL' 1" } : undefined}
                  >
                    star
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  aria-label={t("tasks.close")}
                  className="flex h-10 w-10 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <span className="material-symbols-outlined">close</span>
                </button>
              </div>
            </header>

            <div ref={scrollRef} className="flex-1 overflow-y-auto px-5 py-4">
              {parentTask && (
                <button
                  type="button"
                  onClick={handleBackToParent}
                  aria-label={`${t("tasks.openParent")}: ${parentTask.title}`}
                  className="mb-3 flex w-full min-w-0 items-center gap-1.5 rounded-xl bg-slate-50 px-2.5 py-2 text-left text-[11px] font-semibold text-slate-400 transition-colors hover:bg-slate-100 dark:bg-slate-800/60 dark:hover:bg-slate-800"
                >
                  <span className="material-symbols-outlined shrink-0 text-sm leading-none">
                    subdirectory_arrow_right
                  </span>
                  <span className="shrink-0">{t("tasks.subtaskOf")}</span>
                  <span className="min-w-0 truncate font-bold text-slate-600 dark:text-slate-300">
                    {parentTask.title || t("tasks.newTask")}
                  </span>
                </button>
              )}

              <div className="flex items-start gap-3">
                <TaskCheckbox
                  checked={checked}
                  celebrating={completing}
                  size="md"
                  ariaLabel={checked ? t("tasks.incompleteTask") : t("tasks.completeTask")}
                  onClick={toggle}
                  className="mt-1.5"
                />
                <textarea
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  onBlur={commitTitle}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      (event.target as HTMLTextAreaElement).blur();
                    }
                  }}
                  rows={2}
                  aria-label={t("tasks.titlePlaceholder")}
                  placeholder={t("tasks.titlePlaceholder")}
                  className={cn(
                    "min-h-11 w-full resize-none bg-transparent text-lg font-bold leading-snug text-slate-800 outline-none placeholder:text-slate-400 dark:text-slate-100",
                    completedVisual && "line-through opacity-60",
                  )}
                />
              </div>

              <div className="mt-3 flex items-start gap-2 pl-9">
                <span className="material-symbols-outlined mt-2 text-lg text-slate-400">notes</span>
                <textarea
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  onBlur={commitNotes}
                  rows={3}
                  aria-label={t("tasks.notesPlaceholder")}
                  placeholder={t("tasks.notesPlaceholder")}
                  className="min-h-16 min-w-0 flex-1 resize-y rounded-xl border border-transparent bg-slate-50 px-3 py-2 text-sm text-slate-700 outline-none transition-colors focus:border-primary/50 focus:bg-surface dark:bg-slate-800/60 dark:text-slate-200"
                />
              </div>

              {task.completed_at && (
                <p className="mt-3 pl-9 text-xs text-slate-400">
                  {t("tasks.completedOn").replace(
                    "{date}",
                    dateTimeString(new Date(task.completed_at), language),
                  )}
                </p>
              )}

              <dl className="mt-5 space-y-3">
                <div className="flex items-center gap-3">
                  <dt className="flex w-28 shrink-0 items-center gap-2 text-sm font-semibold text-slate-500 dark:text-slate-400">
                    <span className="material-symbols-outlined text-lg">calendar_today</span>
                    {t("tasks.dueDate")}
                  </dt>
                  <dd className="flex flex-1 flex-wrap items-center gap-1.5">
                    <input
                      type="date"
                      value={task.due_date ?? ""}
                      onChange={(event) =>
                        updateTask(task.id, {
                          due_date: event.target.value || null,
                          due_time: event.target.value ? task.due_time : null,
                        })
                      }
                      aria-label={t("tasks.dueDate")}
                      className="min-h-10 min-w-32 flex-1 rounded-xl border border-slate-200 bg-surface px-2 text-sm font-medium text-slate-700 outline-none transition-colors focus:border-primary dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    />
                    <input
                      type="time"
                      value={task.due_time ?? ""}
                      onChange={(event) =>
                        updateTask(task.id, { due_time: event.target.value || null })
                      }
                      disabled={!task.due_date}
                      aria-label={t("tasks.dueTime")}
                      className="min-h-10 w-28 rounded-xl border border-slate-200 bg-surface px-2 text-sm font-medium text-slate-700 outline-none transition-colors focus:border-primary disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    />
                    {task.due_date && (
                      <button
                        type="button"
                        onClick={() => updateTask(task.id, { due_date: null, due_time: null })}
                        aria-label={t("tasks.clearDate")}
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-400 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <span className="material-symbols-outlined text-lg">close</span>
                      </button>
                    )}
                  </dd>
                </div>

                <div className="flex items-center gap-3">
                  <dt className="flex w-28 shrink-0 items-center gap-2 text-sm font-semibold text-slate-500 dark:text-slate-400">
                    <span className="material-symbols-outlined text-lg">list</span>
                    {t("tasks.list")}
                  </dt>
                  <dd className="flex-1">
                    <select
                      value={task.list_id}
                      onChange={(event) => moveTaskToList(task.id, event.target.value)}
                      aria-label={t("tasks.list")}
                      className="min-h-10 w-full rounded-xl border border-slate-200 bg-surface px-3 text-sm font-medium text-slate-700 outline-none transition-colors focus:border-primary dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      {taskLists
                        .slice()
                        .sort((a, b) => a.sort_order - b.sort_order)
                        .map((candidate) => (
                          <option key={candidate.id} value={candidate.id}>
                            {candidate.name || t("tasks.defaultListName")}
                          </option>
                        ))}
                    </select>
                  </dd>
                </div>

                <div className="flex items-center gap-3">
                  <dt className="flex w-28 shrink-0 items-center gap-2 text-sm font-semibold text-slate-500 dark:text-slate-400">
                    <span className="material-symbols-outlined text-lg">repeat</span>
                    {t("tasks.recurrence")}
                  </dt>
                  <dd className="flex-1">
                    <select
                      value={task.recurrence}
                      onChange={(event) => {
                        const recurrence = event.target.value as TaskRecurrence;
                        const patch: Partial<Omit<Task, "id" | "created_at" | "list_id" | "parent_id">> = {
                          recurrence,
                          recurrence_spawned: false,
                        };
                        // A recurring task needs a starting day so completing it
                        // can schedule the next occurrence (default: today).
                        if (recurrence !== "none" && !task.due_date) {
                          patch.due_date = localTodayDateKey();
                        }
                        updateTask(task.id, patch);
                      }}
                      aria-label={t("tasks.recurrence")}
                      className="min-h-10 w-full rounded-xl border border-slate-200 bg-surface px-3 text-sm font-medium text-slate-700 outline-none transition-colors focus:border-primary dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      {RECURRENCE_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {t(option.key)}
                        </option>
                      ))}
                    </select>
                  </dd>
                </div>

                <div className="flex items-start gap-3">
                  <dt className="flex w-28 shrink-0 items-center gap-2 pt-1 text-sm font-semibold text-slate-500 dark:text-slate-400">
                    <span className="material-symbols-outlined text-lg">label</span>
                    {t("tasks.labels")}
                  </dt>
                  <dd className="flex flex-1 flex-wrap gap-1.5">
                    {taskLabels.length === 0 && (
                      <span className="text-sm text-slate-400">{t("tasks.noLabels")}</span>
                    )}
                    {taskLabels
                      .slice()
                      .sort((a, b) => a.name.localeCompare(b.name))
                      .map((label) => {
                        const selected = task.label_ids.includes(label.id);
                        return (
                          <button
                            key={label.id}
                            type="button"
                            onClick={() =>
                              updateTask(task.id, {
                                label_ids: selected
                                  ? task.label_ids.filter((id) => id !== label.id)
                                  : [...task.label_ids, label.id],
                              })
                            }
                            aria-pressed={selected}
                            className={cn(
                              "inline-flex min-h-8 items-center gap-1.5 rounded-full border-2 px-2.5 text-xs font-semibold transition-colors",
                              selected
                                ? "border-transparent text-white"
                                : "border-slate-200 text-slate-500 hover:border-slate-300 dark:border-slate-700 dark:text-slate-400",
                            )}
                            style={selected ? { backgroundColor: label.color } : undefined}
                          >
                            <span
                              className={cn(
                                "h-2 w-2 rounded-full",
                                selected ? "bg-white/80" : "",
                              )}
                              style={!selected ? { backgroundColor: label.color } : undefined}
                            />
                            {label.name || t("tasks.untitledLabel")}
                          </button>
                        );
                      })}
                  </dd>
                </div>
              </dl>

              <div className="mt-6">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200">
                    {t("tasks.subtasks")}
                  </h3>
                  <span className="text-xs font-semibold text-slate-400">
                    {t("tasks.subtaskProgress")
                      .replace("{done}", String(subtasks.filter((subtask) => subtask.completed).length))
                      .replace("{total}", String(subtasks.length))}
                  </span>
                </div>
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  onDragStart={handleSubtaskDragStart}
                  onDragOver={handleSubtaskDragOver}
                  onDragEnd={handleSubtaskDragEnd}
                  onDragCancel={clearSubtaskDrag}
                >
                  <SortableContext
                    items={subtasks.map((subtask) => subtask.id)}
                    strategy={verticalListSortingStrategy}
                  >
                    <ul className="mt-2 space-y-1">
                      {subtasks.map((subtask, index) => (
                        <SubtaskRow
                          key={subtask.id}
                          subtask={subtask}
                          onOpenTask={handleOpenTask}
                          reorderable={subtasks.length > 1}
                          dropIndicator={
                            activeSubtaskId &&
                            overSubtaskId === subtask.id &&
                            activeSubtaskId !== subtask.id &&
                            activeSubtaskIndex >= 0
                              ? activeSubtaskIndex > index
                                ? "before"
                                : "after"
                              : null
                          }
                        />
                      ))}
                    </ul>
                  </SortableContext>
                </DndContext>
                <div className="mt-2 flex items-center gap-2">
                  <span className="material-symbols-outlined text-lg text-slate-400">add</span>
                  <input
                    value={subtaskTitle}
                    onChange={(event) => setSubtaskTitle(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        handleAddSubtask();
                      }
                    }}
                    placeholder={t("tasks.subtaskPlaceholder")}
                    aria-label={t("tasks.addSubtask")}
                    className="min-h-10 min-w-0 flex-1 rounded-xl border border-transparent bg-slate-50 px-3 text-sm text-slate-700 outline-none transition-colors focus:border-primary/50 focus:bg-surface dark:bg-slate-800/60 dark:text-slate-200"
                  />
                  <button
                    type="button"
                    onClick={handleAddSubtask}
                    disabled={!subtaskTitle.trim()}
                    className="min-h-10 shrink-0 whitespace-nowrap rounded-xl bg-primary px-3 text-sm font-bold text-white transition-opacity disabled:opacity-40"
                  >
                    {t("tasks.addSubtask")}
                  </button>
                </div>
              </div>
            </div>

            <footer className="border-t border-slate-100 px-5 py-3 dark:border-slate-800">
              <button
                type="button"
                onClick={handleDelete}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-bold text-red-500 transition-colors hover:bg-red-50 dark:hover:bg-red-500/10"
              >
                <span className="material-symbols-outlined text-lg">delete</span>
                {t("tasks.deleteTask")}
              </button>
            </footer>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function SubtaskRow({
  subtask,
  onOpenTask,
  reorderable,
  dropIndicator,
}: {
  subtask: Task;
  onOpenTask: (taskId: string) => void;
  reorderable: boolean;
  dropIndicator: "before" | "after" | null;
}) {
  const { t } = useT();
  const { completing, checked, toggle } = useTaskCompletion(subtask);
  const alwaysShowActions = useStandaloneOrTouch();
  const completedVisual = subtask.completed || completing;
  const updateTask = useStore((s) => s.updateTask);
  const deleteTask = useStore((s) => s.deleteTask);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: subtask.id, disabled: !reorderable });
  const [title, setTitle] = useState(subtask.title);

  useEffect(() => {
    setTitle(subtask.title);
  }, [subtask.id, subtask.title]);

  const commit = () => {
    const next = title.trim();
    if (!next) {
      setTitle(subtask.title);
      return;
    }
    if (next !== subtask.title) updateTask(subtask.id, { title: next });
  };

  return (
    <li
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform ? { ...transform, x: 0 } : null),
        transition,
      }}
      data-subtask-row={subtask.id}
      data-drop-indicator={dropIndicator ?? undefined}
      className={cn(
        "group relative flex items-center gap-2 rounded-xl px-1 py-0.5 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60",
        completing && "bg-primary/5 dark:bg-primary/10",
        dropIndicator && "bg-primary/5 dark:bg-primary/10",
        isDragging &&
          "z-20 bg-surface shadow-lg ring-2 ring-primary/25 dark:bg-slate-800",
      )}
    >
      {dropIndicator && (
        <span
          aria-hidden="true"
          data-subtask-drop-indicator={dropIndicator}
          className={cn(
            "pointer-events-none absolute left-1 right-1 z-30 h-0.5 rounded-full bg-primary ring-2 ring-primary/20",
            dropIndicator === "before" ? "-top-[3px]" : "-bottom-[3px]",
          )}
        >
          <span className="absolute -left-0.5 top-1/2 size-2 -translate-y-1/2 rounded-full bg-primary ring-2 ring-surface" />
        </span>
      )}
      {reorderable && (
        <button
          type="button"
          data-subtask-drag-handle={subtask.id}
          aria-label={t("tasks.reorderSubtask")}
          title={t("tasks.reorderSubtask")}
          className="flex h-8 w-5 shrink-0 touch-none cursor-grab items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 active:cursor-grabbing focus-visible:text-primary dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-300"
          {...attributes}
          {...listeners}
        >
          <span className="material-symbols-outlined text-base leading-none">
            drag_indicator
          </span>
        </button>
      )}
      <TaskCheckbox
        checked={checked}
        celebrating={completing}
        size="sm"
        ariaLabel={checked ? t("tasks.incompleteTask") : t("tasks.completeTask")}
        onClick={toggle}
      />
      <input
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            (event.target as HTMLInputElement).blur();
          }
        }}
        aria-label={t("tasks.subtaskPlaceholder")}
        className={cn(
          "min-h-9 min-w-0 flex-1 truncate rounded-lg border border-transparent bg-transparent px-1.5 text-sm text-slate-700 outline-none transition-colors focus:border-primary/40 dark:text-slate-200",
          completedVisual && "line-through opacity-60",
        )}
      />
      <button
        type="button"
        onClick={() => onOpenTask(subtask.id)}
        aria-label={t("tasks.openDetails")}
        className={cn(
          "flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 transition-opacity hover:bg-slate-100 dark:hover:bg-slate-800",
          alwaysShowActions
            ? "opacity-100"
            : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
        )}
      >
        <span className="material-symbols-outlined text-base">open_in_new</span>
      </button>
      <button
        type="button"
        onClick={() => deleteTask(subtask.id)}
        aria-label={t("tasks.deleteTask")}
        className={cn(
          "flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 transition-opacity hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-500/10",
          alwaysShowActions
            ? "opacity-100"
            : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
        )}
      >
        <span className="material-symbols-outlined text-base">delete</span>
      </button>
    </li>
  );
}
