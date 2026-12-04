"use client";

// The team's end-of-day reports (see server/eod.ts), one day at a time: who has sent theirs and who
// has not, each person's answers, and each task they finished with its proof, to check or send back
// to In progress with why. Shared by everyone with a login; it opens on the newest day with reports.

import Link from "next/link";
import { useState } from "react";
import { clock, dayName, Outcome, Proof } from "@/components/Eod";
import { StatusPill } from "@/components/Tickets";
import { addDays, parseDay } from "@/core/dates";
import { EOD_QUESTIONS, toCheck } from "@/core/eod";
import type { EodItem, EodReport } from "@/core/types";
import { checkReportItem, sendBackReportItem, useApp } from "@/store/store";

/** How many days back the day picker goes: the board has the reports of the last two weeks. */
const DAYS_SHOWN = 14;

function TaskRow({ r, i }: { r: EodReport; i: EodItem }) {
  const [why, setWhy] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const done = i.status === "done";
  return (
    <li className={`eod-item ${done ? "finished" : ""} ${i.outcome ?? ""}`}>
      <div className="eod-item-main">
        <Link className="tk-num" href={`/tasks?task=${i.ticket}`} title="Open the task on the board">
          {i.ticket || "Task"}
        </Link>
        <span className="eod-task-title">{i.title}</span>
        {i.statusNow && <StatusPill status={i.statusNow} />}
      </div>
      <div className="eod-item-proof">
        <Proof i={i} />
      </div>
      <div className="eod-item-act">
        {done && !i.outcome && why === null && (
          <>
            <button className="btn primary" disabled={busy} onClick={() => void checkReportItem(r.id, i.taskId)}>
              Checked
            </button>
            <button className="btn" disabled={busy} onClick={() => setWhy("")}>
              Send back
            </button>
          </>
        )}
        {done && !i.outcome && why !== null && (
          <form
            className="eod-why"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!why.trim()) return;
              setBusy(true);
              const sent = await sendBackReportItem(r.id, i.taskId, why);
              setBusy(false);
              if (sent) setWhy(null);
            }}
          >
            <input className="f" autoFocus value={why} maxLength={300} placeholder="What is missing, so they know what to fix" onChange={(e) => setWhy(e.target.value)} aria-label={`Why ${i.ticket} goes back`} />
            <button className="btn primary" disabled={busy || !why.trim()}>
              Send back
            </button>
            <button type="button" className="linkbtn" onClick={() => setWhy(null)}>
              Cancel
            </button>
          </form>
        )}
        {(!done || i.outcome) && <Outcome i={i} />}
        {i.outcome === "checked" && (
          <button className="linkbtn" onClick={() => void checkReportItem(r.id, i.taskId, false)}>
            Undo
          </button>
        )}
      </div>
    </li>
  );
}

function ReportCard({ r }: { r: EodReport }) {
  const waiting = r.items.filter(toCheck).length;
  return (
    <section className="panel eod-card" aria-label={`${r.name}'s report`}>
      <div className="eod-card-head">
        <h3>{r.name}</h3>
        <span className="muted">
          sent {clock(r.sentAt)}
          {r.updatedAt > r.sentAt ? `, changed ${clock(r.updatedAt)}` : ""}
          {waiting > 0 && ` · ${waiting} to check`}
        </span>
      </div>
      <dl className="eod-answers">
        {EOD_QUESTIONS.filter((q) => r.answers[q.key]).map((q) => (
          <div key={q.key}>
            <dt>{q.label}</dt>
            <dd>{r.answers[q.key]}</dd>
          </div>
        ))}
      </dl>
      {r.items.length === 0 ? <p className="muted eod-empty">No tasks in this report.</p> : <ul className="eod-items">{r.items.map((i) => <TaskRow key={i.taskId} r={r} i={i} />)}</ul>}
    </section>
  );
}

export default function EodPage() {
  const app = useApp();
  const [picked, setPicked] = useState<string | null>(null);
  if (!app) return null;
  const { state, today, now } = app;
  const { reports, people } = state.eod;
  const days = Array.from({ length: DAYS_SHOWN }, (_, k) => addDays(now, -k));
  // Until a day is picked: today once anyone has sent theirs, else the newest day with reports (yesterday's, in the morning).
  const day = picked ?? (reports.some((r) => r.day === today) ? today : (reports.map((r) => r.day).sort().at(-1) ?? today));
  const ofDay = reports.filter((r) => r.day === day);
  const missing = people.filter((p) => !ofDay.some((r) => r.memberId === p.id));
  const waiting = ofDay.reduce((n, r) => n + r.items.filter(toCheck).length, 0);
  const yesterday = addDays(now, -1);
  const label = (d: string) => (d === today ? "Today" : d === yesterday ? "Yesterday" : dayName(d));
  const sentOn = (d: string) => reports.filter((r) => r.day === d).length;

  return (
    <section className="view">
      <div className="view-head">
        <div>
          <h2>End-of-day reports</h2>
          <div className="muted" style={{ fontSize: 14 }}>
            {ofDay.length} of {people.length} sent for {day === today ? "today" : day === yesterday ? "yesterday" : dayName(day)}
            {waiting > 0 && ` · ${waiting} finished ${waiting === 1 ? "task" : "tasks"} to check`}
          </div>
        </div>
        <div className="tk-filters">
          <select className="f" value={day} aria-label="Which day" onChange={(e) => setPicked(e.target.value)}>
            {days.map((d) => (
              <option key={d} value={d}>
                {label(d)}
                {sentOn(d) ? ` · ${sentOn(d)} sent` : ""}
              </option>
            ))}
          </select>
        </div>
      </div>

      {people.length === 0 ? (
        <p className="muted">Nobody sends reports yet. Everyone on the team list with a task login gets a &quot;Today&apos;s report&quot; button on their task page; give logins in Settings.</p>
      ) : (
        <>
          {missing.length > 0 && (
            <p className="eod-missing">
              <strong>No report yet:</strong> {missing.map((p) => p.name).join(", ")}
              {parseDay(day).getDay() === 0 || parseDay(day).getDay() === 6 ? " (a weekend day)" : ""}
            </p>
          )}
          {ofDay.length === 0 ? <p className="muted">Nobody has sent a report for this day.</p> : <div className="eod-cards">{ofDay.map((r) => <ReportCard key={r.id} r={r} />)}</div>}
        </>
      )}
    </section>
  );
}
