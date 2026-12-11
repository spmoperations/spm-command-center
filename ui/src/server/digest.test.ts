// Chasing open tasks. Send reminder: one person's open tasks in a Slack direct message, from the
// signed-in login's own account. The daily task digest: set up in Settings, posted at 9:00
// Amsterdam time on weekdays from the chosen login's Slack account into the team's channel, once a
// day, through the outbox.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { TicketInput } from "@/core/types";
import { outboxSend } from "@/jobs/outbox";
import type { JobContext } from "@/jobs/runner";
import type { Db } from "./db";
import { openTasksByPerson, postDigest } from "./digest";
import { sendsNowFrom } from "./send-now";
import { applyAction, loadState, OWNER_ID } from "./repo";
import { seal } from "./secrets";
import type { SlackClient } from "./slack";
import { NOW, reset, seed, testDb } from "./testing";

let db: Db;
let alex = "";
const now = new Date(NOW);
const act = (who: string, type: string, ...args: unknown[]) => applyAction(db, type, args, who, now);
const refused = (who: string, type: string, ...args: unknown[]) =>
  act(who, type, ...args).then(
    () => "done",
    (e: Error) => e.message,
  );
const ticket = (input: Partial<TicketInput>): TicketInput => ({ title: "Cut the Harbor reel", description: "", assignee: "member:u_luis", client: "Harbor", due: "", status: "open", notify: [], ...input });
const outbox = () =>
  db.query<{ id: string; after_id: string | null; owner_id: string; target: string; to_name: string; ctx: string; body: string; details: { blocks?: { type: string; text?: { text: string }; expand?: boolean }[] } | null }>(
    "select id, after_id, owner_id, target, to_name, ctx, body, details from outbox order by created_at, id",
  );
/** What a queued message looks like in Slack: its blocks' words, with a line between two people. */
const looks = (m: Awaited<ReturnType<typeof outbox>>[number]) => (m.details?.blocks ?? []).map((b) => (b.type === "divider" ? "---" : b.text?.text)).join("\n");
// Monday 12 Oct 2026, summer time: 9:00 in Amsterdam is 7:00 UTC.
const monday = (hhmm: string) => new Date(`2026-10-12T${hhmm}:00+02:00`);

beforeAll(async () => {
  db = await testDb();
});
afterAll(() => db.close());
beforeEach(async () => {
  process.env.LOGIN_EMAIL = "jeremy@example.com";
  process.env.LOGIN_PASSWORD = "the owner's password";
  process.env.SITE_URL = "https://cc.example";
  await reset(db);
  await seed(db);
  await act(OWNER_ID, "addTeamLogin", "Alex", "alex@example.com", "a long enough password");
  alex = (await db.query<{ id: string }>("select id from users where login_email = 'alex@example.com'"))[0].id;
  await db.run("insert into slack_channels (owner_id, id, name, kind) values ($1, 'C_TASKS', 'spm-tasks', 'public')", [OWNER_ID]);
  await db.run("insert into connections (owner_id, provider, secret, label, connected_at) values ($1, 'slack', $2, 'Alex', $3)", [alex, seal("a-login"), NOW]);
  await act(alex, "createTicket", ticket({ title: "Cut the Harbor reel", due: "2026-10-01" }));
  await act(alex, "createTicket", ticket({ title: "Write the hooks", due: "2026-10-20", client: "" }));
  await act(alex, "createTicket", ticket({ title: "Book the studio", assignee: `user:${alex}` }));
  await act(alex, "createTicket", ticket({ title: "Done already", status: "done" }));
});
afterEach(() => {
  delete process.env.SITE_URL;
});

