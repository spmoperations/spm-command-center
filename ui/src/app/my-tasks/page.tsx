"use client";

// The page of someone on the team list who signs in to see their own tasks (see
// server/task-logins.ts): the tickets given to them, and nothing else of the dashboard. Like the
// board, in four columns by status or as a list, with filters. When the owner allowed it, they
// also send the owner tasks from here, and see how far those have got. It reads only
// /api/my-tasks, never the dashboard's data, and stands alone without its tabs (Shell.tsx).

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Seg } from "@/components/bits";
import { ThemeToggle } from "@/components/Shell";
import { LineChip, StatusPill } from "@/components/Tickets";
import { PRIORITIES, PRIORITY_NAME, TASK_LINE_NAME, TASK_LINES, TICKET_STATUS_NAME, TICKET_STATUSES } from "@/core/config";
import { addDays, dueLabel, isOverdue, isoDay, parseDay, soonestDue } from "@/core/dates";
import type { EodInput, EodReport, MyTask, MyTasksAnswer, Priority, SentTask, TaskLine, TicketStatus } from "@/core/types";
import { MyEod, ReportForm } from "./Report";

type Mine = MyTasksAnswer;

/** Which way the page was last looked at, kept in this browser only. */
const VIEW_KEY = "cc-my-tasks-view";
type View = "board" | "list";

type DueWhen = "all" | "overdue" | "today" | "week";
const DUE_NAME: Record<DueWhen, string> = { all: "Any due date", overdue: "Overdue", today: "Due today", week: "Due in the next 7 days" };

async function ask(init?: RequestInit, path = "/api/my-tasks"): Promise<Mine & { ticket?: string }> {
  const res = await fetch(path, { cache: "no-store", ...init });
  const data = await res.json().catch(() => ({}));
  // Signed out, or the login was changed or taken away: back to the login page.
  if (res.status === 401) {
    // A full page load on purpose, as in the store's signOut.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/login");
    throw new Error("Please sign in.");
  }
  if (!res.ok) throw Object.assign(new Error(data.error ?? `The server answered ${res.status}`), { status: res.status });
  return data as Mine;
}

/** A request that did not reach the server, or that the host gave up on before the server answered: worth one more try. */
const worthRetrying = (error: unknown) => error instanceof TypeError || [502, 503, 504].includes((error as { status?: number }).status ?? 0);

/**
 * A status changed on this page, kept on top of what the server sends until an answer comes
 * that was asked for after the server confirmed it. With several changes made quickly, the
 * answers can arrive out of order, and an earlier one would otherwise put a status back on
 * screen as if it had not been changed.
 */
interface Ahead {
  id: string;
  status: TicketStatus;
  doneAt: number | null;
  /** When the server confirmed it, counted as `confirmedCount`. Null while on its way. */
  confirmed: number | null;
}

/** A status change, as it is made: on its way. */
const madeNow = (id: string, status: TicketStatus): Ahead => ({ id, status, doneAt: Date.now(), confirmed: null });

const withAhead = (mine: Mine, ahead: Ahead[]): Mine =>
  ahead.length === 0
    ? mine
    : {
        ...mine,
        tasks: mine.tasks.map((t) => {
          const last = ahead.filter((a) => a.id === t.id).pop();
          return last ? { ...t, status: last.status, doneAt: last.status === "done" ? (t.doneAt ?? last.doneAt) : null } : t;
        }),
      };

