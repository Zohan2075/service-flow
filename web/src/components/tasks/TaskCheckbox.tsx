"use client";

import { useCallback, useState } from "react";
import type { MouseEvent } from "react";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/lib/utils";
import { useStore } from "@/lib/store";
import type { Task } from "@/types/tasks";
import { EASE_OUT, SPRING_SNAPPY } from "@/components/ui/motion";

/** Duration that the completion celebration plays before the store updates. */
export const TASK_COMPLETE_ANIMATION_MS = 480;

/**
 * Completion-aware checkbox toggle.
 *
 * Completing a task delays the store update briefly so the check/ripple/row
 * exit animation is visible even when the task leaves the current view.
 * Un-completing is immediate.
 */
export function useTaskCompletion(task: Task | null) {
  const toggleTaskCompleted = useStore((s) => s.toggleTaskCompleted);
  const [completing, setCompleting] = useState(false);

  const toggle = useCallback(
    (event?: MouseEvent<HTMLElement>) => {
      event?.stopPropagation();
      if (!task || completing) return;
      if (task.completed) {
        toggleTaskCompleted(task.id);
        return;
      }
      const prefersReducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (prefersReducedMotion) {
        toggleTaskCompleted(task.id);
        return;
      }
      setCompleting(true);
      window.setTimeout(() => {
        toggleTaskCompleted(task.id);
        setCompleting(false);
      }, TASK_COMPLETE_ANIMATION_MS);
    },
    [task, completing, toggleTaskCompleted],
  );

  return {
    completing,
    checked: Boolean(task?.completed) || completing,
    toggle,
  };
}

interface TaskCheckboxProps {
  checked: boolean;
  celebrating?: boolean;
  size?: "sm" | "md";
  ariaLabel: string;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  className?: string;
}

export default function TaskCheckbox({
  checked,
  celebrating = false,
  size = "md",
  ariaLabel,
  onClick,
  className,
}: TaskCheckboxProps) {
  return (
    <motion.button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={onClick}
      whileTap={celebrating ? undefined : { scale: 0.88 }}
      animate={celebrating ? { scale: [1, 1.16, 1] } : { scale: 1 }}
      transition={
        celebrating
          ? { duration: 0.42, times: [0, 0.35, 1], ease: EASE_OUT }
          : SPRING_SNAPPY
      }
      className={cn(
        "relative flex shrink-0 items-center justify-center rounded-full border-2 transition-colors",
        size === "sm" ? "h-5 w-5" : "h-6 w-6",
        checked
          ? "border-primary bg-primary"
          : "border-slate-300 hover:border-primary dark:border-slate-600",
        className,
      )}
    >
      <AnimatePresence>
        {celebrating && (
          <motion.span
            key="completion-ripple"
            aria-hidden="true"
            data-completion-ripple="true"
            className="pointer-events-none absolute inset-0 rounded-full border-2 border-primary/60 bg-primary/15"
            initial={{ scale: 1, opacity: 0.9 }}
            animate={{ scale: 2.5, opacity: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.48, ease: EASE_OUT }}
          />
        )}
      </AnimatePresence>
      <motion.span
        aria-hidden="true"
        className={cn(
          "material-symbols-outlined relative z-10 leading-none text-white",
          size === "sm" ? "text-xs" : "text-base",
        )}
        initial={false}
        animate={
          checked
            ? { scale: 1, opacity: 1, rotate: 0 }
            : { scale: 0.4, opacity: 0, rotate: -45 }
        }
        transition={SPRING_SNAPPY}
      >
        check
      </motion.span>
    </motion.button>
  );
}
