"use client";

// The team's end-of-day reports (see server/eod.ts), one day at a time: who has sent theirs and who
// has not, each person's answers, and each task they finished with its proof, to check or send back
// to In progress with why. Shared by everyone with a login; it opens on the newest day with reports.

import Link from "next/link";
import { useEffect, useState } from "react";
import { Seg } from "@/components/bits";
import { clock, dayName, Outcome, Proof } from "@/components/Eod";
import { StatusPill } from "@/components/Tickets";
import { addDays, parseDay } from "@/core/dates";
import { EOD_QUESTIONS, toCheck } from "@/core/eod";
import type { EodItem, EodReport } from "@/core/types";
import { checkReportItem, reportsOn, sendBackReportItem, useApp } from "@/store/store";

/** The board keeps the reports of the last two weeks; an older day is read when it is picked. */
const DAYS_KEPT = 14;

function TaskRow({ r, i, onChanged }: { r: EodReport; i: EodItem; onChanged(): void }) {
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
            <button className="btn primary" disabled={busy} onClick={() => void checkReportItem(r.id, i.taskId).then(onChanged)}>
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
              if (sent) {
                setWhy(null);
                onChanged();
              }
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
          <button className="linkbtn" onClick={() => void checkReportItem(r.id, i.taskId, false).then(onChanged)}>
            Undo
          </button>
        )}
      </div>
    </li>
  );
}

function ReportCard({ r, onChanged }: { r: EodReport; onChanged(): void }) {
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
      {r.items.length === 0 ? <p className="muted eod-empty">No tasks in this report.</p> : <ul className="eod-items">{r.items.map((i) => <TaskRow key={i.taskId} r={r} i={i} onChanged={onChanged} />)}</ul>}
    </section>
  );
}

export default function EodPage() {
  const app = useApp();
  const [picked, setPicked] = useState<string | null>(null);
  // Whose reports show: everyone's, or one person's (their id on the team list).
  const [who, setWho] = useState("all");
  // Older days than the board keeps, read when picked: undefined while reading.
  const [older, setOlder] = useState<Record<string, EodReport[] | undefined>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const now = app?.now;
  const oldestKept = now ? addDays(now, -(DAYS_KEPT - 1)) : "";
  const day = picked ?? (app ? (app.state.eod.reports.some((r) => r.day === app.today) ? app.today : (app.state.eod.reports.map((r) => r.day).sort().at(-1) ?? app.today)) : "");
  const kept = day >= oldestKept;

  const readOlder = (d: string) =>
    reportsOn(d).then(
      (list) => {
        setOlder((o) => ({ ...o, [d]: list }));
        setProblem(null);
      },
      (e: Error) => setProblem(e.message),
    );
  useEffect(() => {
    if (app && !kept && !(day in older)) void readOlder(day);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, kept]);

  if (!app || !now) return null;
  const { state, today } = app;
  const { people } = state.eod;
  const yesterday = addDays(now, -1);
  const ofDay = kept ? state.eod.reports.filter((r) => r.day === day) : (older[day] ?? null);
  const missing = ofDay ? people.filter((p) => !ofDay.some((r) => r.memberId === p.id)) : [];
  // Everyone who sends reports, and anyone who sent one that day without a login now.
  const names = [...people, ...(ofDay ?? []).filter((r) => !people.some((p) => p.id === r.memberId)).map((r) => ({ id: r.memberId, name: r.name }))].sort((a, b) => a.name.localeCompare(b.name));
  const shown = (ofDay ?? []).filter((r) => who === "all" || r.memberId === who);
  const whoName = names.find((p) => p.id === who)?.name ?? "";
  const waiting = (ofDay ?? []).reduce((n, r) => n + r.items.filter(toCheck).length, 0);
  // A change to an older day's report is read again, as the board keeps only the last two weeks.
  const changed = () => {
    if (!kept) void readOlder(day);
  };
  const name = day === today ? "today" : day === yesterday ? "yesterday" : dayName(day);

  return (
    <section className="view">
      <div className="view-head">
        <div>
          <h2>End-of-day reports</h2>
          <div className="muted" style={{ fontSize: 14 }}>
            {ofDay ? `${ofDay.length} of ${people.length} sent for ${name}` : `Reading ${name}…`}
            {waiting > 0 && ` · ${waiting} finished ${waiting === 1 ? "task" : "tasks"} to check`}
          </div>
        </div>
        <div className="tk-filters eod-pick">
          <select className="f" value={who} aria-label="Whose reports" onChange={(e) => setWho(e.target.value)}>
            <option value="all">Everyone</option>
            {names.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <Seg<string>
            value={day === today || day === yesterday ? day : ""}
            label="Which day"
            onChange={setPicked}
            options={[
              [today, "Today"],
              [yesterday, "Yesterday"],
            ]}
          />
          <input className="f" type="date" value={day} max={today} aria-label="Pick a day" onChange={(e) => e.target.value && setPicked(e.target.value)} />
        </div>
      </div>

      {problem && (
        <p className="login-error" role="alert">
          Could not read that day: {problem}
        </p>
      )}
      {people.length === 0 ? (
        <p className="muted">Nobody sends reports yet. Everyone on the team list with a task login sends theirs from the EOD tab of their task page; give logins in Settings.</p>
      ) : !ofDay ? (
        <p className="loading">Loading…</p>
      ) : (
        <>
          {who === "all" && missing.length > 0 && (
            <p className="eod-missing">
              <strong>No report yet:</strong> {missing.map((p) => p.name).join(", ")}
              {parseDay(day).getDay() === 0 || parseDay(day).getDay() === 6 ? " (a weekend day)" : ""}
            </p>
          )}
          {shown.length === 0 ? (
            <p className="muted">{who === "all" ? `Nobody has sent a report for ${name}.` : `${whoName || "They"} sent no report for ${name}.`}</p>
          ) : (
            <div className="eod-cards">
              {shown.map((r) => (
                <ReportCard key={r.id} r={r} onChanged={changed} />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
