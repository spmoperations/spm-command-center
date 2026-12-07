// The requests of the page of someone who signs in to see only their tasks (app/my-tasks), kept
// here so the tests can run them: reading their tickets, moving one along the board, adding a
// task for themselves, sending their end-of-day report and, when the owner allowed it, sending
// the owner a task.
import type { MyTasksAnswer, TicketStatus } from "@/core/types";
import type { Db } from "./db";
import { failed, fromDashboard, refused, signInFirst } from "./http";
import { sessionOf } from "./session";
import { memberOfSession, type Member } from "./task-logins";
import { asDay, daysBefore, memberSendsReport, reportsOf } from "./eod";
import { mayMemberSend, memberAddsTicket, memberSendsTicket, memberSentTickets, memberSetsStatus, memberTickets } from "./tickets";

/** How far back their own end-of-day reports go on their page. */
const OWN_REPORT_DAYS = 7;

/** Their name, their tickets, their own end-of-day reports and, when they may send the owner tasks, those they sent. */
async function answer(db: Db, member: Member): Promise<MyTasksAnswer> {
  const [tasks, send, reports] = await Promise.all([
    memberTickets(db, member.id),
    mayMemberSend(db, member.id),
    reportsOf(db, { memberId: member.id, sinceDay: daysBefore(new Date(), OWN_REPORT_DAYS) }),
  ]);
  return { name: member.name, tasks, reports, ...(send ? { send: { to: send.to, sent: await memberSentTickets(db, member.id) } } : {}) };
}

/** Their page's data, and nothing else. Signed out when the session is not a task login's, or no longer matches it. */
export async function myTasks(request: Request, db: Db): Promise<Response> {
  try {
    const member = await memberOfSession(db, sessionOf(request));
    if (!member) return signInFirst(request);
    return Response.json(await answer(db, member));
  } catch (error) {
    return failed(error, 500);
  }
}

/** Moves one of their own tickets along the board: { id, status }. Answers with their page as it is now. */
export async function moveMyTask(request: Request, db: Db): Promise<Response> {
  if (!fromDashboard(request)) return refused();
  try {
    const member = await memberOfSession(db, sessionOf(request));
    if (!member) return signInFirst(request);
    // The status is checked against the board's own (see memberSetsStatus).
    const { id, status } = (await request.json()) as { id?: unknown; status?: unknown };
    await db.transaction((tx) => memberSetsStatus(tx, member, String(id ?? ""), status as TicketStatus));
    return Response.json(await answer(db, member));
  } catch (error) {
    return failed(error);
  }
}

/**
 * Sends the owner a task: { title, description, due, line }. Refused unless the owner turned it
 * on for them (see `memberSendsTicket`). Answers with the task's name on the board and their page as it is now.
 */
export async function sendMyTask(request: Request, db: Db): Promise<Response> {
  if (!fromDashboard(request)) return refused();
  try {
    const member = await memberOfSession(db, sessionOf(request));
    if (!member) return signInFirst(request);
    const input = (await request.json()) as { title?: unknown; description?: unknown; due?: unknown; line?: unknown };
    const ticket = await db.transaction((tx) => memberSendsTicket(tx, member, input));
    return Response.json({ ticket, ...(await answer(db, member)) });
  } catch (error) {
    return failed(error);
  }
}

/** Sends their end-of-day report: { day, answers, items } (see `memberSendsReport`). Answers with their page as it is now. */
export async function sendMyReport(request: Request, db: Db): Promise<Response> {
  if (!fromDashboard(request)) return refused();
  try {
    const member = await memberOfSession(db, sessionOf(request));
    if (!member) return signInFirst(request);
    await memberSendsReport(db, member, (await request.json()) as { day?: unknown; answers?: unknown; items?: unknown });
    return Response.json(await answer(db, member));
  } catch (error) {
    return failed(error);
  }
}

/** ?day= Their own report of one day, any day, for the EOD tab of their page: { day, report }, the report null when there is none. */
export async function myReportOn(request: Request, db: Db): Promise<Response> {
  try {
    const member = await memberOfSession(db, sessionOf(request));
    if (!member) return signInFirst(request);
    const day = asDay(new URL(request.url).searchParams.get("day"));
    if (!day) return failed(new Error("Which day?"));
    const [report] = await reportsOf(db, { sinceDay: day, untilDay: day, memberId: member.id });
    return Response.json({ day, report: report ?? null });
  } catch (error) {
    return failed(error, 500);
  }
}

/** Adds a task for themselves: { title, description, due, line } (see `memberAddsTicket`). Answers with the task's name on the board and their page as it is now. */
export async function addMyTask(request: Request, db: Db): Promise<Response> {
  if (!fromDashboard(request)) return refused();
  try {
    const member = await memberOfSession(db, sessionOf(request));
    if (!member) return signInFirst(request);
    const input = (await request.json()) as { title?: unknown; description?: unknown; due?: unknown; line?: unknown };
    const ticket = await db.transaction((tx) => memberAddsTicket(tx, member, input));
    return Response.json({ ticket, ...(await answer(db, member)) });
  } catch (error) {
    return failed(error);
  }
}