describe("Send reminder", () => {
  it("sends one person their open tasks on Slack, from the signed-in login's own account, and notes it on each task", async () => {
    await act(alex, "sendReminder", "member:u_luis");
    const [message, ...more] = await outbox();
    expect(more).toEqual([]);
    expect(message).toMatchObject({ owner_id: alex, target: "ULUIS", to_name: "Luis Ramos", ctx: "Direct message" });
    expect(message.body).toMatch(/^Hey <@ULUIS>, quick check on your open tasks:\n\n1\. <https:\/\/cc\.example\/tasks\?task=SPM-\d+\|Cut the Harbor reel> \(Harbor\), due Thu, Oct 1 :warning: overdue\n2\. <[^|]+\|Write the hooks>, due Tue, Oct 20\n/);
    expect(message.body).toContain("Can you reply per number with: done / new ETA / blocked (+ by what)?");
    expect(message.body).not.toContain("Done already");
    // Laid out, so Slack does not add a preview of each link; the same words.
    expect(looks(message)).toBe(message.body);
    const history = await db.query<{ what: string; by_name: string }>(
      "select e.what, e.by_name from ticket_events e join tasks t on t.id = e.task_id where t.delegated_to = 'u_luis' and e.what = 'Reminder sent on Slack' order by t.number",
    );
    expect(history).toEqual([
      { what: "Reminder sent on Slack", by_name: "Alex" },
      { what: "Reminder sent on Slack", by_name: "Alex" },
    ]);
  });

  it("says why when it cannot be sent, and sends nothing", async () => {
    // From Jeremy: he has not connected Slack in this test.
    expect(await refused(OWNER_ID, "sendReminder", "member:u_luis")).toBe("Connect your own Slack first, on the Connections page: the reminder is sent from it.");
    // Rene has no Slack account linked.
    await act(alex, "createTicket", ticket({ title: "File the invoices", assignee: "member:u_rene" }));
    expect(await refused(alex, "sendReminder", "member:u_rene")).toBe("Rene Park has no Slack account linked in Settings, so they cannot be sent a reminder.");
    // Nothing open.
    await db.run("update tasks set done = true where delegated_to = 'u_rene'");
    expect(await refused(alex, "sendReminder", "member:u_rene")).toBe("Rene Park has no open tasks.");
    // Nobody reminds themselves.
    await db.run("update users set slack_user_id = 'UALEX' where id = $1", [alex]);
    expect(await refused(alex, "sendReminder", `user:${alex}`)).toBe("Alex is not sent reminders on Slack from your login.");
    expect(await refused(alex, "sendReminder", "member:u_nobody")).toBe("That person is no longer on the team.");
    expect(await outbox()).toEqual([]);
  });

  it("goes out straight after the click, from the sender's outbox, as Post now does from the digest's poster", async () => {
    expect(await sendsNowFrom(db, "sendReminder", alex)).toBe(alex);
    expect(await sendsNowFrom(db, "delegateTask", OWNER_ID)).toBe(OWNER_ID);
    expect(await sendsNowFrom(db, "postDigestNow", OWNER_ID)).toBeNull();
    await act(alex, "setDigest", { channelId: "C_TASKS", postAs: alex });
    expect(await sendsNowFrom(db, "postDigestNow", OWNER_ID)).toBe(alex);
    expect(await sendsNowFrom(db, "setDigest", alex)).toBeNull();
  });

  it("goes from Jeremy's own Slack when he sends it, to Alex too", async () => {
    await db.run("insert into connections (owner_id, provider, secret, label, connected_at) values ($1, 'slack', $2, 'Jeremy', $3)", [OWNER_ID, seal("the-owner"), NOW]);
    await db.run("update users set slack_user_id = 'UALEX' where id = $1", [alex]);
    await act(OWNER_ID, "sendReminder", `user:${alex}`);
    const [message] = await outbox();
    expect(message).toMatchObject({ owner_id: OWNER_ID, target: "UALEX", to_name: "Alex" });
    expect(message.body).toContain("|Book the studio> (Harbor), no due date, please add one");
  });
});

