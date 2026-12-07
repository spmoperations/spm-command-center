// Chasing open tasks (see server/digest.ts): the "Copy reminder" message for one person, copied
// from the board, and the daily 9:00 digest posted in the team's channel. Shared by the page and
// the server. Plain code: no AI.

import { parseDay } from "./dates";

/** One open task, as a reminder lists it. */
export interface ChaseTask {
  /** Its name on the board, such as SPM-12. */
  ticket: string;
  title: string;
  client: string;
  /** YYYY-MM-DD, or "" for none. */
  due: string;
  /** The task on the dashboard. */
  link: string;
}

/** Someone with open tasks: their name, their Slack account (for a tag) and the tasks. */
export interface ChasePerson {
  name: string;
  slackId: string | null;
  tasks: ChaseTask[];
}

/** The digest goes out at 9:00 Amsterdam time on weekdays. */
export const DIGEST_ZONE = "Europe/Amsterdam";
export const DIGEST_HOUR = 9;

const zoned = new Intl.DateTimeFormat("en-US", { timeZone: DIGEST_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" });
const WEEKDAY: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

/** The day (YYYY-MM-DD), day of the week (Monday 1) and minutes since midnight at `now` in Amsterdam. */
export function inAmsterdam(now: Date): { day: string; weekday: number; minutes: number } {
  const part = Object.fromEntries(zoned.formatToParts(now).map((p) => [p.type, p.value]));
  return { day: `${part.year}-${part.month}-${part.day}`, weekday: WEEKDAY[part.weekday], minutes: Number(part.hour) * 60 + Number(part.minute) };
}

/** Whether the digest is due now: a weekday, 9:00 has come, and none went out today. */
export function digestIsDue(lastDay: string | null, now: Date): { due: boolean; day: string } {
  const { day, weekday, minutes } = inAmsterdam(now);
  return { due: weekday <= 5 && minutes >= DIGEST_HOUR * 60 && (lastDay === null || lastDay < day), day };
}

export const isOverdueOn = (t: Pick<ChaseTask, "due">, today: string) => t.due !== "" && t.due < today;

/** Overdue first, then by due date; those with no due date last. */
export function chaseOrder<T extends Pick<ChaseTask, "due" | "ticket">>(tasks: T[], today: string): T[] {
  const rank = (t: T) => (isOverdueOn(t, today) ? 0 : t.due ? 1 : 2);
  return [...tasks].sort((a, b) => rank(a) - rank(b) || a.due.localeCompare(b.due) || a.ticket.localeCompare(b.ticket, undefined, { numeric: true }));
}

/** "Tue, Dec 9". */
const dayName = (day: string) => parseDay(day).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

/** What a task's line says after its title: its client, and when it is due, or that it needs a date. */
function dueWords(t: ChaseTask, today: string): string {
  if (!t.due) return ", no due date, please add one";
  return `, due ${dayName(t.due)}${isOverdueOn(t, today) ? " :warning: overdue" : ""}`;
}
const clientWords = (t: ChaseTask) => (t.client ? ` (${t.client})` : "");

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * The reminder for one person, to paste into Slack: their open tasks, numbered, overdue first,
 * each title linking to the task. As plain text, and as HTML, which keeps the links when pasted.
 */
export function reminderMessage(handle: string, tasks: ChaseTask[], today: string): { text: string; html: string } {
  const list = chaseOrder(tasks, today);
  const head = `Hey @${handle}, quick check on your open tasks:`;
  const foot = ["Can you reply per number with: done / new ETA / blocked (+ by what)?", "Thanks!"];
  const text = [head, "", ...list.map((t, k) => `${k + 1}. ${t.title}${clientWords(t)}${dueWords(t, today)} ${t.link}`), "", ...foot].join("\n");
  const html = [
    `<p>${escapeHtml(head)}</p>`,
    `<ol>${list.map((t) => `<li><a href="${escapeHtml(t.link)}">${escapeHtml(t.title)}</a>${escapeHtml(clientWords(t) + dueWords(t, today))}</li>`).join("")}</ol>`,
    ...foot.map((line) => `<p>${escapeHtml(line)}</p>`),
  ].join("");
  return { text, html };
}

/** Text a Slack message link may not hold as it is. */
const slackSafe = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * The daily digest, as one Slack message: everyone with open tasks, tagged, with their tasks,
 * overdue first and marked. Nobody with open tasks: all clear.
 */
export function digestMessage(people: ChasePerson[], today: string): string {
  const busy = people.filter((p) => p.tasks.length > 0).sort((a, b) => a.name.localeCompare(b.name));
  if (!busy.length) return "Good morning team :sunny: All clear :white_check_mark: Nobody has open tasks today.";
  const blocks = busy.map((p) => {
    const list = chaseOrder(p.tasks, today);
    const overdue = list.filter((t) => isOverdueOn(t, today)).length;
    const who = p.slackId ? `<@${p.slackId}>` : `*${slackSafe(p.name)}*`;
    const title = (t: ChaseTask) => (t.link ? `<${t.link}|${slackSafe(t.title).replace(/\|/g, "/")}>` : slackSafe(t.title));
    const lines = list.map((t) => `• ${isOverdueOn(t, today) ? ":warning: " : ""}${title(t)}${slackSafe(clientWords(t))}${dueWords(t, today).replace(" :warning: overdue", " (overdue)")}`);
    return [`${who} (${list.length} open, ${overdue} overdue)`, ...lines].join("\n");
  });
  return ["Good morning team :sunny: Open tasks for today:", "", blocks.join("\n\n"), "", "Please reply in the thread per task: done / new ETA / blocked."].join("\n");
}
