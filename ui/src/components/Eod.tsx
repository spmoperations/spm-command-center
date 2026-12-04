"use client";

// Pieces of end-of-day reports (see server/eod.ts) shared by the person's own task page and the
// board's EOD tab: the day's name, the proof links and what the team made of a finished task.

import { parseDay } from "@/core/dates";
import type { EodItem } from "@/core/types";

/** "Thu, Dec 4". */
export const dayName = (day: string) => parseDay(day).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
/** "6:05 PM", in the timezone of whoever is looking. */
export const clock = (at: number) => new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/** A link shown short: its site and the start of its path, such as "docs.google.com/document/…". */
function shortLink(link: string): string {
  try {
    const url = new URL(link);
    const path = url.pathname.replace(/\/$/, "");
    const first = path.split("/").filter(Boolean)[0];
    return `${url.hostname.replace(/^www\./, "")}${first ? `/${first}${path.length > first.length + 1 ? "/…" : ""}` : ""}`;
  } catch {
    return link;
  }
}

/** The proof of a task: its links, opened in a new tab, and the note; for a task in Waiting, the note says what it waits on. */
export function Proof({ i }: { i: Pick<EodItem, "proof" | "note" | "status"> }) {
  if (i.status === "waiting")
    return (
      <span className="eod-prooflist">
        <span className="eod-wait">Waiting on: {i.note || "not said"}</span>
        {i.proof.map((link) => (
          <a key={link} href={link} target="_blank" rel="noopener noreferrer" title={link}>
            {shortLink(link)}
          </a>
        ))}
      </span>
    );
  if (!i.proof.length && !i.note) return <span className="muted eod-noproof">No proof added</span>;
  return (
    <span className="eod-prooflist">
      {i.proof.map((link) => (
        <a key={link} href={link} target="_blank" rel="noopener noreferrer" title={link}>
          {shortLink(link)}
        </a>
      ))}
      {i.note && <span className="eod-note">{i.note}</span>}
    </span>
  );
}

/** What the team made of a finished task: checked, sent back with why, or not looked at yet. */
export function Outcome({ i }: { i: EodItem }) {
  if (i.status === "waiting") return <span className="eod-outcome wait">Blocked</span>;
  if (i.status !== "done") return <span className="muted eod-outcome">Worked on</span>;
  if (i.outcome === "checked") return <span className="eod-outcome ok">Checked{i.outcomeBy ? ` by ${i.outcomeBy}` : ""}</span>;
  if (i.outcome === "sent_back") return <span className="eod-outcome back">Sent back{i.outcomeBy ? ` by ${i.outcomeBy}` : ""}: {i.outcomeNote}</span>;
  return <span className="muted eod-outcome">Waiting for a check</span>;
}
