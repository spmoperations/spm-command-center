"use client";

// "Copy reminder" on the board (see core/chase.ts): one click copies a message for one person
// with all their open tasks, overdue first, each title linking back to the task, ready to paste
// in Slack. Copied as text and as HTML, so Slack keeps the links when it is pasted there.

import { reminderMessage, type ChaseTask } from "@/core/chase";
import type { Task } from "@/core/types";
import { toast, type App } from "@/store/store";
import { ticketName } from "./Tickets";

/** The name a person goes by in Slack, for the @ at the start: their linked Slack account's, else their name. */
function slackName(app: App, personId: string, name: string): string {
  if (!personId.startsWith("member:")) return name;
  const person = app.state.team.find((p) => p.id === personId.slice("member:".length));
  const id = person?.slackUserId;
  const account = id ? [...app.state.teamSlack, ...app.state.slackPeople].find((u) => u.id === id) : undefined;
  return account?.name ?? person?.name ?? name;
}

/** Copies the reminder for one person: `tasks` are theirs, of which only the open ones are listed. */
export async function copyReminder(app: App, personId: string, name: string, tasks: Task[]): Promise<void> {
  const open: ChaseTask[] = tasks
    .filter((t) => !t.done)
    .map((t) => {
      const ticket = ticketName(t.number);
      return { ticket, title: t.title, client: t.project, due: t.due, link: `${window.location.origin}/tasks?task=${encodeURIComponent(ticket)}` };
    });
  if (!open.length) return toast(`${name} has no open tasks.`);
  const { text, html } = reminderMessage(slackName(app, personId, name), open, app.today);
  try {
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": new Blob([text], { type: "text/plain" }), "text/html": new Blob([html], { type: "text/html" }) })]);
  } catch {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return toast("This browser did not allow copying. Try again, or use another browser.");
    }
  }
  toast(`Reminder for ${name} copied: ${open.length} open ${open.length === 1 ? "task" : "tasks"}. Paste it in Slack.`);
}

/** The button, for one person's open tasks. */
export function CopyReminder({ app, personId, name, tasks, label = "Copy reminder" }: { app: App; personId: string; name: string; tasks: Task[]; label?: string }) {
  const open = tasks.filter((t) => !t.done).length;
  if (!open) return null;
  return (
    <button className="btn chase-btn" title={`Copy a Slack message for ${name} with their ${open} open ${open === 1 ? "task" : "tasks"}`} onClick={() => void copyReminder(app, personId, name, tasks)}>
      {label}
    </button>
  );
}
