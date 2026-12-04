// End-of-day reports: someone on the team list sends their day from their task page, with proof
// for what they finished; the team checks each finished task on the board, or sends it back.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { POST as login } from "@/app/api/login/route";
import type { EodInput, TicketInput } from "@/core/types";
import type { Db } from "./db";
import { boardReportsOn, memberSendsReport } from "./eod";
import { myReportOn, sendMyReport } from "./my-tasks";
import { applyAction, loadState, OWNER_ID } from "./repo";
import { clearFailures, SESSION_COOKIE } from "./session";
import { NOW, reset, routesUse, seed, testDb } from "./testing";

let db: Db;
let alex = "";
const now = new Date(NOW);
// NOW is 8 Oct 2026, so a report for that day.
const DAY = "2026-10-08";
const SITE = "http://127.0.0.1:3100";
const LUIS = { id: "u_luis", name: "Luis Ramos", email: "luis@team.example.com", password: "luis long password" };
const act = (who: string, type: string, ...args: unknown[]) => applyAction(db, type, args, who, now);
const refused = (who: string, type: string, ...args: unknown[]) =>
  act(who, type, ...args).then(
    () => "done",
    (e: Error) => e.message,
  );
const sends = (input: Partial<EodInput>, at = now) =>
  memberSendsReport(db, LUIS, { day: DAY, answers: { done: "Cut two reels.", next: "The Harbor ad." }, items: [], ...input }, at).then(
    () => "done",
    (e: Error) => e.message,
  );
const ticket = (input: Partial<TicketInput>): TicketInput => ({ title: "Cut the Harbor reel", description: "", assignee: "member:u_luis", client: "", due: "", status: "open", notify: [], ...input });
const idOf = async (title: string) => (await db.query<{ id: string }>("select id from tasks where title = $1", [title]))[0].id;
const reports = async (who = OWNER_ID) => (await loadState(db, who, now)).eod;

beforeAll(async () => {
  db = await testDb();
  routesUse(db);
});
afterAll(() => db.close());
beforeEach(async () => {
  process.env.LOGIN_EMAIL = "jeremy@example.com";
  process.env.LOGIN_PASSWORD = "the owner's password";
  clearFailures("10.3.3.3");
  await reset(db);
  await seed(db);
  await act(OWNER_ID, "addTeamLogin", "Alex", "alex@example.com", "a long enough password");
  alex = (await db.query<{ id: string }>("select id from users where login_email = 'alex@example.com'"))[0].id;
  await act(OWNER_ID, "setTaskLogin", LUIS.id, LUIS.email, LUIS.password);
  await act(alex, "createTicket", ticket({ title: "Cut the Harbor reel", status: "done" }));
  await act(alex, "createTicket", ticket({ title: "Write the hooks", status: "in_progress" }));
  await act(alex, "createTicket", ticket({ title: "Someone else's", assignee: "member:u_rene" }));
});

