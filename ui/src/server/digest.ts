// The daily task digest, from the team's plan to keep open tasks visible. At 9:00 Amsterdam time on
// weekdays, one message in the team's channel (#spm-tasks) tags everyone with open tasks and lists
// them, overdue first, asking for replies in its thread. It is posted from the Slack account of the
// login picked in Settings, through the outbox like every message. Off until turned on; for a first
// test it can be narrowed to a few people, and posted at once. Plain code: no AI. The words are in
// core/chase.ts, which the board's "Copy reminder" shares.
import crypto from "node:crypto";
import { digestIsDue, digestMessage, inAmsterdam, type ChasePerson } from "@/core/chase";
import { ticketLink } from "@/core/delegation";
import type { DigestState } from "@/core/types";
import type { Db } from "./db";
import { peopleSlack, TEAM, teamUsersSql, ticketName } from "./tickets";

type Ctx = { db: Db; ownerId: string; now: Date };

interface SettingsRow {
  enabled: boolean;
  channel_id: string | null;
  channel_name: string | null;
  post_as: string | null;
  only_people: string[];
  last_day: string | null;
}

const NONE: SettingsRow = { enabled: false, channel_id: null, channel_name: null, post_as: null, only_people: [], last_day: null };

async function settingsOf(db: Db, lock = false): Promise<SettingsRow> {
  const [row] = await db.query<SettingsRow>(`select enabled, channel_id, channel_name, post_as, only_people, last_day from task_digest where owner_id = $1${lock ? " for update" : ""}`, [TEAM]);
  return row ?? NONE;
}

/**
 * Everyone with open tasks, with their Slack account and their tasks: a team-list person's, or a
 * login's. `only` narrows it to those people (TeamPerson ids); empty is everyone.
 */
export async function openTasksByPerson(db: Db, only: string[] = []): Promise<ChasePerson[]> {
  const rows = await db.query<{ who: string; number: number | null; title: string; project: string; due: string; holder: string | null }>(
    `select case when delegated_to is not null then 'member:' || delegated_to else 'user:' || assignee_user end as who, number, title, project, due, delegated_name as holder
     from tasks where owner_id = $1 and not done and mode = 'professional' and (delegated_to is not null or assignee_user is not null)
     order by number`,
    [TEAM],
  );
  const slack = await peopleSlack(db);
  const people = new Map<string, ChasePerson>();
  for (const r of rows) {
    if (only.length && !only.includes(r.who)) continue;
    const known = slack.get(r.who);
    const person = people.get(r.who) ?? { name: known?.name ?? r.holder ?? "Someone", slackId: known?.slackId ?? null, tasks: [] };
    const ticket = ticketName(r.number);
    person.tasks.push({ ticket, title: r.title, client: r.project, due: r.due, link: ticketLink(ticket) ?? "" });
    people.set(r.who, person);
  }
  return [...people.values()];
}

/** The digest's settings for Settings, with how it would read now, the channels it can go to and the logins that can post it. */
export async function digestState(db: Db, now = new Date()): Promise<DigestState> {
  const s = await settingsOf(db);
  const channels = await db.query<{ id: string; name: string }>(
    `select distinct on (id) id, name from slack_channels where owner_id in ($1, coalesce($2::text, $1)) and kind in ('public', 'private') order by id, name`,
    [TEAM, s.post_as],
  );
  const posters = await db.query<{ id: string; name: string }>(
    `select u.id, u.name from users u where u.id in (${teamUsersSql("$1")}) and exists (select 1 from connections c where c.owner_id = u.id and c.provider = 'slack') order by (u.id = $1) desc, u.name`,
    [TEAM],
  );
  return {
    enabled: s.enabled,
    channel: s.channel_id ? { id: s.channel_id, name: s.channel_name ?? s.channel_id } : null,
    postAs: s.post_as,
    onlyPeople: s.only_people ?? [],
    lastDay: s.last_day,
    preview: digestMessage(await openTasksByPerson(db, s.only_people ?? []), inAmsterdam(now).day),
    channels: channels.sort((a, b) => a.name.localeCompare(b.name)),
    posters,
  };
}

