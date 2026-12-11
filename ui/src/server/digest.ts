// Chasing open tasks, from the team's plan to keep them visible. "Send reminder" on the board sends
// one person a Slack direct message with all their open tasks, from the account of whoever clicks it.
// And the daily task digest: at 9:00 Amsterdam time on
// weekdays, one message in the team's channel (#spm-tasks) says how many tasks each person has open
// and overdue, and one message in its thread has everyone's tasks: each person tagged above their
// own, overdue first. Replies go in that thread. It is posted from the Slack account of the login
// picked in Settings, through the outbox like every message. Off until turned on; for a first
// test it can be narrowed to a few people, and posted at once. Plain code: no AI. The words are in
// core/chase.ts, which the reminder shares.
import crypto from "node:crypto";
import { digestIsDue, digestMessages, inAmsterdam, reminderMessage, type ChasePerson, type DigestPart } from "@/core/chase";
import { ticketLink } from "@/core/delegation";
import type { DigestState } from "@/core/types";
import type { Db } from "./db";
import { logEvent, mayTellOnSlack, peopleSlack, TEAM, teamUsersSql, ticketName } from "./tickets";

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
  const rows = await db.query<{ id: string; who: string; number: number | null; title: string; project: string; outside: string; due: string; holder: string | null }>(
    `select id, case when delegated_to is not null then 'member:' || delegated_to else 'user:' || assignee_user end as who, number, title, project, outside, due, delegated_name as holder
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
    person.tasks.push({ id: r.id, ticket, title: r.title, client: r.project, outside: r.outside, due: r.due, link: ticketLink(ticket) ?? "" });
    people.set(r.who, person);
  }
  return [...people.values()];
}

/** The login whose Slack account posts the digest, or null while none is picked. */
export async function digestPoster(db: Db): Promise<string | null> {
  return (await settingsOf(db)).post_as;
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
  const { summary, thread } = digestMessages(await openTasksByPerson(db, s.only_people ?? []), inAmsterdam(now).day);
  return {
    enabled: s.enabled,
    channel: s.channel_id ? { id: s.channel_id, name: s.channel_name ?? s.channel_id } : null,
    postAs: s.post_as,
    onlyPeople: s.only_people ?? [],
    lastDay: s.last_day,
    preview: summary,
    previewThread: thread.map((p) => p.text),
    channels: channels.sort((a, b) => a.name.localeCompare(b.name)),
    posters,
  };
}

type Block = { type: "section"; text: { type: "mrkdwn"; text: string }; expand: true } | { type: "divider" };
/** A Slack message: the words its notification shows, and its blocks, which are how it looks. */
interface LaidOut {
  body: string;
  blocks: Block[];
}

/** The most characters in one block: Slack's limit is 3,000. */
const BLOCK_CHARS = 2900;
/** The most in one message: Slack takes 50 blocks, and refuses ones that are too long in all without saying how long that is, so this is a careful guess. */
const MESSAGE_BLOCKS = 50;
const MESSAGE_CHARS = 12_000;

/** A message laid out in blocks, so Slack does not add a preview of every task's link (see jobs/outbox), and opened out, not folded behind "See more". */
function asBlocks(text: string): Block[] {
  const blocks: string[] = [];
  for (const line of text.split("\n")) {
    const last = blocks.length - 1;
    if (last >= 0 && blocks[last].length + line.length + 1 <= BLOCK_CHARS) blocks[last] += `\n${line}`;
    else blocks.push(line.slice(0, BLOCK_CHARS));
  }
  return blocks.map((b) => ({ type: "section", text: { type: "mrkdwn", text: b || " " }, expand: true }));
}

/**
 * The digest's thread as one message: a part per person, with a line between two. Only when it is
 * more than Slack takes in one does the rest go in another, so nobody's tasks are left out. The
 * notification names everyone in it and no more: Slack may split a long text into several messages.
 */
function threadMessages(parts: DigestPart[]): LaidOut[] {
  const messages: { tags: string[]; chars: number; blocks: Block[] }[] = [];
  for (const { tag, text } of parts) {
    const blocks = asBlocks(text);
    const last = messages.at(-1);
    if (last && last.chars + text.length <= MESSAGE_CHARS && last.blocks.length + 1 + blocks.length <= MESSAGE_BLOCKS) {
      last.tags.push(tag);
      last.chars += text.length;
      last.blocks.push({ type: "divider" }, ...blocks);
    } else messages.push({ tags: [tag], chars: text.length, blocks });
  }
  return messages.map(({ tags, blocks }) => ({ body: `Open tasks for ${tags.join(", ")}`, blocks }));
}

/**
 * Queues the digest from the posting login's Slack account: the message in the channel, then
 * everyone's tasks in its thread (`after_id`: it waits for the first, and is dropped if that
 * cannot be sent). Throws what stops it.
 */
async function queue(db: Db, s: SettingsRow, now: Date): Promise<void> {
  if (!s.channel_id) throw new Error("Pick the channel the digest goes to.");
  if (!s.post_as) throw new Error("Pick whose Slack account posts the digest.");
  const [slack] = await db.query<{ ok: boolean }>("select true as ok from connections where owner_id = $1 and provider = 'slack'", [s.post_as]);
  if (!slack) throw new Error("The login that posts the digest has not connected Slack. Pick another, or connect it.");
  const { summary, thread } = digestMessages(await openTasksByPerson(db, s.only_people ?? []), inAmsterdam(now).day);
  const where = `#${s.channel_name ?? "channel"}`;
  const newId = () => `o_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const first = newId();
  // Written a millisecond apart: the outbox sends them in that order.
  for (const [k, { body, blocks }] of [{ body: summary, blocks: asBlocks(summary) }, ...threadMessages(thread)].entries())
    await db.run("insert into outbox (id, owner_id, source, target, to_name, ctx, body, created_at, details, after_id) values ($1, $2, 'slack', $3, $4, $4, $5, $6, $7::jsonb, $8)", [
      k ? newId() : first,
      s.post_as,
      s.channel_id,
      where,
      body,
      now.getTime() + k,
      JSON.stringify({ blocks }),
      k ? first : null,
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
  /**
   * Sends one person (a TeamPerson id) a reminder of all their open tasks: a Slack direct message
   * from the signed-in login's own account, through the outbox, as a ticket's person is told. It
   * tags them, so Slack notifies them, and each task's history says a reminder was sent.
   */
  async sendReminder(c, personId: string) {
    const who = String(personId);
    const known = (await peopleSlack(c.db)).get(who);
    if (!known) throw new Error("That person is no longer on the team.");
    const [person] = await openTasksByPerson(c.db, [who]);
    if (!person?.tasks.length) throw new Error(`${known.name} has no open tasks.`);
    if (!known.slackId) throw new Error(`${known.name} has no Slack account linked in Settings, so they cannot be sent a reminder.`);
    // Between logins, only Jeremy and another login, either way; nobody reminds themselves (see `mayTellOnSlack`).
    if (!(await mayTellOnSlack(c.db, c.ownerId, known.slackId))) throw new Error(`${known.name} is not sent reminders on Slack from your login.`);
    const [slack] = await c.db.query<{ ok: boolean }>("select true as ok from connections where owner_id = $1 and provider = 'slack'", [c.ownerId]);
    if (!slack) throw new Error("Connect your own Slack first, on the Connections page: the reminder is sent from it.");
    const text = reminderMessage(`<@${known.slackId}>`, person.tasks, inAmsterdam(c.now).day);
    await c.db.run(
      "insert into outbox (id, owner_id, source, target, to_name, ctx, body, created_at, details) values ($1, $2, 'slack', $3, $4, 'Direct message', $5, $6, $7::jsonb)",
      [`o_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`, c.ownerId, known.slackId, known.name, text, c.now.getTime(), JSON.stringify({ blocks: asBlocks(text) })],
    );
    for (const t of person.tasks) if (t.id) await logEvent(c, t.id, "Reminder sent on Slack");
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
