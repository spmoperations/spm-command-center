-- The daily task digest (see server/digest.ts): at 9:00 Amsterdam time on weekdays, one message in
-- the team's channel tags everyone with open tasks and lists them, overdue first. Off until a
-- login turns it on in Settings.
--
-- task_digest      One row, the team's: owner_id is the owner, as for tickets.
--   enabled        Whether it goes out on its own each weekday.
--   channel_id     The Slack channel it is posted in, and its name to show.
--   post_as        The login whose Slack account posts it. Removing that login switches it off.
--   only_people    For a first test: only these people (TeamPerson ids, such as "member:u_1"); [] is everyone.
--   last_day       The last day (YYYY-MM-DD, Amsterdam) it went out, so a day has one at most.
--
-- Only adds: the code running before this one goes on working as it did. Locked like every
-- other table (see 0002). Safe to run more than once.

create table if not exists task_digest (
  owner_id      text primary key references users(id) on delete cascade,
  enabled       boolean not null default false,
  channel_id    text,
  channel_name  text,
  post_as       text references users(id) on delete set null,
  only_people   jsonb not null default '[]',
  last_day      text,
  updated_at    bigint not null
);
alter table task_digest enable row level security;
