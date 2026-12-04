-- End-of-day reports (see server/eod.ts): at the end of their day, someone on the team list sends,
-- from their own task page, the tasks they finished or worked on with proof of each (links, such as
-- a Google Doc, or a note), and answers a few questions. The team reads them on the board's EOD tab
-- and checks each finished task, or sends it back.
--
-- eod_reports        One per person a day, the team's: owner_id is the owner, as for tickets.
--   member_id        Who sent it: someone on the team list. Taking them off the list removes it.
--   day              Their own day (YYYY-MM-DD), as their browser has it.
--   answers          The questions' answers, by question: {"done": "…", "blocked": "…", "next": "…"}.
--   sent_at          When it was first sent; updated_at when last changed (it can be sent again that day).
-- eod_items          The tasks in a report.
--   status           The task's status when the report was sent.
--   proof            Links showing the work: ["https://docs.google.com/…"].
--   note             What was done, in their words.
--   outcome          Empty until someone on the team looks: 'checked', or 'sent_back' with outcome_note
--                    saying why (the task goes back to In progress). outcome_by is that login.
--
-- Only adds: the code running before this one goes on working as it did. Locked like every
-- other table (see 0002). Safe to run more than once.

create table if not exists eod_reports (
  id          text primary key,
  owner_id    text not null references users(id) on delete cascade,
  member_id   text not null references team_members(id) on delete cascade,
  day         text not null,
  answers     jsonb not null default '{}',
  sent_at     bigint not null,
  updated_at  bigint not null,
  unique (owner_id, member_id, day)
);
create index if not exists eod_reports_day on eod_reports (owner_id, day);
alter table eod_reports enable row level security;

create table if not exists eod_items (
  report_id     text not null references eod_reports(id) on delete cascade,
  owner_id      text not null references users(id) on delete cascade,
  task_id       text not null,
  status        text not null,
  proof         jsonb not null default '[]',
  note          text not null default '',
  outcome       text check (outcome is null or outcome in ('checked', 'sent_back')),
  outcome_note  text,
  outcome_by    text,
  outcome_at    bigint,
  position      integer not null default 0,
  primary key (report_id, task_id)
);
create index if not exists eod_items_task on eod_items (owner_id, task_id);
alter table eod_items enable row level security;
