import { ready } from "@/server/boot";
import { sendMyReport } from "@/server/my-tasks";

/** Someone with a task login sends their end-of-day report: { day, answers, items }. */
export async function POST(request: Request) {
  return sendMyReport(request, await ready());
}
