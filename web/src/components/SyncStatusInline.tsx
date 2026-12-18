"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useSync } from "@/lib/sync";
import { useStore } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { EASE_OUT } from "@/components/ui/motion";

/**
 * Inline, Google Docs/Keep-style sync status for page headers.
 *
 * Shows a small spinner + "Saving…"/"Syncing…" while a cloud save is owed or
 * in flight, then briefly confirms with a check + "Saved". It is purely
 * inline (no floating pill), so it never covers page titles or controls.
 */
export default function SyncStatusInline({ className }: { className?: string }) {
  const { status, isOnline } = useSync();
  const hasPendingChanges = useStore((s) => s.syncMetadata.hasPendingChanges);
  const { t } = useT();

  const working = status === "syncing" || (hasPendingChanges && isOnline);
  const [showSaved, setShowSaved] = useState(false);
  const wasWorkingRef = useRef(false);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const clearSavedTimer = () => {
      if (savedTimerRef.current) {
        clearTimeout(savedTimerRef.current);
        savedTimerRef.current = null;
      }
    };

    if (working) {
      wasWorkingRef.current = true;
      setShowSaved(false);
      clearSavedTimer();
      return;
    }

    if (!wasWorkingRef.current) return;
    wasWorkingRef.current = false;
    // Don't claim "Saved" if the save failed or changes are still pending offline.
    if (status === "error" || hasPendingChanges) {
      setShowSaved(false);
      return;
    }

    setShowSaved(true);
    savedTimerRef.current = setTimeout(() => setShowSaved(false), 1600);
  }, [working, status, hasPendingChanges]);

  useEffect(
    () => () => {
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    },
    [],
  );

  const visible = working || showSaved;
  const label = working
    ? status === "syncing"
      ? t("sync.inlineSyncing")
      : t("sync.inlineSaving")
    : t("sync.saved");

  return (
    <AnimatePresence mode="wait" initial={false}>
      {visible && (
        <motion.span
          key={working ? "working" : "saved"}
          role="status"
          aria-live="polite"
          initial={{ opacity: 0, x: -4 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -4 }}
          transition={{ duration: 0.18, ease: EASE_OUT }}
          className={cn(
            "pointer-events-none inline-flex select-none items-center gap-1.5 whitespace-nowrap text-xs font-medium leading-none text-slate-400 dark:text-slate-500",
            className,
          )}
        >
          {working ? (
            <svg
              className="h-3.5 w-3.5 shrink-0 animate-spin text-primary"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
            >
              <circle
                cx="12"
                cy="12"
                r="9"
                stroke="currentColor"
                strokeOpacity="0.22"
                strokeWidth="3"
              />
              <path
                d="M21 12a9 9 0 0 0-9-9"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
              />
            </svg>
          ) : (
            <span
              className="material-symbols-outlined text-sm leading-none text-emerald-500"
              style={{ fontVariationSettings: "'FILL' 1" }}
              aria-hidden="true"
            >
              check_circle
            </span>
          )}
          <span>{label}</span>
        </motion.span>
      )}
    </AnimatePresence>
  );
}
