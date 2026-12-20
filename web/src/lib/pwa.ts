"use client";

import { useEffect, useState } from "react";

const STANDALONE_QUERIES = [
  "(display-mode: standalone)",
  "(display-mode: fullscreen)",
  "(display-mode: minimal-ui)",
  "(display-mode: window-controls-overlay)",
];

const NO_HOVER_QUERIES = ["(hover: none)", "(pointer: coarse)"];

type NavigatorWithStandalone = Navigator & { standalone?: boolean };

/**
 * True when hover-revealed actions should stay visible: installed PWA
 * (standalone/fullscreen/minimal-ui) or touch-first devices without hover.
 * Desktop browsers with hover keep the reveal-on-hover/focus behavior.
 */
export function useStandaloneOrTouch(): boolean {
  const [persistent, setPersistent] = useState(false);

  useEffect(() => {
    const nav = window.navigator as NavigatorWithStandalone;
    const queries = [...STANDALONE_QUERIES, ...NO_HOVER_QUERIES].map((query) =>
      window.matchMedia(query),
    );
    const update = () => {
      setPersistent(nav.standalone === true || queries.some((mq) => mq.matches));
    };
    update();
    queries.forEach((mq) => mq.addEventListener("change", update));
    return () => {
      queries.forEach((mq) => mq.removeEventListener("change", update));
    };
  }, []);

  return persistent;
}
