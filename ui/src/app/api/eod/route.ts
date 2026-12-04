import { connection } from "next/server";
import { ready } from "@/server/boot";
import { boardReportsOn } from "@/server/eod";

/** ?day= Everyone's end-of-day reports of that day, for the board's EOD tab: it keeps only the last two weeks itself. Logins only. */
export async function GET(request: Request) {
  await connection();
  return boardReportsOn(request, await ready());
}
