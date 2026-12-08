// Which login's outbox goes out straight after a change on screen, when sending is on (see
// app/api/action): the message the change queued is sent at once, not at the next scheduled run.
import type { Db } from "./db";
import { digestPoster } from "./digest";

/** Changes that queue a message from the signed-in login's own account. */
const SENDS = new Set(["sendReply", "replyEmail", "composeEmail", "delegateTask", "delegateConversation", "sendReminder"]);

/** The login whose outbox to send now after change `type` by `signedIn`, or null for none. */
export async function sendsNowFrom(db: Db, type: string, signedIn: string): Promise<string | null> {
  if (SENDS.has(type)) return signedIn;
  // "Post now" on the digest goes from the login picked to post it, who may be someone else.
  if (type === "postDigestNow") return digestPoster(db);
  return null;
}
