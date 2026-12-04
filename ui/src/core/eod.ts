// End-of-day reports (see server/eod.ts): what a report asks, and the rules for its links and its
// day. Shared by the person's task page, which fills it in, and the server, which checks it.

/** The questions every report asks, in order. `key` is how the answer is kept, so a question's words can change. */
export const EOD_QUESTIONS = [
  { key: "done", label: "What did you get done today?", hint: "In a few lines, including anything that is not a task here.", required: true },
  { key: "blocked", label: "Is anything else stopping you?", hint: "Anything that is not one of your tasks above. Leave it empty if nothing is.", required: false },
  { key: "next", label: "What will you work on next?", hint: "Your plan for your next working day.", required: true },
] as const;

export type EodQuestionKey = (typeof EOD_QUESTIONS)[number]["key"];

/** The most links a task's proof holds, and the longest an answer or a note may be. */
export const MOST_LINKS = 5;
export const MOST_ANSWER = 2000;
export const MOST_NOTE = 500;

/** A link a person can open: http or https, with a host. */
export function isLink(text: string): boolean {
  try {
    const url = new URL(text.trim());
    return (url.protocol === "https:" || url.protocol === "http:") && url.hostname.includes(".");
  } catch {
    return false;
  }
}

/** The links typed into a proof box: one per line or separated by spaces, each once. */
export const linksIn = (text: string): string[] => [...new Set(text.split(/\s+/).map((l) => l.trim()).filter(Boolean))];

/**
 * Whether a report's day can be sent now: the person's own day, which their browser says, so it
 * may be a day either side of the server's (UTC), but no further.
 */
export function dayIsNear(day: string, now: Date): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const at = Date.parse(`${day}T12:00:00Z`);
  return Number.isFinite(at) && Math.abs(at - now.getTime()) <= 36 * 3_600_000;
}

/** A finished task in a report that nobody on the team has looked at yet. */
export const toCheck = (i: { status: string; outcome: string | null }) => i.status === "done" && !i.outcome;
