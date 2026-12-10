-- Who a task is for outside the team, such as a client's own person named on a call. The task is
-- given to someone on the team, who follows up with them (see server/tickets.ts).
--
-- tasks.outside   Their name, as typed or as the call named them. Empty for a task within the team.
--
-- Only adds: the code running before this one goes on working as it did, and no task changes.
-- Safe to run more than once.

alter table tasks add column if not exists outside text not null default '';
