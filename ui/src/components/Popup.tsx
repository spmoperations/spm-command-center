"use client";

// The dimmed page behind a pop-up, and what closes it: a click on it, or Escape.

import { useEffect, useRef } from "react";

const UNSAVED = "Close without saving? What you changed here is lost.";

/**
 * A pop-up over the page. It closes on a click that both starts and ends on the dimmed page
 * around it: selecting text in a box and letting go of the mouse outside the pop-up does not
 * count. And on Escape, unless Escape was used inside it, as to close an open list. With
 * `unsaved`, it asks first; while `busy`, it stays open.
 */
export function Popup({ onClose, unsaved = false, busy = false, children }: { onClose(): void; unsaved?: boolean; busy?: boolean; children: React.ReactNode }) {
  /** The press on the mouse so far has stayed on the dimmed page. */
  const outside = useRef(false);
  const ask = useRef(() => {});
  useEffect(() => {
    ask.current = () => {
      if (!busy && (!unsaved || window.confirm(UNSAVED))) onClose();
    };
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing) ask.current();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return (
    <div
      className="cal-modal"
      role="presentation"
      onMouseDown={(e) => {
        outside.current = e.target === e.currentTarget;
      }}
      onMouseUp={(e) => {
        if (e.target !== e.currentTarget) outside.current = false;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && outside.current) ask.current();
        outside.current = false;
      }}
    >
      {children}
    </div>
  );
}