/** Queues the digest from the posting login's Slack account, in the channel. Throws what stops it. */
async function queue(db: Db, s: SettingsRow, now: Date): Promise<void> {
  if (!s.channel_id) throw new Error("Pick the channel the digest goes to.");
  if (!s.post_as) throw new Error("Pick whose Slack account posts the digest.");
  const [slack] = await db.query<{ ok: boolean }>("select true as ok from connections where owner_id = $1 and provider = 'slack'", [s.post_as]);
  if (!slack) throw new Error("The login that posts the digest has not connected Slack. Pick another, or connect it.");
  const text = digestMessage(await openTasksByPerson(db, s.only_people ?? []), inAmsterdam(now).day);
  const where = `#${s.channel_name ?? "channel"}`;
  await db.run("insert into outbox (id, owner_id, source, target, to_name, ctx, body, created_at) values ($1, $2, 'slack', $3, $4, $4, $5, $6)", [
    `o_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
    s.post_as,
    s.channel_id,
    where,
    text,
    now.getTime(),
  ]);
}

/**
 * The scheduler's part: posts the digest when it is due, at 9:00 Amsterdam time on weekdays, once
 * a day. Held, so two schedulers running at once post it once. Answers what happened: "posted",
 * "not due", "off", or "failed: " and why.
 */
export async function postDigest(db: Db, now = new Date()): Promise<string> {
  return db.transaction(async (tx) => {
    const s = await settingsOf(tx, true);
    if (!s.enabled) return "off";
    const { due, day } = digestIsDue(s.last_day, now);
    if (!due) return "not due";
    // Marked either way: a digest that cannot be queued is not tried again every few minutes.
    await tx.run("update task_digest set last_day = $2 where owner_id = $1", [TEAM, day]);
    try {
      await queue(tx, s, now);
    } catch (error) {
      return `failed: ${(error as Error).message}`;
    }
    return "posted";
  });
}

const tidyIds = (value: unknown): string[] => (Array.isArray(value) ? [...new Set(value.map(String).filter((id) => /^(member|user):[\w-]{1,64}$/.test(id)))] : []);

// Each action is one change a person makes on screen, as in repo.ts. They are added to its ACTIONS.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const DIGEST_ACTIONS: Record<string, (c: Ctx, ...args: any[]) => Promise<void>> = {
  /** Changes the digest's settings: on or off, the channel, whose Slack posts it, and the people it is narrowed to. */
  async setDigest(c, patch: { enabled?: boolean; channelId?: string | null; postAs?: string | null; onlyPeople?: string[] }) {
    const s = { ...(await settingsOf(c.db, true)) };
    if (patch.channelId !== undefined) {
      if (patch.channelId === null) {
        s.channel_id = null;
        s.channel_name = null;
      } else {
        const [ch] = await c.db.query<{ id: string; name: string }>(`select id, name from slack_channels where id = $1 and owner_id in (${teamUsersSql("$2")}) limit 1`, [String(patch.channelId), TEAM]);
        if (!ch) throw new Error("That channel is not one the dashboard knows. Refresh the channel list in Settings first.");
        s.channel_id = ch.id;
        s.channel_name = ch.name;
      }
    }
    if (patch.postAs !== undefined) {
      if (patch.postAs === null) s.post_as = null;
      else {
        const [u] = await c.db.query<{ id: string }>(`select id from users where id = $2 and id in (${teamUsersSql("$1")})`, [TEAM, String(patch.postAs)]);
        if (!u) throw new Error("That login is not on the team.");
        s.post_as = u.id;
      }
    }
    if (patch.onlyPeople !== undefined) s.only_people = tidyIds(patch.onlyPeople);
    if (patch.enabled !== undefined) s.enabled = Boolean(patch.enabled);
    if (s.enabled && (!s.channel_id || !s.post_as)) throw new Error("Pick the channel and whose Slack account posts it before turning the digest on.");
    await c.db.run(
      `insert into task_digest (owner_id, enabled, channel_id, channel_name, post_as, only_people, last_day, updated_at) values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
       on conflict (owner_id) do update set enabled = excluded.enabled, channel_id = excluded.channel_id, channel_name = excluded.channel_name, post_as = excluded.post_as, only_people = excluded.only_people, updated_at = excluded.updated_at`,
      [TEAM, s.enabled, s.channel_id, s.channel_name, s.post_as, JSON.stringify(s.only_people ?? []), s.last_day, c.now.getTime()],
    );
  },
  /** Posts the digest now, as it reads now: to try it. That day's 9:00 digest is then not posted again. */
  async postDigestNow(c) {
    const s = await settingsOf(c.db, true);
    await queue(c.db, s, c.now);
    await c.db.run(
      `insert into task_digest (owner_id, last_day, updated_at) values ($1, $2, $3) on conflict (owner_id) do update set last_day = excluded.last_day`,
      [TEAM, inAmsterdam(c.now).day, c.now.getTime()],
    );
  },
};
