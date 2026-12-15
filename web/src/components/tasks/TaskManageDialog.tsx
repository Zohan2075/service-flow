"use client";

import { createPortal } from "react-dom";
import { useMemo } from "react";
import { useT } from "@/lib/i18n";
import { useStore } from "@/lib/store";

interface TaskManageDialogProps {
  open: boolean;
  onClose: () => void;
  onCreateList: () => void;
  onEditList: (listId: string) => void;
  onDeleteList: (listId: string) => void;
  onCreateLabel: () => void;
  onEditLabel: (labelId: string) => void;
  onDeleteLabel: (labelId: string) => void;
}

export default function TaskManageDialog({
  open,
  onClose,
  onCreateList,
  onEditList,
  onDeleteList,
  onCreateLabel,
  onEditLabel,
  onDeleteLabel,
}: TaskManageDialogProps) {
  const { t } = useT();
  const taskLists = useStore((s) => s.taskLists);
  const taskLabels = useStore((s) => s.taskLabels);
  const tasks = useStore((s) => s.tasks);

  const counts = useMemo(() => {
    const openTasks = tasks.filter((task) => !task.parent_id && !task.completed);
    const listCounts = new Map<string, number>();
    const labelCounts = new Map<string, number>();
    openTasks.forEach((task) => {
      listCounts.set(task.list_id, (listCounts.get(task.list_id) ?? 0) + 1);
      task.label_ids.forEach((labelId) => {
        labelCounts.set(labelId, (labelCounts.get(labelId) ?? 0) + 1);
      });
    });
    return { listCounts, labelCounts };
  }, [tasks]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[75] flex items-end justify-center lg:hidden" role="dialog" aria-modal="true">
      <button
        type="button"
        aria-label={t("tasks.close")}
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <div className="relative flex max-h-[85dvh] w-full animate-slide-up flex-col overflow-hidden rounded-t-3xl border border-slate-200 bg-surface shadow-2xl dark:border-slate-700">
        <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4 dark:border-slate-800">
          <h2 className="text-base font-bold text-slate-800 dark:text-slate-100">
            {t("tasks.manage")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-9 rounded-xl px-3 text-sm font-bold text-primary transition-colors hover:bg-primary/10"
          >
            {t("tasks.done")}
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onCreateList}
              className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 text-sm font-bold text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <span className="material-symbols-outlined text-lg leading-none">add</span>
              {t("tasks.newList")}
            </button>
            <button
              type="button"
              onClick={onCreateLabel}
              className="inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 text-sm font-bold text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <span className="material-symbols-outlined text-lg leading-none">add</span>
              {t("tasks.newLabel")}
            </button>
          </div>

          <section className="mt-5">
            <h3 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
              {t("tasks.lists")}
            </h3>
            <ul className="mt-1 divide-y divide-slate-100 dark:divide-slate-800">
              {taskLists
                .slice()
                .sort((a, b) => a.sort_order - b.sort_order)
                .map((list) => (
                  <li key={list.id} className="flex items-center gap-2 py-2">
                    <span
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
                      style={{ backgroundColor: `${list.color}22`, color: list.color }}
                    >
                      <span className="material-symbols-outlined text-base leading-none">
                        {list.icon || "checklist"}
                      </span>
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-700 dark:text-slate-200">
                      {list.name || t("tasks.defaultListName")}
                    </span>
                    <span className="text-xs font-bold text-slate-400">
                      {counts.listCounts.get(list.id) ?? 0}
                    </span>
                    <button
                      type="button"
                      onClick={() => onEditList(list.id)}
                      aria-label={t("tasks.editList")}
                      className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 transition-colors hover:bg-slate-100 hover:text-primary dark:hover:bg-slate-800"
                    >
                      <span className="material-symbols-outlined text-lg leading-none">edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteList(list.id)}
                      aria-label={t("tasks.deleteList")}
                      className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 transition-colors hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-500/10"
                    >
                      <span className="material-symbols-outlined text-lg leading-none">delete</span>
                    </button>
                  </li>
                ))}
            </ul>
          </section>

          <section className="mt-5 pb-2">
            <h3 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
              {t("tasks.labelsSection")}
            </h3>
            {taskLabels.length === 0 ? (
              <p className="mt-2 text-sm text-slate-400">{t("tasks.noLabels")}</p>
            ) : (
              <ul className="mt-1 divide-y divide-slate-100 dark:divide-slate-800">
                {taskLabels
                  .slice()
                  .sort((a, b) => a.name.localeCompare(b.name))
                  .map((label) => (
                    <li key={label.id} className="flex items-center gap-2 py-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: label.color }}
                      />
                      <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-700 dark:text-slate-200">
                        {label.name || t("tasks.untitledLabel")}
                      </span>
                      <span className="text-xs font-bold text-slate-400">
                        {counts.labelCounts.get(label.id) ?? 0}
                      </span>
                      <button
                        type="button"
                        onClick={() => onEditLabel(label.id)}
                        aria-label={t("tasks.editLabel")}
                        className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 transition-colors hover:bg-slate-100 hover:text-primary dark:hover:bg-slate-800"
                      >
                        <span className="material-symbols-outlined text-lg leading-none">edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteLabel(label.id)}
                        aria-label={t("tasks.deleteLabel")}
                        className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 transition-colors hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-500/10"
                      >
                        <span className="material-symbols-outlined text-lg leading-none">delete</span>
                      </button>
                    </li>
                  ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>,
    document.body,
  );
}
