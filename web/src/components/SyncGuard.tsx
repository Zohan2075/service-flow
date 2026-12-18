"use client";

import { useEffect } from "react";
import { useSync } from "@/lib/sync";
import { useStore } from "@/lib/store";

/**
 * Global sync guard.
 *
 * Registers a `beforeunload` prompt while a cloud save/sync is owed or in
 * flight so the browser asks for confirmation before closing or reloading
 * mid-sync. The visible status lives inline in each page header via
 * `SyncStatusInline` (Google Docs/Keep style) instead of a floating pill.
 *
 * Note: the close/reload prompt is honored by desktop browsers; mobile
 * browsers (and installed PWAs) generally ignore custom close prompts.
 */
export default function SyncGuard() {
  const { status, isOnline } = useSync();
  const hasPendingChanges = useStore((s) => s.syncMetadata.hasPendingChanges);

  // A save is owed (pending locally, not yet pushed) or a sync is in flight.
  const working = status === "syncing" || (hasPendingChanges && isOnline);

  // Block tab close / reload while a cloud save or sync is in progress.
  useEffect(() => {
    if (!working) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Chrome/Edge/IE require returnValue for the prompt to trigger.
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [working]);

  return null;
}
