import { connection } from "next/server";
import { ready } from "@/server/boot";
import { myReportOn, sendMyReport } from "@/server/my-tasks";

/** ?day= Their own end-of-day report of that day, or null. */
export async function GET(request: Request) {
  await connection();
  return myReportOn(request, await ready());
}

/** Someone with a task login sends their end-of-day report: { day, answers, items }. */
export async function POST(request: Request) {
  return sendMyReport(request, await ready());
}