describe("end-of-day reports", () => {
  it("needs proof for a finished task, real links, only their own tasks, the answers and today", async () => {
    const reel = await idOf("Cut the Harbor reel");
    const hooks = await idOf("Write the hooks");
    const name = (await db.query<{ number: number }>("select number from tasks where id = $1", [reel]))[0].number;
    expect(await sends({ items: [{ taskId: reel, proof: [], note: "" }] })).toBe(`Add a link or a note to show SPM-${name} is done.`);
    expect(await sends({ items: [{ taskId: reel, proof: ["docs.google.com/x"], note: "" }] })).toBe('"docs.google.com/x" is not a link. Paste the whole address, starting with https://.');
    expect(await sends({ items: [{ taskId: reel, proof: Array.from({ length: 6 }, (_, k) => `https://docs.google.com/${k}`), note: "" }] })).toBe(`Add at most 5 links to SPM-${name}.`);
    expect(await sends({ items: [{ taskId: await idOf("Someone else's"), proof: [], note: "x" }] })).toBe("One of those tasks is no longer yours. Reload the page.");
    expect(await sends({ answers: { done: "Cut two reels." } })).toBe('Answer "What will you work on next?"');
    expect(await sends({ day: "2026-10-20" })).toBe("A report is for today. Reload the page and send it again.");
    // A note is enough proof; a task still in progress needs none.
    expect(await sends({ items: [{ taskId: reel, proof: [], note: "Exported and uploaded to the client folder" }, { taskId: hooks, proof: [], note: "" }] })).toBe("done");
  });

  it("asks, for every task in Waiting, what it is waiting on, and shows it on the board", async () => {
    await act(alex, "createTicket", ticket({ title: "Publish the Harbor ad", status: "waiting" }));
    const ad = await idOf("Publish the Harbor ad");
    const reel = await idOf("Cut the Harbor reel");
    const [{ number }] = await db.query<{ number: number }>("select number from tasks where id = $1", [ad]);
    const reelProof = { taskId: reel, proof: ["https://docs.google.com/a"], note: "" };
    // Left out, or in without saying on what: refused.
    expect(await sends({ items: [reelProof] })).toBe(`Say what SPM-${number} is waiting on.`);
    expect(await sends({ items: [reelProof, { taskId: ad, proof: [], note: "  " }] })).toBe(`Say what SPM-${number} is waiting on.`);
    expect(await sends({ items: [reelProof, { taskId: ad, proof: [], note: "The client's logo, asked on Monday" }] })).toBe("done");
    const item = (await reports(alex)).reports[0].items.find((i) => i.taskId === ad);
    expect(item).toMatchObject({ status: "waiting", note: "The client's logo, asked on Monday", outcome: null });
  });

  it("is on the board for the team, with who has not sent theirs, and on their own page", async () => {
    await db.run("insert into task_logins (member_id, owner_id, email, since) values ('u_rene', $1, 'rene@team.example.com', $2)", [OWNER_ID, NOW]);
    const reel = await idOf("Cut the Harbor reel");
    expect(await sends({ answers: { done: "Cut two reels.", blocked: "Waiting on the logo.", next: "The Harbor ad." }, items: [{ taskId: reel, proof: ["https://docs.google.com/document/d/abc", "https://docs.google.com/document/d/abc"], note: "" }] })).toBe("done");
    const { reports: list, people } = await reports(alex);
    expect(people.map((p) => p.name)).toEqual(["Luis Ramos", "Rene Park"]);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      memberId: "u_luis",
      name: "Luis Ramos",
      day: DAY,
      answers: { done: "Cut two reels.", blocked: "Waiting on the logo.", next: "The Harbor ad." },
      items: [{ taskId: reel, title: "Cut the Harbor reel", status: "done", statusNow: "done", proof: ["https://docs.google.com/document/d/abc"], note: "", outcome: null }],
    });
  });

  it("is checked, or sent back to In progress with why, which the task's history keeps", async () => {
    const reel = await idOf("Cut the Harbor reel");
    const hooks = await idOf("Write the hooks");
    await sends({ items: [{ taskId: reel, proof: ["https://docs.google.com/a"], note: "" }, { taskId: hooks, proof: [], note: "" }] });
    const [report] = (await reports()).reports;
    await act(alex, "checkReportItem", report.id, reel);
    expect((await reports()).reports[0].items[0]).toMatchObject({ outcome: "checked", outcomeBy: "Alex" });
    await act(alex, "checkReportItem", report.id, reel, false);
    expect((await reports()).reports[0].items[0]).toMatchObject({ outcome: null, outcomeBy: null });

    expect(await refused(alex, "sendBackReportItem", report.id, reel, "  ")).toBe("Say why it goes back, so they know what to fix.");
    await act(alex, "sendBackReportItem", report.id, reel, "The doc is empty");
    expect((await reports()).reports[0].items[0]).toMatchObject({ outcome: "sent_back", outcomeNote: "The doc is empty", outcomeBy: "Alex", statusNow: "in_progress" });
    expect((await db.query<{ status: string; done: boolean }>("select status, done from tasks where id = $1", [reel]))[0]).toEqual({ status: "in_progress", done: false });
    expect((await db.query<{ what: string }>("select what from ticket_events where task_id = $1 order by id", [reel])).map((e) => e.what)).toEqual(
      expect.arrayContaining(["Checked in the end-of-day report", "Status: In progress · Sent back from the end-of-day report: The doc is empty"]),
    );
    expect(await refused(alex, "checkReportItem", report.id, "t_gone")).toBe("That task is no longer in the report. Reload the page.");
  });

  it("sent again the same day, replaces the report and keeps a check while the proof is the same", async () => {
    const reel = await idOf("Cut the Harbor reel");
    const hooks = await idOf("Write the hooks");
    await sends({ items: [{ taskId: reel, proof: ["https://docs.google.com/a"], note: "" }, { taskId: hooks, proof: [], note: "" }] });
    const [first] = (await reports()).reports;
    await act(alex, "checkReportItem", first.id, reel);
    // The same proof, the hooks taken out: one report still, the check kept.
    await sends({ answers: { done: "Cut two reels, and more.", next: "The ad." }, items: [{ taskId: reel, proof: ["https://docs.google.com/a"], note: "" }] }, new Date(NOW + 3_600_000));
    let [again] = (await reports()).reports;
    expect(again).toMatchObject({ id: first.id, answers: { done: "Cut two reels, and more." }, items: [{ taskId: reel, outcome: "checked" }] });
    expect(again.updatedAt).toBe(NOW + 3_600_000);
    // New proof: it needs a new look.
    await sends({ items: [{ taskId: reel, proof: ["https://docs.google.com/b"], note: "" }] }, new Date(NOW + 7_200_000));
    [again] = (await reports()).reports;
    expect(again.items[0]).toMatchObject({ proof: ["https://docs.google.com/b"], outcome: null });
  });

  it("is sent from their own page, and comes back with their page", async () => {
    const signedIn = await login(
      new Request(`${SITE}/api/login`, { method: "POST", headers: { host: "127.0.0.1:3100", origin: SITE, "content-type": "application/json", "x-forwarded-for": "10.3.3.3" }, body: JSON.stringify({ email: LUIS.email, password: LUIS.password }) }),
    );
    const cookie = new RegExp(`${SESSION_COOKIE}=[^;]*`).exec(signedIn.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`)) ?? "")?.[0] ?? "";
    const reel = await idOf("Cut the Harbor reel");
    // The report's day is the browser's: today on the server's clock here.
    const today = new Date().toISOString().slice(0, 10);
    const body = { day: today, answers: { done: "Cut the reel.", next: "Hooks." }, items: [{ taskId: reel, proof: ["https://drive.google.com/file/d/1"], note: "" }] };
    const post = (origin: string) => new Request(`${SITE}/api/my-tasks/eod`, { method: "POST", headers: { host: "127.0.0.1:3100", cookie, origin, "content-type": "application/json" }, body: JSON.stringify(body) });
    expect((await sendMyReport(post("https://elsewhere.example"), db)).status).toBe(403);
    const res = await sendMyReport(post(SITE), db);
    expect(res.status).toBe(200);
    const page = await res.json();
    expect(page.reports).toHaveLength(1);
    expect(page.reports[0]).toMatchObject({ day: today, items: [{ taskId: reel, proof: ["https://drive.google.com/file/d/1"] }] });
  });

  it("reads any day, past the two weeks the board keeps: the board everyone's, a person only their own", async () => {
    const boardDay = (request: Request) => boardReportsOn(request, db);
    const signIn = (email: string, password: string) =>
      login(new Request(`${SITE}/api/login`, { method: "POST", headers: { host: "127.0.0.1:3100", origin: SITE, "content-type": "application/json", "x-forwarded-for": "10.3.3.3" }, body: JSON.stringify({ email, password }) }));
    const cookieOf = (res: Response) => new RegExp(`${SESSION_COOKIE}=[^;]*`).exec(res.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`)) ?? "")?.[0] ?? "";
    const get = (path: string, cookie: string) => new Request(`${SITE}${path}`, { headers: { host: "127.0.0.1:3100", cookie, "sec-fetch-site": "same-origin" } });
    // A report from a month ago, older than the board keeps, and one on DAY.
    const reel = await idOf("Cut the Harbor reel");
    await db.run("insert into eod_reports (id, owner_id, member_id, day, answers, sent_at, updated_at) values ('r_old', $1, 'u_luis', '2026-09-08', '{\"done\": \"Old work\"}', $2, $2)", [OWNER_ID, NOW - 30 * 86_400_000]);
    await sends({ items: [{ taskId: reel, proof: ["https://docs.google.com/a"], note: "" }] });

    const owner = cookieOf(await signIn("jeremy@example.com", "the owner's password"));
    const old = await (await boardDay(get("/api/eod?day=2026-09-08", owner))).json();
    expect(old).toMatchObject({ day: "2026-09-08", reports: [{ id: "r_old", name: "Luis Ramos", answers: { done: "Old work" } }] });
    expect((await (await boardDay(get(`/api/eod?day=${DAY}`, owner))).json()).reports.map((r: { day: string }) => r.day)).toEqual([DAY]);
    expect((await boardDay(get("/api/eod?day=last week", owner))).status).toBe(400);
    expect((await boardDay(get("/api/eod?day=2026-09-08", ""))).status).toBe(401);

    const luis = cookieOf(await signIn(LUIS.email, LUIS.password));
    expect(await (await myReportOn(get("/api/my-tasks/eod?day=2026-09-08", luis), db)).json()).toMatchObject({ day: "2026-09-08", report: { id: "r_old" } });
    expect(await (await myReportOn(get("/api/my-tasks/eod?day=2026-09-01", luis), db)).json()).toEqual({ day: "2026-09-01", report: null });
    // The board's reading is for logins only: a task login is not one.
    expect((await boardDay(get("/api/eod?day=2026-09-08", luis))).status).toBe(401);
  });
});
