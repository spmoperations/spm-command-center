// End-of-day reports. At the end of their day, someone on the team list sends a report from their
// own task page: the tasks they finished, each with proof (links such as a Google Doc, or a note),
// the other tasks they worked on, and answers to a few questions (core/eod.ts). The team reads the
// reports on the board's EOD tab: each finished task is checked, or sent back to In progress with
// why, which its history keeps and the person sees on their page. One report a person a day; it
// can be sent again that day, and a task whose proof is unchanged keeps what the team made of it.
import crypto from "node:crypto";
import { dayIsNear, EOD_QUESTIONS, isLink, MOST_ANSWER, MOST_LINKS, MOST_NOTE } from "@/core/eod";
import { isoDay } from "@/core/dates";
import type { EodItem, EodReport, TicketStatus } from "@/core/types";
import type { Db } from "./db";
import { failed, signedInAs, signInFirst } from "./http";
import { logEvent, setStatus, TEAM, ticketName, withoutRecordings } from "./tickets";

type Ctx = { db: Db; ownerId: string; now: Date };

const tidy = (text: unknown, most: number) =>
  String(text ?? "")
    .trim()
    .slice(0, most);
const uid = () => `r_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
/** The most tasks one report holds. */
const MOST_ITEMS = 100;

interface ReportRow {
  id: string;
  member_id: string;
  name: string;
  day: string;
  answers: Record<string, string>;
  sent_at: number;
  updated_at: number;
}

interface ItemRow {
  report_id: string;
  task_id: string;
  status: TicketStatus;
  proof: string[];
  note: string;
  outcome: EodItem["outcome"];
  outcome_note: string | null;
  outcome_by_name: string | null;
  outcome_at: number | null;
  number: number | null;
  title: string | null;
  done: boolean | null;
  now_status: TicketStatus | null;
}

/** The day `days` before `now`, YYYY-MM-DD. */
export const daysBefore = (now: Date, days: number) => isoDay(new Date(now.getTime() - days * 86_400_000));

/** Reports from `sinceDay` on (to `untilDay`, when given), newest day first, each task as it is now. `memberId` narrows them to one person. */
export async function reportsOf(db: Db, opts: { sinceDay: string; untilDay?: string; memberId?: string }): Promise<EodReport[]> {
  const reports = await db.query<ReportRow>(
    `select r.id, r.member_id, m.name, r.day, r.answers, r.sent_at, r.updated_at from eod_reports r join team_members m on m.id = r.member_id
     where r.owner_id = $1 and r.day >= $2 and ($3::text is null or r.member_id = $3) and ($4::text is null or r.day <= $4) order by r.day desc, m.name, r.id`,
    [TEAM, opts.sinceDay, opts.memberId ?? null, opts.untilDay ?? null],
  );
  if (!reports.length) return [];
  const items = await db.query<ItemRow>(
    `select i.report_id, i.task_id, i.status, i.proof, i.note, i.outcome, i.outcome_note, u.name as outcome_by_name, i.outcome_at,
       t.number, t.title, t.done, t.status as now_status
     from eod_items i left join tasks t on t.owner_id = $1 and t.id = i.task_id left join users u on u.id = i.outcome_by
     where i.owner_id = $1 and i.report_id in (select jsonb_array_elements_text($2::jsonb)) order by i.position, i.task_id`,
    [TEAM, JSON.stringify(reports.map((r) => r.id))],
  );
  return reports.map((r) => ({
    id: r.id,
    memberId: r.member_id,
    name: r.name,
    day: r.day,
    answers: r.answers ?? {},
    sentAt: Number(r.sent_at),
    updatedAt: Number(r.updated_at),
    items: items
      .filter((i) => i.report_id === r.id)
      .map((i) => ({
        taskId: i.task_id,
        ticket: ticketName(i.number),
        title: i.title === null ? "(task removed)" : withoutRecordings(i.title),
        status: i.status,
        statusNow: i.title === null ? null : i.done ? "done" : i.now_status && i.now_status !== "done" ? i.now_status : "open",
        proof: i.proof ?? [],
        note: i.note,
        outcome: i.outcome,
        outcomeNote: i.outcome_note,
        outcomeBy: i.outcome_by_name,
        outcomeAt: i.outcome_at === null ? null : Number(i.outcome_at),
      })),
  }));
}

/** Who sends reports: everyone on the team list with a task login, by name. */
export async function reportingPeople(db: Db): Promise<{ id: string; name: string }[]> {
  return db.query<{ id: string; name: string }>("select m.id, m.name from team_members m join task_logins l on l.member_id = m.id where m.owner_id = $1 order by m.name, m.id", [TEAM]);
}

/**
 * Someone on the team list sends their report for their day: { day, answers, items }. Only their
 * own tasks, and a finished task needs a link or a note to show it. Sending again that day
 * replaces the report; a task whose proof and note are unchanged keeps what the team made of it.
 */
export async function memberSendsReport(db: Db, member: { id: string; name: string }, input: { day?: unknown; answers?: unknown; items?: unknown }, now = new Date()): Promise<void> {
  const day = String(input.day ?? "");
  if (!dayIsNear(day, now)) throw new Error("A report is for today. Reload the page and send it again.");
  const given = (input.answers ?? {}) as Record<string, unknown>;
  const answers: Record<string, string> = {};
  for (const q of EOD_QUESTIONS) {
    const answer = tidy(given[q.key], MOST_ANSWER);
    if (q.required && !answer) throw new Error(`Answer "${q.label}"`);
    if (answer) answers[q.key] = answer;
  }
  const list = Array.isArray(input.items) ? input.items : [];
  if (list.length > MOST_ITEMS) throw new Error(`A report holds at most ${MOST_ITEMS} tasks.`);
  const mine = new Map(
    (
      await db.query<{ id: string; number: number | null; done: boolean; status: TicketStatus }>(
        "select id, number, done, status from tasks where owner_id = $1 and delegated_to = $2 and mode = 'professional'",
        [TEAM, member.id],
      )
    ).map((t) => [t.id, t]),
  );
  const items: { taskId: string; status: TicketStatus; proof: string[]; note: string }[] = [];
  for (const raw of list as { taskId?: unknown; proof?: unknown; note?: unknown }[]) {
    const task = mine.get(String(raw?.taskId ?? ""));
    if (!task) throw new Error("One of those tasks is no longer yours. Reload the page.");
    if (items.some((i) => i.taskId === task.id)) continue;
    const name = ticketName(task.number) || "a task";
    const proof = [...new Set((Array.isArray(raw.proof) ? raw.proof : []).map((l) => String(l).trim()).filter(Boolean))];
    const bad = proof.find((l) => !isLink(l));
    if (bad) throw new Error(`"${bad.slice(0, 80)}" is not a link. Paste the whole address, starting with https://.`);
    if (proof.length > MOST_LINKS) throw new Error(`Add at most ${MOST_LINKS} links to ${name}.`);
    const note = tidy(raw.note, MOST_NOTE);
    const status: TicketStatus = task.done ? "done" : task.status && task.status !== "done" ? task.status : "open";
    if (status === "done" && !proof.length && !note) throw new Error(`Add a link or a note to show ${name} is done.`);
    // A task in Waiting is blocked: its note says on what.
    if (status === "waiting" && !note) throw new Error(`Say what ${name} is waiting on.`);
    items.push({ taskId: task.id, status, proof, note });
  }
  // Every task of theirs in Waiting is in the report, saying what it waits on.
  const blocked = [...mine.values()].find((t) => !t.done && t.status === "waiting" && !items.some((i) => i.taskId === t.id));
  if (blocked) throw new Error(`Say what ${ticketName(blocked.number) || "your task in Waiting"} is waiting on.`);

  await db.transaction(async (tx) => {
    const at = now.getTime();
    const [report] = await tx.query<{ id: string }>(
      `insert into eod_reports (id, owner_id, member_id, day, answers, sent_at, updated_at) values ($1, $2, $3, $4, $5::jsonb, $6, $6)
       on conflict (owner_id, member_id, day) do update set answers = excluded.answers, updated_at = excluded.updated_at returning id`,
      [uid(), TEAM, member.id, day, JSON.stringify(answers), at],
    );
    await tx.run("delete from eod_items where report_id = $1 and task_id not in (select jsonb_array_elements_text($2::jsonb))", [report.id, JSON.stringify(items.map((i) => i.taskId))]);
    for (const [position, i] of items.entries()) {
      await tx.run(
        `insert into eod_items (report_id, owner_id, task_id, status, proof, note, position) values ($1, $2, $3, $4, $5::jsonb, $6, $7)
         on conflict (report_id, task_id) do update set status = excluded.status, proof = excluded.proof, note = excluded.note, position = excluded.position,
           outcome = case when eod_items.proof = excluded.proof and eod_items.note = excluded.note then eod_items.outcome end,
           outcome_note = case when eod_items.proof = excluded.proof and eod_items.note = excluded.note then eod_items.outcome_note end,
           outcome_by = case when eod_items.proof = excluded.proof and eod_items.note = excluded.note then eod_items.outcome_by end,
           outcome_at = case when eod_items.proof = excluded.proof and eod_items.note = excluded.note then eod_items.outcome_at end`,
        [report.id, TEAM, i.taskId, i.status, JSON.stringify(i.proof), i.note, position],
      );
    }
  });
}

