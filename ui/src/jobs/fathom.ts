// Fathom job. Read-only: brings in recorded calls with their notes, transcript and action
// items. Every open action item becomes a suggestion for the team's review, with who Fathom
// says it is for, and no AI of ours.
import { plainTitle, shortTitle } from "@/core/call-context";
import { namedDay } from "@/core/requests";
import type { ActionItem } from "@/core/types";
import { listMeetings, type FathomMeeting } from "@/server/fathom";
import type { Fetch } from "@/server/slack";
import { uid } from "@/server/repo";
import type { JobContext, JobResult } from "./runner";

// How far back the first read goes, and how many pages of 10 calls one run may read.
// Both can be turned down in the environment while developing.
const BACKFILL_DAYS = Number(process.env.FATHOM_BACKFILL_DAYS ?? 7);
const MAX_PAGES = Number(process.env.FATHOM_MAX_PAGES ?? 5);

/** Where a call happens, by its link. */
export const PLACES: [RegExp, string][] = [[/zoom\./, "Zoom"], [/meet\.google\./, "Google Meet"], [/teams\.(microsoft|live)\./, "Teams"]];

const sameEmail = (a?: string | null, b?: string | null) => Boolean(a && b && a.toLowerCase() === b.toLowerCase());

/** Turns one Fathom call into the row we store. `ownerEmail` decides which action items are the owner's. */
export function toMeeting(m: FathomMeeting, ownerEmail: string | null) {
  const start = Date.parse(m.recording_start_time ?? m.scheduled_start_time ?? m.created_at);
  const end = m.recording_end_time ? Date.parse(m.recording_end_time) : start;
  const others = (m.calendar_invitees ?? []).filter((p) => !sameEmail(p.email, ownerEmail)).map((p) => p.name || p.email || "").filter(Boolean);
  const actionItems: ActionItem[] = (m.action_items ?? [])
    .filter((a) => a.description)
    .map((a) => ({
      text: a.description!,
      who: a.assignee?.name || a.assignee?.email || "Unassigned",
      mine: sameEmail(a.assignee?.email, ownerEmail),
      done: Boolean(a.completed),
      // When in the call it was said, so what was said around it can go with the task (see jobs/call-context).
      ...(a.recording_timestamp ? { at: a.recording_timestamp } : {}),
      ...(a.recording_playback_url ? { link: a.recording_playback_url } : {}),
    }));
  return {
    externalId: String(m.recording_id),
    title: m.meeting_title || m.title || "Untitled call",
    startedAt: start,
    // When it was on the calendar and who was invited: what tells which Calendly booking it was (see jobs/calendly).
    scheduledAt: Number.isFinite(Date.parse(m.scheduled_start_time ?? "")) ? Date.parse(m.scheduled_start_time!) : null,
    guests: [...new Set((m.calendar_invitees ?? []).map((p) => (p.email ?? "").trim().toLowerCase()).filter(Boolean))],
    durationMin: Math.max(0, Math.round((end - start) / 60_000)),
    who: others.join(", "),
    place: PLACES.find(([pattern]) => pattern.test(m.meeting_url ?? ""))?.[1] ?? "",
    url: m.share_url ?? m.url ?? null,
    summary: m.default_summary?.markdown_formatted ?? "",
    transcript: (m.transcript ?? []).filter((l) => l.text).map((l): [string, string, string?] => (l.timestamp ? [l.speaker?.display_name || "Speaker", l.text!, l.timestamp] : [l.speaker?.display_name || "Speaker", l.text!])),
    actionItems,
  };
}

export async function fathomPull({ db, ownerId, now, cursor }: JobContext, apiKey: string, fetchImpl: Fetch = fetch): Promise<JobResult> {
  const [owner] = await db.query<{ email: string | null }>("select email from users where id = $1", [ownerId]);
  const createdAfter = typeof cursor.createdAfter === "string" ? cursor.createdAfter : new Date(now - BACKFILL_DAYS * 86_400_000).toISOString();

  let newest = createdAfter;
  let calls = 0;
  let suggested = 0;
  let next: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await listMeetings(apiKey, { createdAfter, cursor: next }, fetchImpl);
    for (const raw of res.items) {
      // The owner's address, learned from their own recordings, decides which action items are theirs.
      const ownerEmail = owner?.email ?? raw.recorded_by?.email ?? null;
      const m = toMeeting(raw, ownerEmail);
      const id = `fathom:${m.externalId}`;
      await db.run(
        `insert into meetings (id, owner_id, external_id, title, started_at, duration_min, who, place, url, summary, transcript, action_items, scheduled_at, guests)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, array(select jsonb_array_elements_text($14::jsonb)))
         on conflict (owner_id, id) do update set title = excluded.title, summary = excluded.summary, transcript = excluded.transcript, action_items = excluded.action_items, who = excluded.who, duration_min = excluded.duration_min,
           scheduled_at = excluded.scheduled_at, guests = excluded.guests`,
        [id, ownerId, m.externalId, m.title, m.startedAt, m.durationMin, m.who, m.place, m.url, m.summary, JSON.stringify(m.transcript), JSON.stringify(m.actionItems), m.scheduledAt, JSON.stringify(m.guests)],
      );
      calls++;
      for (const [k, item] of m.actionItems.entries()) {
        if (item.done) continue;
        const forWhom = item.mine ? null : item.who !== "Unassigned" ? item.who : null;
        const why = item.mine ? `Fathom listed this as your action item on "${m.title}".` : forWhom ? `Fathom listed this for ${forWhom} on "${m.title}".` : `Fathom listed this on "${m.title}", for nobody in particular.`;
        // Due only on a day the action item names (see namedDay); otherwise it has no due date.
        suggested += await db.run(
          `insert into suggestions (id, owner_id, title, dept, pri, due, why, src_type, src_id, dedupe_key, created_at, for_name)
           values ($1, $2, $3, 'Operations', 'mid', $4, $5, 'meeting', $6, $7, $8, $9) on conflict (owner_id, dedupe_key) do nothing`,
          [uid("s"), ownerId, shortTitle(plainTitle(item.text)), namedDay(item.text, new Date(m.startedAt)), why, id, `${id}:action:${k}`, now, forWhom],
        );
      }
      if (raw.created_at > newest) newest = raw.created_at;
    }
    next = res.next_cursor;
    if (!next) break;
  }
  return {
    items: calls,
    cursor: { createdAfter: newest },
    message: `${calls} ${calls === 1 ? "call" : "calls"}, ${suggested} suggested ${suggested === 1 ? "task" : "tasks"}${next ? ". More to read on the next run." : ""}`,
  };
}
