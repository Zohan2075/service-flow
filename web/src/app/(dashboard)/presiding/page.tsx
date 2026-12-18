"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { useStore } from "@/lib/store";
import { useT } from "@/lib/i18n";
import ProgramView, { ActiveTimerBar, useProgramTimers } from "@/components/presiding/ProgramView";
import CommentsView from "@/components/comments/CommentsView";
import TimeView from "@/components/presiding/TimeView";
import SegmentedControl from "@/components/ui/SegmentedControl";
import SyncStatusInline from "@/components/SyncStatusInline";

type PresidingTab = "program" | "comments" | "time";

function tabFromParam(value: string | null): PresidingTab {
  if (value === "comments") return "comments";
  if (value === "time") return "time";
  return "program";
}

export default function PresidingPage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center h-full text-sm text-slate-400">Loading...</div>
      }
    >
      <PresidingDashboard />
    </Suspense>
  );
}

function PresidingDashboard() {
  const lang = useStore((s) => s.settings.language);
  const accentColor = useStore((s) => s.settings.accentColor);
  const config = useStore((s) => s.presidingConfig);
  const prefs = useStore((s) => s.presidingPrefs);
  const session = useStore((s) => s.presidingSession);
  const sessions = useStore((s) => s.presidingSessions);
  // Safety: if config isn't ready yet during hydration
  const activeWeek = useMemo(() =>
    config?.weeks?.find((w) => w.weekId === config.activeWeekId) ?? config?.weeks?.[0],
    [config]
  );
  const sessionLog = useMemo(() => {
    if (session?.weekId && session.weekId === activeWeek?.weekId) return session.log;
    const latest = sessions
      .filter((s) => s.weekId === activeWeek?.weekId)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
    return latest?.log ?? [];
  }, [session, sessions, activeWeek]);
  const setConfig = useStore((s) => s.setPresidingConfig);
  const addLogEntry = useStore((s) => s.addPresidingLogEntry);
  const updateLogEntry = useStore((s) => s.updatePresidingLogEntry);
  const deleteLogEntry = useStore((s) => s.deletePresidingLogEntry);
  const startSession = useStore((s) => s.startPresidingSession);
  const ensureActiveProgramWeek = useStore((s) => s.ensureActiveProgramWeek);
  const refreshProgramFromWorkbook = useStore((s) => s.refreshProgramFromWorkbook);

  // Comments wiring (moved from the standalone /presiding/comments route)
  const commentsConfig = useStore((s) => s.commentsConfig);
  const setCommentsConfig = useStore((s) => s.setCommentsConfig);

  // Tab state, synced with the ?tab= URL search param so deep links work.
  const searchParams = useSearchParams();
  const router = useRouter();
  const [tab, setTab] = useState<PresidingTab>(() => tabFromParam(searchParams.get("tab")));

  useEffect(() => {
    setTab(tabFromParam(searchParams.get("tab")));
  }, [searchParams]);

  const selectTab = useCallback(
    (next: PresidingTab) => {
      setTab(next);
      router.replace(next === "program" ? "/presiding" : `/presiding?tab=${next}`, { scroll: false });
    },
    [router],
  );

  const { t } = useT();

  useEffect(() => {
    ensureActiveProgramWeek();
    if (navigator.onLine) void refreshProgramFromWorkbook();
    const interval = window.setInterval(() => {
      ensureActiveProgramWeek();
      // Newly seeded/created weeks (e.g., week rollover) also need readings.
      if (navigator.onLine) void refreshProgramFromWorkbook();
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [ensureActiveProgramWeek, refreshProgramFromWorkbook]);

  // Stable refs to avoid recreation of handleLogEntry
  const startSessionRef = useRef(startSession);
  startSessionRef.current = startSession;
  const addLogEntryRef = useRef(addLogEntry);
  addLogEntryRef.current = addLogEntry;

  // Auto-start session on first log entry
  const handleLogEntry = useCallback((entry: Parameters<typeof addLogEntry>[0]) => {
    if (!session) startSessionRef.current();
    addLogEntryRef.current(entry);
  }, [session]);

  // Lift the Program timer controller here so timers/overlay survive tab switches (hooks rules: call unconditionally).
  const sections = activeWeek?.sections ?? [];
  const timer = useProgramTimers(
    sections,
    sessionLog,
    handleLogEntry,
    updateLogEntry,
    deleteLogEntry,
    prefs.chairmanExpectedCount,
    prefs.chairmanExpectedSeconds,
  );

  if (!activeWeek?.sections?.length) {
    return <div className="flex items-center justify-center h-full text-sm text-slate-400">Loading program...</div>;
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Tab bar */}
      <div className="relative shrink-0 px-4 pt-5 pb-2">
        {tab === "time" && <SyncStatusInline className="absolute right-5 top-1.5 z-10" />}
        <SegmentedControl
          fullWidth
          dividers
          size="lg"
          value={tab}
          onChange={(v) => selectTab(v)}
          options={[
            {
              value: "program",
              label: (
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <span className="material-symbols-outlined text-base shrink-0">menu_book</span>
                  <span className="truncate">{t("nav.program")}</span>
                </span>
              ),
            },
            {
              value: "comments",
              label: (
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <span className="material-symbols-outlined text-base shrink-0">forum</span>
                  <span className="truncate">{t("nav.comments")}</span>
                </span>
              ),
            },
            {
              value: "time",
              label: (
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <span className="material-symbols-outlined text-base shrink-0">timer</span>
                  <span className="truncate">{t("nav.time")}</span>
                </span>
              ),
            },
          ]}
        />
      </div>

      {timer.activeTimer && (
        <ActiveTimerBar
          activeTimer={timer.activeTimer}
          accentColor={accentColor}
          isEs={lang === "es"}
          onStop={timer.stopActive}
        />
      )}

      {tab === "program" ? (
        <ProgramView
          lang={lang}
          config={config}
          prefs={prefs}
          sessionLog={sessionLog}
          sessionHistory={sessions}
          onConfigChange={setConfig}
          onUpdateLog={updateLogEntry}
          onDeleteLog={deleteLogEntry}
          timerProps={timer}
        />
      ) : tab === "comments" ? (
        <CommentsView
          lang={lang === "es" ? "es" : "en"}
          weekId={activeWeek?.weekId ?? "default"}
          config={commentsConfig}
          onConfigChange={setCommentsConfig}
        />
      ) : (
        <TimeView />
      )}
    </div>
  );
}