describe("the daily task digest", () => {
  it("lists everyone with open tasks, logins too, with their Slack account and a link to each task", async () => {
    const people = await openTasksByPerson(db);
    expect(people.map((p) => [p.name, p.slackId, p.tasks.map((t) => t.title)]).sort()).toEqual([
      ["Alex", null, ["Book the studio"]],
      ["Luis Ramos", "ULUIS", ["Cut the Harbor reel", "Write the hooks"]],
    ]);
    expect(people.find((p) => p.name === "Luis Ramos")?.tasks[0].link).toMatch(/^https:\/\/cc\.example\/tasks\?task=SPM-\d+$/);
    expect((await openTasksByPerson(db, ["member:u_luis"])).map((p) => p.name)).toEqual(["Luis Ramos"]);
  });

  it("is off until set up, and turned on only with a channel and a login with Slack", async () => {
    expect(await postDigest(db, monday("09:00"))).toBe("off");
    expect(await refused(alex, "setDigest", { enabled: true })).toBe("Pick the channel and whose Slack account posts it before turning the digest on.");
    expect(await refused(alex, "setDigest", { channelId: "C_UNKNOWN" })).toBe("That channel is not one the dashboard knows. Refresh the channel list in Settings first.");
    expect(await refused(alex, "setDigest", { postAs: "u_nobody" })).toBe("That login is not on the team.");
    await act(alex, "setDigest", { channelId: "C_TASKS", postAs: alex, enabled: true });
    const { digest } = await loadState(db, OWNER_ID, monday("08:00"));
    expect(digest).toMatchObject({ enabled: true, channel: { id: "C_TASKS", name: "spm-tasks" }, postAs: alex, onlyPeople: [], lastDay: null });
    expect(digest.posters.map((p) => p.name)).toEqual(["Alex"]);
    expect(digest.preview).toMatch(/^Good morning team :sunny:\n\*Open tasks for today, Mon, Oct 12:\* 3 open, 1 overdue\n/);
    expect(digest.previewThread.map((t) => t.split("\n")[0])).toEqual(["*Alex* · 1 open, 0 overdue", "<@ULUIS> · 2 open, 1 overdue"]);
  });

  it("posts at 9:00 Amsterdam time on a weekday, once, from the chosen login's Slack: the counts in the channel, everyone's tasks in one message in its thread", async () => {
    await act(alex, "setDigest", { channelId: "C_TASKS", postAs: alex, enabled: true });
    expect(await postDigest(db, monday("08:59"))).toBe("not due");
    expect(await postDigest(db, monday("09:00"))).toBe("posted");
    expect(await postDigest(db, monday("09:05"))).toBe("not due");
    const [message, reply, ...more] = await outbox();
    expect(more).toEqual([]);
    expect(message).toMatchObject({ owner_id: alex, target: "C_TASKS", to_name: "#spm-tasks", after_id: null });
    expect(message.body).toContain("• *Alex*: 1 open, 0 overdue\n• *Luis Ramos*: 2 open, 1 overdue");
    expect(message.body).not.toContain("Harbor reel");
    // In its thread: it waits for it, and goes to the same channel from the same account. Its notification tags everyone.
    expect(reply).toMatchObject({ owner_id: alex, target: "C_TASKS", after_id: message.id, body: "Open tasks for *Alex*, <@ULUIS>" });
    // Each person's tasks under their own tag, with a line between two people.
    const [first, second, ...others] = looks(reply).split("\n---\n");
    expect(others).toEqual([]);
    expect(first).toMatch(/^\*Alex\* · 1 open, 0 overdue\n\n\*No due date, please add one\*\n1\. <[^|]+\|Book the studio>\n\s+Harbor$/);
    expect(second).toMatch(/^<@ULUIS> · 2 open, 1 overdue\n\n:warning: \*Overdue\*\n1\. <[^|]+\|Cut the Harbor reel>\n\s+Harbor · due Thu, Oct 1\n\n\*Coming up\*\n2\. <[^|]+\|Write the hooks>\n\s+due Tue, Oct 20$/);
    expect(looks(reply)).not.toContain("Done already");
    // Laid out, so Slack does not add a preview of each task's link, and not folded behind "See more".
    expect(looks(message)).toBe(message.body);
    for (const b of [message, reply].flatMap((m) => m.details?.blocks ?? [])) expect(b.type === "divider" || b.expand).toBe(true);
    // Not on Saturday or Sunday.
    expect(await postDigest(db, new Date("2026-10-17T09:00:00+02:00"))).toBe("not due");
    expect(await outbox()).toHaveLength(2);
  });

  it("goes over into another message only when it is more than Slack takes in one, with nobody's tasks left out", async () => {
    // 60 tasks with long names for Luis, and 60 for Alex: too much for one message together.
    const long = "Plan the shoot ".repeat(8).trim();
    for (const [k, to] of Array.from({ length: 120 }, (_, n) => [n, n % 2 ? `user:${alex}` : "member:u_luis"] as const)) await act(alex, "createTicket", ticket({ title: `${long} ${k}`, assignee: to }));
    await act(alex, "setDigest", { channelId: "C_TASKS", postAs: alex, enabled: true });
    expect(await postDigest(db, monday("09:00"))).toBe("posted");
    const [message, ...thread] = await outbox();
    expect(thread.map((t) => [t.after_id, t.body])).toEqual([
      [message.id, "Open tasks for *Alex*"],
      [message.id, "Open tasks for <@ULUIS>"],
    ]);
    for (const t of thread) {
      expect(t.details!.blocks!.length).toBeLessThanOrEqual(50);
      for (const b of t.details!.blocks!) expect(b.text?.text.length ?? 0).toBeLessThanOrEqual(3000);
    }
    const all = thread.map(looks).join("\n");
    for (let k = 0; k < 120; k++) expect(all).toContain(`${long} ${k}>`);
  });

  it("reaches Slack as one message in the channel and one in its thread, in order", async () => {
    await act(alex, "setDigest", { channelId: "C_TASKS", postAs: alex, enabled: true });
    await postDigest(db, monday("09:00"));
    const posted: Record<string, unknown>[] = [];
    const slack = {
      call: async (method: string, args: Record<string, unknown>) => {
        posted.push({ method, ...args });
        return { ok: true, ts: `171.${posted.length}` };
      },
    } as unknown as SlackClient;
    const before = process.env.SENDING_ENABLED;
    process.env.SENDING_ENABLED = "true";
    try {
      await outboxSend({ db, ownerId: alex, now: monday("09:00").getTime(), cursor: {} } as JobContext, slack);
    } finally {
      if (before === undefined) delete process.env.SENDING_ENABLED;
      else process.env.SENDING_ENABLED = before;
    }
    expect(posted.map((p) => [p.method, p.channel, p.thread_ts, p.unfurl_links, String(p.text).split("\n")[0]])).toEqual([
      ["chat.postMessage", "C_TASKS", undefined, false, "Good morning team :sunny:"],
      ["chat.postMessage", "C_TASKS", "171.1", false, "Open tasks for *Alex*, <@ULUIS>"],
    ]);
    expect(JSON.parse(String(posted[1].blocks)).map((b: { type: string }) => b.type)).toEqual(["section", "divider", "section"]);
  });

  it("for a first test, covers only the people picked, and Post now posts at once and counts for the day", async () => {
    await act(alex, "setDigest", { channelId: "C_TASKS", postAs: alex, onlyPeople: [`user:${alex}`, "not an id"] });
    expect((await loadState(db, OWNER_ID, now)).digest.onlyPeople).toEqual([`user:${alex}`]);
    await applyAction(db, "postDigestNow", [], alex, monday("08:00"));
    const [message, ...thread] = await outbox();
    expect(message.body).toContain("*Alex*: 1 open, 0 overdue");
    expect(message.body).not.toContain("Luis");
    expect(thread.map((t) => [t.body, looks(t).split("\n")[0]])).toEqual([["Open tasks for *Alex*", "*Alex* · 1 open, 0 overdue"]]);
    // Turned on that day: 9:00 does not post it again.
    await act(alex, "setDigest", { enabled: true });
    expect(await postDigest(db, monday("09:00"))).toBe("not due");
  });

  it("says when the posting login has no Slack, and does not try again all day", async () => {
    await act(alex, "setDigest", { channelId: "C_TASKS", postAs: alex, enabled: true });
    await db.run("delete from connections where owner_id = $1", [alex]);
    expect(await postDigest(db, monday("09:00"))).toBe("failed: The login that posts the digest has not connected Slack. Pick another, or connect it.");
    expect(await postDigest(db, monday("09:05"))).toBe("not due");
    expect(await outbox()).toEqual([]);
  });
});