/** One task of a report, held for this change. */
async function heldItem(c: Ctx, reportId: string, taskId: string) {
  const [item] = await c.db.query<{ task_id: string; outcome: EodItem["outcome"] }>(
    "select task_id, outcome from eod_items where owner_id = $1 and report_id = $2 and task_id = $3 for update",
    [TEAM, String(reportId), String(taskId)],
  );
  if (!item) throw new Error("That task is no longer in the report. Reload the page.");
  return item;
}

// Each action is one change a person makes on screen, as in repo.ts. They are added to its ACTIONS.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const EOD_ACTIONS: Record<string, (c: Ctx, ...args: any[]) => Promise<void>> = {
  /** Checks a task of a report: the proof shows it is done. `checked` false takes the check back. */
  async checkReportItem(c, reportId: string, taskId: string, checked = true) {
    const item = await heldItem(c, reportId, taskId);
    await c.db.run("update eod_items set outcome = $4, outcome_note = null, outcome_by = $5, outcome_at = $6 where owner_id = $1 and report_id = $2 and task_id = $3", [
      TEAM,
      reportId,
      taskId,
      checked ? "checked" : null,
      checked ? c.ownerId : null,
      checked ? c.now.getTime() : null,
    ]);
    if (checked && item.outcome !== "checked") await logEvent(c, taskId, "Checked in the end-of-day report");
  },
  /** Sends a task of a report back: it goes back to In progress, and its history says why. */
  async sendBackReportItem(c, reportId: string, taskId: string, why: string) {
    const reason = tidy(why, 300);
    if (!reason) throw new Error("Say why it goes back, so they know what to fix.");
    await heldItem(c, reportId, taskId);
    const [task] = await c.db.query<{ done: boolean; status: TicketStatus }>("select done, status from tasks where owner_id = $1 and id = $2 for update", [TEAM, taskId]);
    if (!task) throw new Error("That task no longer exists.");
    await c.db.run("update eod_items set outcome = 'sent_back', outcome_note = $4, outcome_by = $5, outcome_at = $6 where owner_id = $1 and report_id = $2 and task_id = $3", [
      TEAM,
      reportId,
      taskId,
      reason,
      c.ownerId,
      c.now.getTime(),
    ]);
    const moved = task.done || task.status !== "in_progress";
    if (moved) await setStatus(c, taskId, "in_progress");
    await logEvent(c, taskId, `${moved ? "Status: In progress · " : ""}Sent back from the end-of-day report: ${reason}`);
  },
};

/** A day as a report keeps it, YYYY-MM-DD, or null. */
export const asDay = (value: unknown): string | null => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T12:00:00Z`)) ? value : null);

/** Everyone's reports of one day, any day: the board keeps the last two weeks, this reads further back. */
export const reportsOn = (db: Db, day: string) => reportsOf(db, { sinceDay: day, untilDay: day });

/** ?day= Everyone's reports of that day, for the board's EOD tab, which keeps only the last two weeks itself. Logins only: { day, reports }. */
export async function boardReportsOn(request: Request, db: Db): Promise<Response> {
  const owner = await signedInAs(request, db);
  if (!owner) return signInFirst(request);
  try {
    const day = asDay(new URL(request.url).searchParams.get("day"));
    if (!day) return failed(new Error("Which day?"));
    return Response.json({ day, reports: await reportsOn(db, day) });
  } catch (error) {
    return failed(error, 500);
  }
}
