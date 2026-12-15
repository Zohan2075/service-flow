"use client";

import Link from "next/link";
import { useMemo } from "react";
import { usePathname, useRouter } from "next/navigation";
import { motion } from "motion/react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { useSupabaseAuth } from "@/components/SupabaseAuthProvider";
import { useStore } from "@/lib/store";
import { SPRING_SNAPPY, SPRING_SOFT } from "@/components/ui/motion";

export default function MobileNavBar() {
  const pathname = usePathname();
  const router = useRouter();
  const { t } = useT();
  const { user, isLoading, signOut } = useSupabaseAuth();
  const interestedNavLabel = useStore((s) => s.settings.interestedNavLabel);
  const programEnabled = useStore((s) => s.settings.programEnabled);
  const hasLocalData = useStore(
    (s) =>
      s.timeEntries.length > 0 ||
      s.interestedPeople.length > 0 ||
      s.goals.length > 0 ||
      s.tasks.length > 0 ||
      s.serviceTypes.length > 1, // >1 because there's always a default
  );

  const handleSignOut = () => {
    signOut();
    router.push("/login");
  };

  // Show nav items if: logged in, OR auth still loading (offline), OR has local data
  const showNav = !!user || isLoading || hasLocalData;

  const navItems = useMemo(() => {
    const all = [
      { href: "/calendar", icon: "calendar_month", labelKey: "nav.calendar" as const },
      { href: "/reports", icon: "analytics", labelKey: "nav.reports" as const },
      ...(programEnabled ? [{ href: "/presiding", icon: "menu_book", labelKey: "nav.program" as const }] : []),
      { href: "/interested", icon: "people", labelKey: "nav.interested" as const },
      { href: "/tasks", icon: "checklist", labelKey: "nav.tasks" as const },
      { href: "/settings", icon: "settings", labelKey: "nav.settings" as const },
    ];
    return all;
  }, [programEnabled]);

  if (!showNav) {
    return (
      <nav
        className="md:hidden fixed inset-x-0 bottom-0 z-50 border-t border-slate-200 dark:border-slate-700 bg-surface/95 backdrop-blur-md"
        style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
      >
        <div className="flex items-stretch h-16">
          <Link
            href="/login"
            className={cn(
              "flex flex-1 flex-col items-center justify-center gap-1 transition-colors",
              pathname === "/login"
                ? "text-primary"
                : "text-slate-400 dark:text-slate-500"
            )}
          >
            <span className="flex items-center justify-center rounded-2xl px-3 py-1">
              <span className="material-symbols-outlined text-2xl leading-none">login</span>
            </span>
            <span className={cn("text-[10px] font-medium leading-none", pathname === "/login" && "font-bold")}>
              {t("login.continueGoogle")}
            </span>
          </Link>
        </div>
      </nav>
    );
  }

  return (
    <nav
      className="md:hidden fixed inset-x-0 bottom-0 z-50 border-t border-slate-200 dark:border-slate-700 bg-surface/95 backdrop-blur-md"
      style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
    >
      <div className="flex items-stretch h-16">
        {navItems.map(({ href, icon, labelKey }) => {
          const active = pathname.startsWith(href);
          return (
            <Link
              key={href}
              href={href}
              className={cn(
                "flex flex-1 min-w-0 flex-col items-center justify-center gap-1 px-0.5 transition-colors",
                active
                  ? "text-primary"
                  : "text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300"
              )}
            >
              <motion.span
                whileTap={{ scale: 0.92 }}
                transition={SPRING_SNAPPY}
                className="relative flex items-center justify-center rounded-2xl px-3 py-1 transition-colors"
              >
                {active && (
                  <motion.span
                    layoutId="mobile-nav-active"
                    transition={SPRING_SOFT}
                    className="absolute inset-0 rounded-2xl bg-primary/10"
                  />
                )}
                <span className="material-symbols-outlined relative z-10 text-2xl leading-none shrink-0">{icon}</span>
              </motion.span>
              <span
                className={cn(
                  "text-[10px] leading-none text-center max-w-full truncate px-0.5",
                  active ? "font-bold" : "font-medium"
                )}
              >
                {labelKey === "nav.interested" && interestedNavLabel ? interestedNavLabel : t(labelKey)}
              </span>
            </Link>
          );
        })}
        {user ? (
          <button
            onClick={handleSignOut}
            className="flex flex-1 min-w-0 flex-col items-center justify-center gap-1 transition-colors text-slate-400 dark:text-slate-500 hover:text-red-500 px-0.5"
          >
            <motion.span
              whileTap={{ scale: 0.92 }}
              transition={SPRING_SNAPPY}
              className="flex items-center justify-center rounded-2xl px-3 py-1"
            >
              <span className="material-symbols-outlined text-2xl leading-none shrink-0">logout</span>
            </motion.span>
            <span className="text-[10px] font-medium leading-none text-center max-w-full truncate px-0.5">
              {t("sidebar.signOut")}
            </span>
          </button>
        ) : (
          <Link
            href="/login"
            className="flex flex-1 min-w-0 flex-col items-center justify-center gap-1 transition-colors text-slate-400 dark:text-slate-500 px-0.5"
          >
            <span className="flex items-center justify-center rounded-2xl px-3 py-1">
              <span className="material-symbols-outlined text-2xl leading-none shrink-0">login</span>
            </span>
            <span className="text-[10px] font-medium leading-none text-center max-w-full truncate px-0.5">{t("login.continueGoogle")}</span>
          </Link>
        )}
      </div>
    </nav>
  );
}
