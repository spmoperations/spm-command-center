"use client";

// "Send reminder" on the board (see server/digest.ts): one click, and one person is sent a Slack
// direct message with all their open tasks, overdue first, each title linking back to the task.
// It goes from the Slack account of whoever is signed in: Alex's when Alex clicks it, Jeremy's
// when Jeremy does.

import type { Task } from "@/core/types";
import { sendReminder, type App } from "@/store/store";

/** Why the reminder cannot be sent from this login, or null when it can. */
function cannotSend(app: App, personId: string, name: string): string | null {
  if (!app.state.connections.slack.connected) return "Connect your own Slack first, on the Connections page: the reminder is sent from it.";
  const person = app.state.people.find((p) => p.id === personId);
  if (!person) return null;
  if (person.notTold) return `${name} is not sent reminders on Slack from your login.`;
  if (!person.slack) return `${name} has no Slack account linked in Settings, so they cannot be sent a reminder.`;
  return null;
}

/** The button, for one person's tasks: `tasks` are theirs, of which the open ones are sent. */
export function SendReminder({ app, personId, name, tasks }: { app: App; personId: string; name: string; tasks: Task[] }) {
  const open = tasks.filter((t) => !t.done).length;
  if (!open) return null;
  const why = cannotSend(app, personId, name);
  const what = `${open} open ${open === 1 ? "task" : "tasks"}`;
  return (
    <button
      className="btn chase-btn"
      disabled={why !== null}
      title={why ?? `Send ${name} a Slack message from your own account with their ${what}`}
      onClick={() => {
        if (window.confirm(`Send ${name} a reminder of their ${what} on Slack, from your own account?`)) void sendReminder(personId, name);
      }}
    >
      Send reminder
    </button>
  );
}
