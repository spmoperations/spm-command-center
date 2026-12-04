"use client";

// The end-of-day report on someone's own task page (see server/eod.ts): the tasks they finished
// today, each with proof, the others they worked on, and a few questions. And their reports of the
// last week, with what the team made of each finished task.

import { useEffect, useState } from "react";
import { clock, dayName, Outcome } from "@/components/Eod";
import { StatusPill } from "@/components/Tickets";
import { EOD_QUESTIONS, isLink, linksIn, MOST_ANSWER, MOST_LINKS, MOST_NOTE } from "@/core/eod";
import { parseDay } from "@/core/dates";
import type { EodInput, EodReport, MyTask } from "@/core/types";

interface Row {
  on: boolean;
  links: string;
  note: string;
}

/**
 * One task in the form: its name, and boxes for the proof. A finished task needs a link or a note;
 * a task in Waiting needs to say what it waits on (kept as its note); anything else is optional.
 */
function TaskProof({ t, row, kind, onChange }: { t: MyTask; row: Row; kind: "done" | "waiting" | "other"; onChange(row: Row): void }) {
  return (
    <div className={`eod-task ${row.on ? "on" : ""} ${kind}`}>
      <label className="eod-task-head">
        {kind === "other" ? <input type="checkbox" checked={row.on} onChange={(e) => onChange({ ...row, on: e.target.checked })} /> : <StatusPill status={kind} />}
        <span className="tk-num">{t.ticket}</span>
        <span className="eod-task-title">{t.title}</span>
      </label>
      {row.on && (
        <div className="eod-proof">
          {kind === "waiting" && (
            <label className="tk-field eod-waiting-on">
              <span>What are you waiting on, or blocked by?</span>
              <input className="f" value={row.note} maxLength={MOST_NOTE} placeholder="Who or what, and since when" onChange={(e) => onChange({ ...row, note: e.target.value })} />
            </label>
          )}
          <label className="tk-field">
            <span>{kind === "waiting" ? "Links (optional)" : `Proof: links, one per line${kind === "done" ? "" : " (optional)"}`}</span>
            <textarea className="f" rows={2} value={row.links} placeholder="https://docs.google.com/…" onChange={(e) => onChange({ ...row, links: e.target.value })} />
          </label>
          {kind !== "waiting" && (
            <label className="tk-field">
              <span>Note{kind === "done" ? ", if there is no link" : " (optional)"}</span>
              <input className="f" value={row.note} maxLength={MOST_NOTE} placeholder="What you did, in a line" onChange={(e) => onChange({ ...row, note: e.target.value })} />
            </label>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Today's report. What they finished today comes first and needs proof: a link or a note. Every
 * task in Waiting comes next and says what it waits on. They tick what else they worked on. Sent
 * again the same day, it replaces the one before.
 */
export function ReportForm({ tasks, day, report, onClose, send }: { tasks: MyTask[]; day: string; report: EodReport | null; onClose(): void; send(input: EodInput): Promise<void> }) {
  const dayStart = parseDay(day).getTime();
  const before = new Map((report?.items ?? []).map((i) => [i.taskId, i]));
  // Finished today, by them or anyone, and anything already in today's report as done.
  const done = tasks.filter((t) => t.status === "done" && ((t.doneAt ?? 0) >= dayStart || before.get(t.id)?.status === "done"));
  // Blocked: every one says what it waits on.
  const waiting = tasks.filter((t) => t.status === "waiting");
  const others = tasks.filter((t) => t.status !== "done" && t.status !== "waiting");
  const all = [...done, ...waiting, ...others];
  const [rows, setRows] = useState<Record<string, Row>>(() =>
    Object.fromEntries(
      all.map((t) => {
        const was = before.get(t.id);
        return [t.id, { on: done.includes(t) || waiting.includes(t) || Boolean(was), links: (was?.proof ?? []).join("\n"), note: was?.note ?? "" }];
      }),
    ),
  );
  const [answers, setAnswers] = useState<Record<string, string>>(() => ({ ...(report?.answers ?? {}) }));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose, busy]);
  const setRow = (id: string, row: Row) => {
    setRows((r) => ({ ...r, [id]: row }));
    setError(null);
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const items: EodInput["items"] = [];
    for (const t of all) {
      const row = rows[t.id];
      if (!row?.on) continue;
      const proof = linksIn(row.links);
      const bad = proof.find((l) => !isLink(l));
      if (bad) return setError(`"${bad.slice(0, 60)}" in ${t.ticket} is not a link. Paste the whole address, starting with https://.`);
      if (proof.length > MOST_LINKS) return setError(`Add at most ${MOST_LINKS} links to ${t.ticket}.`);
      if (done.includes(t) && !proof.length && !row.note.trim()) return setError(`Add a link or a note to show ${t.ticket} is done.`);
      if (waiting.includes(t) && !row.note.trim()) return setError(`Say what ${t.ticket} is waiting on.`);
      items.push({ taskId: t.id, proof, note: row.note.trim() });
    }
    const missing = EOD_QUESTIONS.find((q) => q.required && !(answers[q.key] ?? "").trim());
    if (missing) return setError(`Answer "${missing.label}"`);
    setBusy(true);
    setError(null);
    try {
      await send({ day, answers, items });
    } catch (failure) {
      setError((failure as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="cal-modal" role="presentation" onClick={() => !busy && onClose()}>
      <form className="panel tk-form eod-form" role="dialog" aria-modal="true" aria-label="Today's report" onClick={(e) => e.stopPropagation()} onSubmit={(e) => void submit(e)}>
        <h3>Your report for {dayName(day)}</h3>
        <p className="muted eod-help">The team reads it on their board. For each task you finished, add proof: a link to the doc, sheet or video, or a short note. For each task in Waiting, say what it waits on.{report ? " Sending it again replaces the one you sent." : ""}</p>

        <h4 className="eod-h">Finished today · {done.length}</h4>
        {done.length === 0 ? (
          <p className="muted eod-empty">Nothing marked Done today. Mark a task Done on your board, then add it here, or tick below what you worked on.</p>
        ) : (
          done.map((t) => <TaskProof key={t.id} t={t} row={rows[t.id]} kind="done" onChange={(row) => setRow(t.id, { ...row, on: true })} />)
        )}

        {waiting.length > 0 && (
          <>
            <h4 className="eod-h">Waiting · {waiting.length}</h4>
            {waiting.map((t) => (
              <TaskProof key={t.id} t={t} row={rows[t.id]} kind="waiting" onChange={(row) => setRow(t.id, { ...row, on: true })} />
            ))}
          </>
        )}

        {others.length > 0 && (
          <>
            <h4 className="eod-h">Also worked on</h4>
            {others.map((t) => (
              <TaskProof key={t.id} t={t} row={rows[t.id]} kind="other" onChange={(row) => setRow(t.id, row)} />
            ))}
          </>
        )}

        {EOD_QUESTIONS.map((q) => (
          <label key={q.key} className="tk-field">
            <span>
              {q.label}
              {q.required ? "" : " (optional)"}
            </span>
            <textarea className="f" rows={3} maxLength={MOST_ANSWER} value={answers[q.key] ?? ""} placeholder={q.hint} onChange={(e) => {
                const value = e.target.value;
                setAnswers((a) => ({ ...a, [q.key]: value }));
                setError(null);
              }}
            />
          </label>
        ))}

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="tk-form-foot">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy}>
            {busy ? "Sending…" : report ? "Send again" : "Send report"}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Their reports of the last week, newest first, with what the team made of each finished task. */
export function MyReports({ reports }: { reports: EodReport[] }) {
  if (!reports.length) return null;
  return (
    <section className="panel tk-person eod-mine" aria-label="Your reports">
      <div className="tk-col-head">
        <h3>Your reports</h3>
        <span className="num muted">{reports.length}</span>
      </div>
      <ul className="eod-days">
        {reports.map((r) => (
          <li key={r.id}>
            <div className="eod-day-head">
              <strong>{dayName(r.day)}</strong>
              <span className="muted">
                sent {clock(r.sentAt)}
                {r.updatedAt > r.sentAt ? `, changed ${clock(r.updatedAt)}` : ""}
              </span>
            </div>
            {r.items.length === 0 ? (
              <p className="muted eod-empty">No tasks in it.</p>
            ) : (
              <ul className="tk-lines">
                {r.items.map((i) => (
                  <li key={i.taskId} className="tk-line">
                    <span className="tk-num">{i.ticket}</span>
                    <span className="eod-task-title">{i.title}</span>
                    {i.status === "waiting" && <span className="eod-wait">Waiting on: {i.note}</span>}
                    <Outcome i={i} />
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
