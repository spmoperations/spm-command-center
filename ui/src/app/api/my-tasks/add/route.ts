import { ready } from "@/server/boot";
import { addMyTask } from "@/server/my-tasks";

/** Someone with a task login adds a task for themselves: { title, description, due, line }. */
export async function POST(request: Request) {
  return addMyTask(request, await ready());
}