async function signOut() {
  try {
    await fetch("/api/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  } finally {
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/login");
  }
}

const never = () => () => {};
const soonestFirst = (a: MyTask, b: MyTask) => soonestDue(a.due, b.due) || a.ticket.localeCompare(b.ticket, undefined, { numeric: true });
const newestDoneFirst = (a: MyTask, b: MyTask) => (b.doneAt ?? 0) - (a.doneAt ?? 0);

function StatusSelect({ t, onStatus }: { t: MyTask; onStatus(status: TicketStatus): void }) {
  return (
    <select className={`f tk-status-select tk-${t.status}`} value={t.status} aria-label={`Status of ${t.title}`} onChange={(e) => onStatus(e.target.value as TicketStatus)}>
      {TICKET_STATUSES.map((s) => (
        <option key={s} value={s}>
          {TICKET_STATUS_NAME[s]}
        </option>
      ))}
    </select>
  );
}

const PriorityChip = ({ pri }: { pri: Priority }) => <span className={`chip my-pri p-${pri}`}>{PRIORITY_NAME[pri]}</span>;

function Due({ t, today }: { t: MyTask; today: string }) {
  const due = dueLabel(t.due, today);
  return <span className={`due ${t.status === "done" ? "" : due.tone}`}>{t.status === "done" ? "Done" : due.text}</span>;
}

/** A task that comes back on the same days each week (see server/repeats.ts). */
const RepeatsChip = ({ text }: { text: string }) => (
  <span className="chip rp-chip">
    <span aria-hidden="true">↻ </span>
    {text}
  </span>
);

/** One ticket in a column of the board. It can be dragged to another column. */
function Card({ t, today, onOpen, onStatus }: { t: MyTask; today: string; onOpen(): void; onStatus(status: TicketStatus): void }) {
  return (
    <article
      className={`tk-card ${t.status === "done" ? "done" : ""}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", t.id);
        e.dataTransfer.effectAllowed = "move";
      }}
    >
      <div className="tk-card-top">
        <button className="tk-title" onClick={onOpen}>
          {t.title}
        </button>
      </div>
      {t.client && <span className="chip">{t.client}</span>}
      {t.repeats && <RepeatsChip text={t.repeats} />}
      <div className="tk-meta">
        <StatusSelect t={t} onStatus={onStatus} />
        <Due t={t} today={today} />
      </div>
      <div className="tk-foot">
        <PriorityChip pri={t.pri} />
        <span className="tk-num">{t.ticket}</span>
      </div>
    </article>
  );
}

/** One ticket as a row, in the list. */
function Line({ t, today, onOpen, onStatus }: { t: MyTask; today: string; onOpen(): void; onStatus(status: TicketStatus): void }) {
  return (
    <li className={`tk-line ${t.status === "done" ? "done" : ""}`}>
      <span className="tk-num">{t.ticket}</span>
      <button className="tk-title" onClick={onOpen}>
        {t.title}
      </button>
      {t.client && <span className="chip">{t.client}</span>}
      {t.repeats && <RepeatsChip text={t.repeats} />}
      <PriorityChip pri={t.pri} />
      <StatusSelect t={t} onStatus={onStatus} />
      <Due t={t} today={today} />
    </li>
  );
}

/** A ticket opened: everything there is to know about it, and its status to change. */
function Detail({ t, today, onClose, onStatus }: { t: MyTask; today: string; onClose(): void; onStatus(status: TicketStatus): void }) {
  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);
  const day = t.due ? parseDay(t.due).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) : "No due date";
  return (
    <div className="cal-modal" role="presentation" onClick={onClose}>
      <div className="panel tk-form" role="dialog" aria-modal="true" aria-label={t.title} onClick={(e) => e.stopPropagation()}>
        <h3>
          {t.ticket && <span className="tk-num">{t.ticket} </span>}
          {t.title}
        </h3>
        <dl className="my-facts">
          <div>
            <dt>Status</dt>
            <dd>
              <StatusSelect t={t} onStatus={onStatus} />
            </dd>
          </div>
          <div>
            <dt>Due</dt>
            <dd>
              {day} {t.status !== "done" && dueLabel(t.due, today).tone === "over" && <Due t={t} today={today} />}
            </dd>
          </div>
          <div>
            <dt>Priority</dt>
            <dd>
              <PriorityChip pri={t.pri} />
            </dd>
          </div>
          {t.client && (
            <div>
              <dt>Client</dt>
              <dd>{t.client}</dd>
            </div>
          )}
          {t.from && (
            <div>
              <dt>From</dt>
              <dd>{t.from}</dd>
            </div>
          )}
          {t.repeats && (
            <div>
              <dt>Repeats</dt>
              <dd>{t.repeats.replace(/^Repeats /, "")}, a new task each time at 6:00 CET</dd>
            </div>
          )}
        </dl>
        {t.description ? <p className="my-desc">{t.description}</p> : <p className="my-desc muted">No description.</p>}
        <div className="tk-form-foot">
          <button className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

/** First name only, as a person is spoken of: "Jeremy". */
const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

/**
 * The form for a new task: what it is, the details, when it is due, and Agency, Consulting or
 * Sales. Sent to the owner (`to`), or, with `to` null, added for themselves.
 */
function SendForm({ to, onClose, onSent }: { to: string | null; onClose(): void; onSent(answer: Mine & { ticket?: string }): void }) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [due, setDue] = useState("");
  const [line, setLine] = useState<TaskLine | "">("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose, busy]);
  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return setError("Give the task a title.");
    setBusy(true);
    setError(null);
    try {
      onSent(await ask({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title, description, due, line }) }, to ? "/api/my-tasks/send" : "/api/my-tasks/add"));
    } catch (failure) {
      setError((failure as Error).message);
      setBusy(false);
    }
  }
  return (
    <div className="cal-modal" role="presentation" onClick={() => !busy && onClose()}>
      <form className="panel tk-form my-send" role="dialog" aria-modal="true" aria-label={to ? `Send ${firstName(to)} a task` : "Add a task for yourself"} onClick={(e) => e.stopPropagation()} onSubmit={(e) => void send(e)}>
        <h3>{to ? `Send ${firstName(to)} a task` : "Add a task for yourself"}</h3>
        <p className="muted my-send-help">{to ? `It goes on ${firstName(to)}'s board, marked as sent by you. You see below how far it has got.` : "It goes on your board as Open, and the team sees it on theirs as yours."}</p>
        <label className="tk-field">
          <span>What needs doing</span>
          <input
            className="f"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setError(null);
            }}
            maxLength={300} placeholder="Such as: review the Q4 proposal" autoFocus />
        </label>
        <label className="tk-field">
          <span>Details</span>
          <textarea className="f" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={4000} rows={4} placeholder="Anything that helps: links, context, what done looks like" />
        </label>
        <div className="tk-grid">
          <label className="tk-field">
            <span>Due</span>
            <input className="f" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </label>
          <label className="tk-field">
            <span>Agency, Consulting or Sales</span>
            <select className={`f line-pick ${line ? `line-${line}` : ""}`} value={line} onChange={(e) => setLine(e.target.value as TaskLine | "")}>
              <option value="">Not set</option>
              {TASK_LINES.map((l) => (
                <option key={l} value={l}>
                  {TASK_LINE_NAME[l]}
                </option>
              ))}
            </select>
          </label>
        </div>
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
            {busy ? (to ? "Sending…" : "Adding…") : to ? `Send to ${firstName(to)}` : "Add task"}
          </button>
        </div>
      </form>
    </div>
  );
}

