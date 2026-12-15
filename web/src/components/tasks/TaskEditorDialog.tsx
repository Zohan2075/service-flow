"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { useStore } from "@/lib/store";
import type { TaskList } from "@/types/tasks";

const COLORS = [
  "#2094f3",
  "#8b5cf6",
  "#ec4899",
  "#ef4444",
  "#f59e0b",
  "#10b981",
  "#14b8a6",
  "#64748b",
  "#0ea5e9",
  "#84cc16",
];

const LIST_ICONS = [
  "checklist",
  "star",
  "work",
  "home",
  "shopping_cart",
  "favorite",
  "school",
  "call",
  "fitness_center",
  "menu_book",
];

interface TaskEditorDialogProps {
  kind: "list" | "label";
  itemId: string | null;
  onClose: () => void;
}

export default function TaskEditorDialog({
  kind,
  itemId,
  onClose,
}: TaskEditorDialogProps) {
  const { t } = useT();
  const taskLists = useStore((s) => s.taskLists);
  const taskLabels = useStore((s) => s.taskLabels);
  const settings = useStore((s) => s.settings);
  const addTaskList = useStore((s) => s.addTaskList);
  const updateTaskList = useStore((s) => s.updateTaskList);
  const addTaskLabel = useStore((s) => s.addTaskLabel);
  const updateTaskLabel = useStore((s) => s.updateTaskLabel);

  const item =
    kind === "list"
      ? taskLists.find((list) => list.id === itemId) ?? null
      : taskLabels.find((label) => label.id === itemId) ?? null;

  const [name, setName] = useState("");
  const [color, setColor] = useState(settings.accentColor || COLORS[0]);
  const [icon, setIcon] = useState("checklist");

  useEffect(() => {
    if (item) {
      setName(item.name);
      setColor(item.color);
      if (kind === "list") setIcon((item as TaskList).icon);
    } else {
      setName("");
      setColor(kind === "list" ? settings.accentColor || COLORS[0] : COLORS[7]);
      setIcon("checklist");
    }
    // Only re-initialize when the edited entity changes, not on every store update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, itemId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  // New lists/labels need a name; editing may keep the default list's blank name.
  const canSave = kind === "list" ? Boolean(item) || name.trim() !== "" : name.trim() !== "";

  const handleSave = () => {
    if (!canSave) return;
    if (kind === "list") {
      if (item) {
        updateTaskList(item.id, { name: name.trim(), color, icon });
      } else {
        addTaskList({ name: name.trim(), color, icon });
      }
    } else if (item) {
      updateTaskLabel(item.id, { name: name.trim(), color });
    } else {
      addTaskLabel({ name: name.trim(), color });
    }
    onClose();
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[85] flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <button
        type="button"
        aria-label={t("tasks.cancel")}
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <div
        className="relative w-full max-w-sm animate-scale-in rounded-2xl border border-slate-200 bg-surface p-5 shadow-2xl dark:border-slate-700"
      >
        <h2 className="text-base font-bold text-slate-800 dark:text-slate-100">
          {kind === "list"
            ? item
              ? t("tasks.editList")
              : t("tasks.newList")
            : item
              ? t("tasks.editLabel")
              : t("tasks.newLabel")}
        </h2>

        <label className="mt-4 block">
          <span className="text-xs font-bold uppercase tracking-wide text-slate-400">
            {kind === "list" ? t("tasks.listName") : t("tasks.labelName")}
          </span>
          <input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                handleSave();
              }
            }}
            placeholder={kind === "list" ? t("tasks.defaultListName") : t("tasks.untitledLabel")}
            className="mt-1.5 min-h-11 w-full rounded-xl border border-slate-200 bg-surface px-3 text-sm font-semibold text-slate-700 outline-none transition-colors focus:border-primary dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </label>

        <div className="mt-4">
          <span className="text-xs font-bold uppercase tracking-wide text-slate-400">
            {t("tasks.color")}
          </span>
          <div className="mt-2 flex flex-wrap gap-2">
            {COLORS.map((option) => (
              <button
                key={option}
                type="button"
                aria-label={option}
                aria-pressed={color === option}
                onClick={() => setColor(option)}
                className={cn(
                  "flex h-8 w-8 items-center justify-center rounded-full transition-transform hover:scale-110",
                  color === option && "ring-2 ring-slate-900 ring-offset-2 dark:ring-white dark:ring-offset-slate-900",
                )}
                style={{ backgroundColor: option }}
              >
                {color === option && (
                  <span className="material-symbols-outlined text-base leading-none text-white">check</span>
                )}
              </button>
            ))}
          </div>
        </div>

        {kind === "list" && (
          <div className="mt-4">
            <span className="text-xs font-bold uppercase tracking-wide text-slate-400">
              {t("tasks.icon")}
            </span>
            <div className="mt-2 grid grid-cols-5 gap-2">
              {LIST_ICONS.map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-label={option}
                  aria-pressed={icon === option}
                  onClick={() => setIcon(option)}
                  className={cn(
                    "flex h-10 items-center justify-center rounded-xl border-2 text-slate-500 transition-colors dark:text-slate-400",
                    icon === option
                      ? "border-primary bg-primary/10 text-primary dark:text-primary"
                      : "border-slate-200 hover:border-slate-300 dark:border-slate-700",
                  )}
                >
                  <span className="material-symbols-outlined text-xl leading-none">{option}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="mt-6 flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 flex-1 rounded-xl border border-slate-200 px-3 text-sm font-bold text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {t("tasks.cancel")}
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={!canSave}
            className="min-h-11 flex-1 rounded-xl bg-primary px-3 text-sm font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            {item ? t("tasks.save") : t("tasks.create")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
