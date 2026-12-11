// Chasing open tasks: the order, the reminder sent on Slack, and the daily digest's words and timing.
import { describe, expect, it } from "vitest";
import { chaseOrder, digestIsDue, digestMessages, inAmsterdam, reminderMessage, type ChaseTask } from "./chase";

const TODAY = "2026-12-07";
const task = (ticket: string, title: string, due: string, client = ""): ChaseTask => ({ ticket, title, client, due, link: `https://cc.example/tasks?task=${ticket}` });

describe("chasing open tasks", () => {
  it("lists overdue first, then by due date, and no due date last", () => {
    const list = [task("SPM-1", "No date", ""), task("SPM-2", "Next week", "2026-12-14"), task("SPM-3", "Late", "2026-12-01"), task("SPM-4", "Later late", "2026-12-04"), task("SPM-5", "Today", "2026-12-07")];
    expect(chaseOrder(list, TODAY).map((t) => t.title)).toEqual(["Late", "Later late", "Today", "Next week", "No date"]);
  });

  it("writes the reminder for one person: tagged, numbered, client, due, overdue marked, a date asked for, each title linked", () => {
    const text = reminderMessage("<@UMAYA>", [task("SPM-7", "Cut the reel", "2026-12-09", "Harbor"), task("SPM-8", "Fix the hook", "2026-12-02"), task("SPM-9", "Send | the deck", "")], TODAY);
    expect(text).toBe(
      [
        "Hey <@UMAYA>, quick check on your open tasks:",
        "",
        "1. <https://cc.example/tasks?task=SPM-8|Fix the hook>, due Wed, Dec 2 :warning: overdue",
        "2. <https://cc.example/tasks?task=SPM-7|Cut the reel> (Harbor), due Wed, Dec 9",
        "3. <https://cc.example/tasks?task=SPM-9|Send / the deck>, no due date, please add one",
        "",
        "Can you reply per number with: done / new ETA / blocked (+ by what)?",
        "Thanks!",
      ].join("\n"),
    );
    // What Slack would read as its own codes is written out.
    expect(reminderMessage("<@U1>", [{ ...task("SPM-1", "<b>R&D</b>", "", "A<B"), link: "" }], TODAY)).toContain("1. &lt;b&gt;R&amp;D&lt;/b&gt; (A&lt;B), no due date");
  });

  it("names who a task is for outside the team, next to its client", () => {
    const leads = { ...task("SPM-1", "List the leads to call back", "2026-12-09", "Northside"), outside: "Rene Park" };
    expect(reminderMessage("<@U1>", [leads, { ...leads, client: "" }], TODAY)).toContain("List the leads to call back> (Northside, task for Rene Park), due Wed, Dec 9\n2. <https://cc.example/tasks?task=SPM-1|List the leads to call back> (task for Rene Park), due");
    expect(digestMessages([{ name: "Maya", slackId: "U1", tasks: [leads] }], TODAY).thread[0].text).toContain("Northside · task for Rene Park · due Wed, Dec 9");
  });

  it("writes the digest: the day and everyone's counts in the channel, and a part per person for the thread", () => {
    const { summary, thread } = digestMessages(
      [
        { name: "Maya", slackId: "UQ1", tasks: [task("SPM-7", "Cut the reel", "2026-12-09", "Harbor"), task("SPM-8", "Fix the hook", "2026-12-02"), task("SPM-9", "Plan the shoot", "")] },
        { name: "Nobody yet", slackId: null, tasks: [] },
        { name: "daniel", slackId: null, tasks: [task("SPM-3", "Edit | cut", "", "R&D")] },
      ],
      TODAY,
    );
    // Names, not tags: the tag is in the thread, next to their own tasks, so each is notified once.
    expect(summary).toBe(
      [
        "Good morning team :sunny:",
        "*Open tasks for today, Mon, Dec 7:* 4 open, 1 overdue",
        "",
        "• *daniel*: 1 open, 0 overdue",
        "• *Maya*: 3 open, 1 overdue",
        "",
        "Everyone's tasks are in the thread. Please reply there per task: done / new ETA / blocked.",
      ].join("\n"),
    );
    expect(thread).toEqual([
      { tag: "*daniel*", text: ["*daniel* · 1 open, 0 overdue", "", "*No due date, please add one*", "1. <https://cc.example/tasks?task=SPM-3|Edit / cut>", "\u2003\u2002R&amp;D"].join("\n") },
      { tag: "<@UQ1>", text: [
        "<@UQ1> · 3 open, 1 overdue",
        "",
        ":warning: *Overdue*",
        "1. <https://cc.example/tasks?task=SPM-8|Fix the hook>",
        "\u2003\u2002due Wed, Dec 2",
        "",
        "*Coming up*",
        "2. <https://cc.example/tasks?task=SPM-7|Cut the reel>",
        "\u2003\u2002Harbor · due Wed, Dec 9",
        "",
        "*No due date, please add one*",
        "3. <https://cc.example/tasks?task=SPM-9|Plan the shoot>",
      ].join("\n") },
    ]);
    expect(digestMessages([{ name: "Q", slackId: "U1", tasks: [] }], TODAY)).toEqual({ summary: "Good morning team :sunny: All clear for Mon, Dec 7 :white_check_mark: Nobody has open tasks.", thread: [] });
  });

  it("goes out at 9:00 Amsterdam time on weekdays, once a day, summer and winter", () => {
    // Monday 7 Dec 2026, winter time (UTC+1): 9:00 is 8:00 UTC.
    expect(inAmsterdam(new Date("2026-12-07T08:00:00Z"))).toEqual({ day: "2026-12-07", weekday: 1, minutes: 540 });
    expect(digestIsDue(null, new Date("2026-12-07T07:59:00Z")).due).toBe(false);
    expect(digestIsDue(null, new Date("2026-12-07T08:00:00Z"))).toEqual({ due: true, day: "2026-12-07" });
    expect(digestIsDue("2026-12-07", new Date("2026-12-07T10:00:00Z")).due).toBe(false);
    // Saturday and Sunday: none.
    expect(digestIsDue("2026-12-04", new Date("2026-12-05T10:00:00Z")).due).toBe(false);
    expect(digestIsDue("2026-12-04", new Date("2026-12-06T10:00:00Z")).due).toBe(false);
    // Summer time (UTC+2): 9:00 is 7:00 UTC.
    expect(digestIsDue(null, new Date("2026-06-08T07:00:00Z")).due).toBe(true);
    expect(digestIsDue(null, new Date("2026-06-08T06:59:00Z")).due).toBe(false);
  });
});