/** What they sent the owner lately, newest first, and how far each has got. */
function SentList({ to, sent, today }: { to: string; sent: SentTask[]; today: string }) {
  return (
    <section className="panel tk-person my-sent" aria-label={`Sent to ${firstName(to)}`}>
      <div className="tk-col-head">
        <h3>Sent to {firstName(to)}</h3>
        <span className="num muted">{sent.length}</span>
      </div>
      {sent.length === 0 ? (
        <p className="muted tk-empty">Nothing sent yet. What you send shows here, with how far it has got.</p>
      ) : (
        <ul className="tk-lines">
          {sent.map((t) => {
            const due = dueLabel(t.due, today);
            return (
              <li key={t.id} className={`tk-line ${t.status === "done" ? "done" : ""}`}>
                <span className="tk-num">{t.ticket}</span>
                <span className="tk-title">{t.title}</span>
                {t.line && <LineChip line={t.line} />}
                <StatusPill status={t.status} />
                <span className={`due ${t.status === "done" ? "" : due.tone}`}>{t.status === "done" ? "Done" : due.text}</span>
                <span className="muted">Sent {new Date(t.sentAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default function MyTasksPage() {
  const [mine, setMine] = useState<Mine | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A status change that did not go through: it stays until closed, whatever is changed after it.
  const [failed, setFailed] = useState<string | null>(null);
  const ahead = useRef<Ahead[]>([]);
  const confirmedCount = useRef(0);
  const saving = useRef(0);
  const [view, setViewNow] = useState<View>(() => {
    try {
      return window.localStorage.getItem(VIEW_KEY) === "list" ? "list" : "board";
    } catch {
      return "board";
    }
  });
  const [words, setWords] = useState("");
  const [client, setClient] = useState("all");
  const [pri, setPri] = useState<"all" | Priority>("all");
  const [due, setDue] = useState<DueWhen>("all");
  const [showDone, setShowDone] = useState(false);
  const [over, setOver] = useState<TicketStatus | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  // The form for a task of their own open on screen.
  const [adding, setAdding] = useState(false);
  // Today's end-of-day report open on screen (see Report.tsx).
  const [reporting, setReporting] = useState(false);
  // Which tab of their page shows: their tasks, or their end-of-day reports.
  const [section, setSection] = useState<"tasks" | "eod">("tasks");
  const [notice, setNotice] = useState<string | null>(null);
  // The ticket a Slack message linked to, such as ?task=SPM-12, opens once, until it is closed.
  const [linkSeen, setLinkSeen] = useState(false);
  const query = useSyncExternalStore(never, () => window.location.search, () => "");
  const picked = new URLSearchParams(query).get("task");

  /** Shows an answer asked for when `askedAt` changes had been confirmed, with the changes it may not have yet on top. */
  const show = useCallback((answer: Mine, askedAt: number) => {
    ahead.current = ahead.current.filter((a) => a.confirmed === null || a.confirmed > askedAt);
    setMine(withAhead(answer, ahead.current));
  }, []);

  const load = useCallback(() => {
    const askedAt = confirmedCount.current;
    return ask().then(
      (answer) => {
        show(answer, askedAt);
        setError(null);
      },
      (e: Error) => setError(e.message),
    );
  }, [show]);

  useEffect(() => {
    void load();
    // Back on the page: read again, in case the team changed something meanwhile.
    const back = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", back);
    // Closing the page while a change is on its way could stop it reaching the server: the browser asks first.
    const leaving = (event: BeforeUnloadEvent) => {
      if (saving.current > 0) event.preventDefault();
    };
    window.addEventListener("beforeunload", leaving);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("beforeunload", leaving);
    };
  }, [load]);

  const setView = (v: View) => {
    setViewNow(v);
    try {
      window.localStorage.setItem(VIEW_KEY, v);
    } catch {
      // Not kept: it starts as the board next time.
    }
  };

  async function setStatus(id: string, status: TicketStatus) {
    const task = mine?.tasks.find((t) => t.id === id);
    if (!task || task.status === status) return;
    // Shown at once, and kept on screen until the server's answers have it (see Ahead).
    const change = madeNow(id, status);
    ahead.current = [...ahead.current, change];
    setMine((m) => (m ? withAhead(m, ahead.current) : m));
    saving.current += 1;
    const askedAt = confirmedCount.current;
    const post = () => ask({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, status }) });
    try {
      let answer: Mine;
      try {
        answer = await post();
      } catch (e) {
        // Setting a status twice is harmless: a second time changes nothing.
        if (!worthRetrying(e)) throw e;
        await new Promise((resolve) => setTimeout(resolve, 1500));
        answer = await post();
      }
      change.confirmed = ++confirmedCount.current;
      show(answer, askedAt);
    } catch (e) {
      ahead.current = ahead.current.filter((a) => a !== change);
      const why = e instanceof TypeError ? "the connection dropped" : (e as Error).message.replace(/\.$/, "");
      setFailed(`${task.ticket} was not moved to ${TICKET_STATUS_NAME[status]} (${why}). Please try again.`);
      // The page as the server has it, with the other changes still on their way on top.
      void load();
    } finally {
      saving.current -= 1;
    }
  }

  const open = (id: string) => {
    setOpenId(id);
    setLinkSeen(true);
  };
  const close = useCallback(() => {
    setOpenId(null);
    setLinkSeen(true);
    if (window.location.search) window.history.replaceState(null, "", window.location.pathname);
  }, []);

  // In the browser only, once the tasks are in: the server never draws them, nor the date.
  const today = mine ? isoDay(new Date()) : "";
  // Their report for their own day, once sent.
  const todayReport = mine?.reports?.find((r) => r.day === today) ?? null;
  const tasks = mine?.tasks ?? [];
  const clients = [...new Set(tasks.map((t) => t.client).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const typed = words.trim().toLowerCase();
  const weekEnd = mine ? addDays(new Date(), 7) : "";
  const shown = tasks.filter(
    (t) =>
      (!typed || `${t.ticket} ${t.title} ${t.description} ${t.client}`.toLowerCase().includes(typed)) &&
      (client === "all" || t.client === client) &&
      (pri === "all" || t.pri === pri) &&
      (due === "all" || (due === "overdue" ? t.status !== "done" && isOverdue(t.due, today) : due === "today" ? t.due === today : t.due !== "" && t.due >= today && t.due <= weekEnd)),
  );
  const filtering = Boolean(typed) || client !== "all" || pri !== "all" || due !== "all";
  const openOnes = tasks.filter((t) => t.status !== "done");
  const overdue = openOnes.filter((t) => isOverdue(t.due, today)).length;
  const opened = tasks.find((t) => t.id === openId) ?? (!linkSeen && picked ? tasks.find((t) => t.ticket === picked) : undefined) ?? null;
  const column = (s: TicketStatus) => shown.filter((t) => t.status === s).sort(s === "done" ? newestDoneFirst : soonestFirst);
  const listOpen = shown.filter((t) => t.status !== "done").sort(soonestFirst);
  const listDone = shown.filter((t) => t.status === "done").sort(newestDoneFirst);

  return (
    <>
      <header className="top">
        <div className="top-inner">
          <div className="brand-row">
            <div className="brand-left">
              <div>
                <h1>Your tasks</h1>
                {/* Written in the browser, in its own timezone, once the tasks are in. */}
                <div className="date">{mine ? new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }) : " "}</div>
              </div>
            </div>
            <div className="brand-meta">
              {mine && <span className="signed-in">{mine.name}</span>}
              <ThemeToggle />
              <button className="linkbtn" onClick={() => void signOut()}>
                Sign out
              </button>
            </div>
          </div>
        </div>
      </header>
      <main className="wrap my-tasks">
        {error && (
          <p className="login-error" role="alert">
            {error}
          </p>
        )}
        {failed && (
          <p className="login-error my-failed" role="alert">
            <span>{failed}</span>
            <button className="linkbtn" onClick={() => setFailed(null)}>
              Close
            </button>
          </p>
        )}
        {!mine && !error && <p className="loading">Loading…</p>}
        {notice && (
          <p className="my-notice" role="status">
            {notice}
          </p>
        )}
        {mine && (
          <div className="my-tabs">
            <Seg<"tasks" | "eod">
              value={section}
              label="Your page"
              onChange={setSection}
              options={[
                ["tasks", "Tasks"],
                ["eod", todayReport ? "EOD" : "EOD · not sent today"],
              ]}
            />
          </div>
        )}
        {mine && section === "eod" && (
          <MyEod
            reports={mine.reports ?? []}
            today={today}
            onWrite={() => setReporting(true)}
            load={async (day) => ((await ask(undefined, `/api/my-tasks/eod?day=${encodeURIComponent(day)}`)) as unknown as { report: EodReport | null }).report}
          />
        )}
        {mine && section === "tasks" && (
          <>
            <div className="view-head">
              <div className="muted my-intro">
                {openOnes.length} open {openOnes.length === 1 ? "task" : "tasks"}
                {overdue > 0 && <strong className="due over"> · {overdue} overdue</strong>}. Change a task&apos;s status as you work on it: the team sees it on their board straight away.
                <span className="eod-state">
                  {todayReport ? ` Today's report: sent at ${new Date(todayReport.updatedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}.` : " Today's report: not sent yet. "}
                  {!todayReport && (
                    <button className="linkbtn" onClick={() => setSection("eod")}>
                      Open EOD
                    </button>
                  )}
                </span>
              </div>
              <button className="btn primary my-send-btn" onClick={() => setAdding(true)}>
                + New task
              </button>
              {mine.send && (
                <button className="btn my-send-btn" onClick={() => setSending(true)}>
                  Send {firstName(mine.send.to)} a task
                </button>
              )}
              <div className="tk-filters">
                <Seg
                  value={view}
                  label="Show your tasks"
                  onChange={setView}
                  options={[
                    ["board", "Board"],
                    ["list", "List"],
                  ]}
                />
                <input className="f my-search" type="search" value={words} onChange={(e) => setWords(e.target.value)} placeholder="Search" aria-label="Search your tasks" />
                <select className="f" value={due} aria-label="Due" onChange={(e) => setDue(e.target.value as DueWhen)}>
                  {(Object.keys(DUE_NAME) as DueWhen[]).map((d) => (
                    <option key={d} value={d}>
                      {DUE_NAME[d]}
                    </option>
                  ))}
                </select>
                <select className="f" value={pri} aria-label="Priority" onChange={(e) => setPri(e.target.value as "all" | Priority)}>
                  <option value="all">Any priority</option>
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {PRIORITY_NAME[p]} priority
                    </option>
                  ))}
                </select>
                {clients.length > 0 && (
                  <select className="f" value={client} aria-label="Client" onChange={(e) => setClient(e.target.value)}>
                    <option value="all">All clients</option>
                    {clients.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                )}
                {filtering && (
                  <button
                    className="linkbtn"
                    onClick={() => {
                      setWords("");
                      setClient("all");
                      setPri("all");
                      setDue("all");
                    }}
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {view === "board" ? (
              <div className="tk-board">
                {TICKET_STATUSES.map((s) => {
                  const list = column(s);
                  return (
                    <div
                      key={s}
                      className={`panel tk-col ${over === s ? "over" : ""}`}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setOver(s);
                      }}
                      onDragLeave={() => setOver(null)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setOver(null);
                        void setStatus(e.dataTransfer.getData("text/plain"), s);
                      }}
                    >
                      <div className="tk-col-head">
                        <StatusPill status={s} />
                        <span className="num muted">{list.length}</span>
                      </div>
                      {list.map((t) => (
                        <Card key={t.id} t={t} today={today} onOpen={() => open(t.id)} onStatus={(st) => void setStatus(t.id, st)} />
                      ))}
                      {list.length === 0 && <p className="muted tk-empty">{s === "done" ? "Nothing done in the last two weeks." : "Nothing here."}</p>}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="panel tk-person">
                {listOpen.length > 0 ? (
                  <ul className="tk-lines">
                    {listOpen.map((t) => (
                      <Line key={t.id} t={t} today={today} onOpen={() => open(t.id)} onStatus={(st) => void setStatus(t.id, st)} />
                    ))}
                  </ul>
                ) : (
                  <p className="muted tk-empty">{filtering ? "Nothing open matches." : "Nothing on your plate right now."}</p>
                )}
                {listDone.length > 0 && (
                  <button className="sg-more" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
                    {showDone ? "Hide what is done" : `Show the ${listDone.length} done in the last two weeks`}
                  </button>
                )}
                {showDone && (
                  <ul className="tk-lines">
                    {listDone.map((t) => (
                      <Line key={t.id} t={t} today={today} onOpen={() => open(t.id)} onStatus={(st) => void setStatus(t.id, st)} />
                    ))}
                  </ul>
                )}
              </div>
            )}
          </>
        )}
        {mine?.send && section === "tasks" && <SentList to={mine.send.to} sent={mine.send.sent} today={today} />}
        {reporting && mine && (
          <ReportForm
            tasks={mine.tasks}
            day={today}
            report={todayReport}
            onClose={() => setReporting(false)}
            send={async (input: EodInput) => {
              const answer = await ask({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }, "/api/my-tasks/eod");
              // Status changes still on their way stay on screen (see Ahead).
              setMine(withAhead(answer, ahead.current));
              setReporting(false);
              setNotice("Today's report is sent. The team sees it on their board; you can change it until the end of your day.");
            }}
          />
        )}
        {opened && <Detail key={opened.id} t={opened} today={today} onClose={close} onStatus={(st) => void setStatus(opened.id, st)} />}
        {adding && mine && (
          <SendForm
            to={null}
            onClose={() => setAdding(false)}
            onSent={({ ticket, ...answer }) => {
              // Status changes still on their way stay on screen (see Ahead).
              setMine(withAhead(answer, ahead.current));
              setAdding(false);
              setNotice(`Added to your tasks${ticket ? ` as ${ticket}` : ""}.`);
            }}
          />
        )}
        {sending && mine?.send && (
          <SendForm
            to={mine.send.to}
            onClose={() => setSending(false)}
            onSent={({ ticket, ...answer }) => {
              // Status changes still on their way stay on screen (see Ahead).
              setMine(withAhead(answer, ahead.current));
              setSending(false);
              setNotice(`Sent to ${firstName(answer.send?.to ?? "")}${ticket ? ` as ${ticket}` : ""}.`);
            }}
          />
        )}
      </main>
    </>
  );
}
