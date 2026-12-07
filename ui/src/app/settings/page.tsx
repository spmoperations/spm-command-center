"use client";

import { DigestSettings } from "@/components/Digest";
import Link from "next/link";
import { useState } from "react";
import { Seg } from "@/components/bits";
import { Combo } from "@/components/Combo";
import { bookingKey, DEPARTMENTS, DEPTS, LINE_NAME, liveSources, PERSONAL_SIDE, PRIORITY_NAME, SOURCE_NAME, TASK_LINE_NAME, TASK_LINES, TEAM_GOOGLE_DOMAIN } from "@/core/config";
import { ago } from "@/core/dates";
import { describeInterval, jobById, liveJobs, type Connection } from "@/core/jobs";
import { PROVIDER_NAME } from "@/core/providers";
import { ruleHits } from "@/core/rules";
import type { AppState, ChatLine, JobSetting, Line, OwnerChats, Person, Priority, Rule, Source, TaskLine, TeamLogin } from "@/core/types";
import {
  addHandle, addPerson, addRule, addTeamLogin, bookingPageName, clearManualPriorities, deleteRule, moveRule, removeHandle, removePerson, removeTaskLogin, runJobNow, setPersonTelegram,
  removeTeamLogin, setChannelSelected, setChatLine, setImportant, setJobEnabled, setJobInterval, setMemberSends, setTaskLogin, setTeamPassword, setTelegramSync, syncNow, toast, togglePersonDept, turnOffTeamLogin, useApp,
  type App, type RuleKind,
} from "@/store/store";

function IntervalInput({ setting }: { setting: JobSetting }) {
  const job = jobById(setting.id);
  const [value, setValue] = useState(String(setting.intervalMin));
  const commit = () => {
    const minutes = Number(value);
    if (value.trim() === "" || !Number.isFinite(minutes)) return setValue(String(setting.intervalMin));
    if (minutes < job.minMin) toast(`${job.name}: the fastest allowed is every ${job.minMin} minutes`);
    setJobInterval(setting.id, minutes);
  };
  return (
    <span className="interval">
      Every
      <input className="f num" type="number" min={job.minMin} value={value} aria-label={`Minutes between runs: ${job.name}`} onChange={(e) => setValue(e.target.value)} onBlur={commit} />
      min
    </span>
  );
}

function Timers({ app }: { app: App }) {
  /** What a job is still waiting for, or null when it can run. */
  const waitingFor = (needs: Connection | null): string | null => {
    if (!needs) return null;
    if (needs === "ai") return app.state.aiConfigured ? null : "Waiting for the AI key";
    return app.state.connections[needs].connected ? null : `Waiting for ${PROVIDER_NAME[needs]}`;
  };
  // Only the checks that work today. The one that sends has nothing to do while sending is off.
  const jobs = liveJobs(app.state.telegramAvailable, app.state.googleAvailable).filter((job) => job.id !== "outbox-retry" || app.state.sendingEnabled);
  const anyAI = jobs.some((job) => job.usesAI);
  return (
    <div className="panel set-sec" id="timers">
      <div className="panel-head">
        <h3>Sync</h3>
        <button className="btn primary" disabled={app.ui.syncing} onClick={() => void syncNow()}>
          {app.ui.syncing ? "Syncing…" : "Sync now"}
        </button>
      </div>
      <p className="set-intro">
        New messages and calls come in by themselves, each check on its own timer. <strong>Sync now</strong> runs all of them straight away; <strong>Run now</strong> runs just one. Change how often a check runs, or switch it off. Every timer has a fastest allowed value, so a check can never run often enough to get blocked by Slack, Fathom or Google. A check waits until its source is connected on the <Link href="/connections">Connections</Link> page.
      </p>
      <div className="table-scroll">
        <table className="set">
          <thead>
            <tr>
              <th>What it does</th>
              <th>Shows up in</th>
              <th>How often</th>
              <th>Fastest</th>
              {anyAI && <th>Uses AI</th>}
              <th>On</th>
              <th>Last run</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {jobs.map((job) => {
              const setting = app.state.jobs.find((j) => j.id === job.id) ?? { id: job.id, intervalMin: job.defaultMin, enabled: true };
              const status = app.state.jobStatus[job.id];
              const waiting = waitingFor(job.needs);
              return (
                <tr key={job.id}>
                  <td style={{ fontWeight: 600 }}>{job.name}</td>
                  <td>{job.tab}</td>
                  {/* Keyed by the saved value, so the field shows the clamped number after a save. */}
                  <td>{job.follows ? <span className="waiting">After each message check</span> : <IntervalInput key={setting.intervalMin} setting={setting} />}</td>
                  <td className="num">{job.follows ? "–" : describeInterval(job.minMin)}</td>
                  {anyAI && <td>{job.usesAI ? <strong>Yes</strong> : "No"}</td>}
                  <td>
                    <input type="checkbox" checked={setting.enabled} aria-label={`${job.name}: on`} onChange={(e) => setJobEnabled(job.id, e.target.checked)} />
                  </td>
                  <td>
                    <span className="waiting" style={status?.ok === false && !waiting ? { color: "var(--bad)" } : undefined}>
                      {!setting.enabled
                        ? "Switched off"
                        : (waiting ?? (status?.lastRunAt ? `${ago(status.lastRunAt, app.now.getTime())} ago: ${status.message ?? (status.ok ? "done" : "failed")}` : "Not run yet"))}
                    </span>
                  </td>
                  <td style={{ textAlign: "right" }}>
                    <button className="btn" disabled={Boolean(waiting) || app.ui.syncing || app.ui.running.includes(job.id)} onClick={() => void runJobNow(job.id)}>
                      {app.ui.running.includes(job.id) ? "Running…" : "Run now"}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Channels({ app }: { app: App }) {
  const [filter, setFilter] = useState("");
  const { channels } = app.state;
  const shown = channels.filter((c) => c.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const selected = channels.filter((c) => c.selected).length;
  return (
    <div className="panel set-sec" id="channels">
      <div className="panel-head">
        <h3>Slack channels</h3>
        <span className="muted" style={{ fontSize: 13 }}>
          {selected} of {channels.length} read
        </span>
      </div>
      <p className="set-intro">
        Direct and group messages are always read, and so is any message that tags you, wherever it is. Tick the channels you also want read in full. A change applies from the next check.
      </p>
      {channels.length === 0 ? (
        <p className="empty">Your channels appear here once Slack is connected and the channel list has been read.</p>
      ) : (
        <>
          <div style={{ padding: "0 16px 10px" }}>
            <input className="f" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a channel" aria-label="Find a channel" style={{ width: "min(100%, 320px)" }} />
          </div>
          <ul className="channel-list">
            {shown.map((c) => (
              <li key={c.id}>
                <label>
                  <input type="checkbox" checked={c.selected} onChange={(e) => setChannelSelected(c.id, e.target.checked)} />
                  <span>#{c.name}</span>
                  {c.kind === "private" && <span className="chip">Private</span>}
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

type TelegramKind = "all" | "direct" | "group";

/**
 * Which Telegram chats come in, for the signed-in person's own account. Only ticked ones do; a
 * new chat shows here unticked. Unticking one removes it and its messages from the dashboard.
 */
function TelegramChats({ app }: { app: App }) {
  const { state } = app;
  const [filter, setFilter] = useState("");
  const [kind, setKind] = useState<TelegramKind>("all");
  const [onlyTicked, setOnlyTicked] = useState(false);
  const [confirming, setConfirming] = useState(false);
  if (!state.telegramAvailable || !state.connections.telegram.connected) return null;
  const words = filter.trim().toLowerCase();
  // The chats written in most recently first: those are the ones worth deciding on.
  const shown = [...state.telegramChats]
    .sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0) || a.name.localeCompare(b.name))
    .filter((c) => (!words || c.name.toLowerCase().includes(words)) && (kind === "all" || (kind === "direct") === (c.kind === "direct")) && (!onlyTicked || c.synced));
  const ticked = state.telegramChats.filter((c) => c.synced).length;
  const off = shown.filter((c) => !c.synced);
  const on = shown.filter((c) => c.synced);
  return (
    <div className="panel set-sec" id="telegram">
      <div className="panel-head">
        <h3>Telegram chats</h3>
        <span className="muted" style={{ fontSize: 13 }}>
          {ticked} of {state.telegramChats.length} come in
        </span>
      </div>
      <p className="set-intro">
        Only the chats ticked here come in: a person, a group (everything in it) or a channel. A new chat shows here unticked, so nothing new comes in until you tick it. Unticking a chat removes it and
        its messages from the dashboard at once; Telegram itself is not touched. A chat you tick comes in from the next check, starting with its last few days.
      </p>
      {state.telegramChats.length === 0 ? (
        <p className="empty">This list fills in once Telegram has been read.</p>
      ) : (
        <>
          <div className="imp-tools">
            <input className="f" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a person, group or channel" aria-label="Find a Telegram chat" />
            <Seg<TelegramKind> value={kind} label="Which chats" onChange={setKind} options={[["all", "All"], ["direct", "People"], ["group", "Groups and channels"]]} />
            <label className="inline-check">
              <input type="checkbox" checked={onlyTicked} onChange={(e) => setOnlyTicked(e.target.checked)} /> Only ticked
            </label>
          </div>
          <div className="tg-bulk">
            {off.length > 0 && (
              <button className="linkbtn" onClick={() => setTelegramSync(off.map((c) => c.id), true)}>
                Tick all {off.length} shown
              </button>
            )}
            {on.length > 0 &&
              (confirming ? (
                <span>
                  Untick {on.length}? {on.length === 1 ? "Its" : "Their"} messages leave the dashboard.{" "}
                  <button
                    className="btn bad"
                    onClick={() => {
                      setConfirming(false);
                      setTelegramSync(on.map((c) => c.id), false);
                    }}
                  >
                    Untick {on.length}
                  </button>{" "}
                  <button className="linkbtn" onClick={() => setConfirming(false)}>
                    Cancel
                  </button>
                </span>
              ) : (
                <button className="linkbtn" onClick={() => setConfirming(true)}>
                  Untick all {on.length} shown
                </button>
              ))}
          </div>
          <ul className="channel-list tg-list">
            {shown.map((c) => (
              <li key={c.id}>
                <label>
                  <input type="checkbox" checked={c.synced} onChange={(e) => setTelegramSync([c.id], e.target.checked, c.name)} />
                  <span>{c.name}</span>
                  <span className="chip">{c.kind === "direct" ? "Person" : c.kind === "channel" ? "Channel" : "Group"}</span>
                  {c.lastAt != null && <span className="muted tg-when">{ago(c.lastAt, app.now.getTime())} ago</span>}
                </label>
              </li>
            ))}
            {shown.length === 0 && <li className="muted">{onlyTicked && !words ? "Nothing ticked here yet." : "Nothing matches that."}</li>}
          </ul>
        </>
      )}
    </div>
  );
}

type ImportantTab = "slack-chat" | "slack-person" | "telegram-chat" | "telegram-person";
type PickList = { source: "slack" | "telegram"; kind: "chat" | "person"; label: string; find: string; items: { id: string; name: string; note?: string }[] };

/** The Slack channels and people, and the Telegram groups and people, to pick from; Telegram only when `telegram`. */
function pickLists(chats: OwnerChats, telegram: boolean): { lists: Record<ImportantTab, PickList>; tabs: ImportantTab[] } {
  const lists: Record<ImportantTab, PickList> = {
    "slack-chat": { source: "slack", kind: "chat", label: "Slack channels", find: "Find a channel", items: chats.channels.map((c) => ({ id: c.id, name: `#${c.name}`, note: c.kind === "private" ? "Private" : undefined })) },
    "slack-person": { source: "slack", kind: "person", label: "Slack people", find: "Find a person", items: chats.slackPeople },
    "telegram-chat": { source: "telegram", kind: "chat", label: "Telegram groups", find: "Find a group or channel", items: chats.telegramChats.filter((c) => c.kind !== "direct").map((c) => ({ id: c.id, name: c.name, note: c.kind === "channel" ? "Channel" : undefined })) },
    "telegram-person": { source: "telegram", kind: "person", label: "Telegram people", find: "Find a person", items: chats.telegramPeople },
  };
  return { lists, tabs: (Object.keys(lists) as ImportantTab[]).filter((t) => telegram || lists[t].source === "slack") };
}

/** The signed-in person's own chats and people. */
const ownChats = (state: AppState): OwnerChats => ({ channels: state.channels, slackPeople: state.slackPeople, telegramChats: state.telegramChats, telegramPeople: state.telegramPeople });

/**
 * The channels, chats and people that matter most. Their messages go to the top of the inbox,
 * marked Important, whether or not they tag the owner.
 */
function Important({ app }: { app: App }) {
  const { state } = app;
  const [tab, setTab] = useState<ImportantTab>("slack-chat");
  const [filter, setFilter] = useState("");
  const [onlyTicked, setOnlyTicked] = useState(false);
  const { lists, tabs } = pickLists(ownChats(state), state.telegramAvailable && state.connections.telegram.connected);
  const current = lists[tabs.includes(tab) ? tab : "slack-chat"];
  const ticked = (source: string, kind: string, id: string) => state.important.some((i) => i.source === source && i.kind === kind && i.id === id);
  const count = (t: ImportantTab) => state.important.filter((i) => i.source === lists[t].source && i.kind === lists[t].kind).length;
  const words = filter.trim().toLowerCase();
  const shown = current.items.filter((i) => (!words || i.name.toLowerCase().includes(words)) && (!onlyTicked || ticked(current.source, current.kind, i.id)));
  return (
    <div className="panel set-sec" id="important">
      <div className="panel-head">
        <h3>Important</h3>
        <span className="muted" style={{ fontSize: 13 }}>
          {state.important.length} ticked
        </span>
      </div>
      <p className="set-intro">
        Tick the channels, groups and people that matter most. Their messages go to the top of the inbox as High, marked Important, whether or not they tag you. A person counts in your direct chat with them, and wherever they wrote the latest message. A priority you set by hand in the inbox keeps your choice.
      </p>
      <div className="imp-tabs" role="tablist" aria-label="What to tick">
        {tabs.map((t) => (
          <button key={t} role="tab" aria-selected={current === lists[t]} onClick={() => setTab(t)}>
            {lists[t].label} <span className="n">{count(t)}</span>
          </button>
        ))}
      </div>
      {current.items.length === 0 ? (
        <p className="empty">{current.source === "slack" ? "This list fills in once Slack is connected and its channel and people list has been read." : "This list fills in once Telegram has been read."}</p>
      ) : (
        <>
          <div className="imp-tools">
            <input className="f" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={current.find} aria-label={current.find} />
            <label className="inline-check">
              <input type="checkbox" checked={onlyTicked} onChange={(e) => setOnlyTicked(e.target.checked)} /> Only ticked
            </label>
          </div>
          <ul className="channel-list">
            {shown.map((i) => (
              <li key={i.id}>
                <label>
                  <input type="checkbox" checked={ticked(current.source, current.kind, i.id)} onChange={(e) => setImportant(current.source, current.kind, i.id, i.name, e.target.checked)} />
                  <span>{i.name}</span>
                  {i.note && <span className="chip">{i.note}</span>}
                </label>
              </li>
            ))}
            {shown.length === 0 && <li className="muted">{onlyTicked && !words ? "Nothing ticked here yet." : "Nothing matches that."}</li>}
          </ul>
        </>
      )}
    </div>
  );
}

type LineTab = ImportantTab | "call" | "booking";
type LineList = {
  source: ChatLine["source"];
  kind: ChatLine["kind"];
  label: string;
  find: string;
  items: { id: string; name: string; note?: string; link?: string }[];
  /** The note on a pick no longer in the list, which still shows by the name it was picked under. */
  gone?: string;
  /** Why the list is empty. */
  empty: string;
};

/**
 * Adds a booking link by hand, with its line, kept with the page's name in Calendly: a call
 * booked through it is known by that name from the invite on the calendar.
 */
function AddBookingLink() {
  const [link, setLink] = useState("");
  const [line, setLine] = useState<TaskLine>("agency");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="imp-tools"
      onSubmit={async (e) => {
        e.preventDefault();
        const key = bookingKey(link);
        if (!key) return setError("Paste the whole booking link, such as https://calendly.com/your-team/intro-call.");
        setError(null);
        setBusy(true);
        const name = await bookingPageName(key);
        setBusy(false);
        setChatLine("calendly", "booking", key, name ?? key, line);
        setLink("");
      }}
    >
      <input className="f" value={link} onChange={(e) => setLink(e.target.value)} placeholder="Paste a booking link" aria-label="Booking link" />
      <select className={`f line-pick line-${line}`} value={line} onChange={(e) => setLine(e.target.value as TaskLine)} aria-label="Agency, Consulting or Sales for this link">
        {TASK_LINES.map((l) => (
          <option key={l} value={l}>
            {TASK_LINE_NAME[l]}
          </option>
        ))}
      </select>
      <button className="btn" disabled={busy}>
        {busy ? "Adding…" : "Add"}
      </button>
      {error && (
        <span className="form-error" role="alert">
          {error}
        </span>
      )}
    </form>
  );
}

/**
 * Agency, Consulting or Sales for each Slack channel, Telegram group and person, call and
 * booking link: every task that comes from one is labelled so on the board and in the review,
 * those already there too. The team's: everyone with a login picks from the owner's chats and
 * people and the team's calls, for everyone (see ChatLine).
 */
function ChatLines({ app }: { app: App }) {
  const { state } = app;
  const [tab, setTab] = useState<LineTab>("slack-chat");
  const [filter, setFilter] = useState("");
  const [onlyPicked, setOnlyPicked] = useState(false);
  // The owner's own lists: a team login is sent them (ownerChats); the owner has them as their own.
  const chats = state.ownerChats ?? ownChats(state);
  const telegram = state.ownerChats ? chats.telegramChats.length + chats.telegramPeople.length > 0 : state.telegramAvailable && state.connections.telegram.connected;
  const ownerName = state.me.isOwner ? null : (state.people.find((p) => p.role === "Owner")?.name ?? "the owner");
  const chatLists = pickLists(chats, telegram);
  const filled = (source: "slack" | "telegram") =>
    ownerName
      ? `This list fills in once ${ownerName}'s ${source === "slack" ? "Slack" : "Telegram"} has been read.`
      : source === "slack"
        ? "This list fills in once Slack is connected and its channel and people list has been read."
        : "This list fills in once Telegram has been read.";
  const lists = {
    ...Object.fromEntries(chatLists.tabs.map((t) => [t, { ...chatLists.lists[t], gone: "No longer in the list", empty: filled(chatLists.lists[t].source) }])),
    call: {
      source: "fathom",
      kind: "call",
      label: "Calls",
      find: "Find a call",
      items: state.callTitles.map((c) => ({ id: c.id, name: c.name, note: `${c.calls} ${c.calls === 1 ? "call" : "calls"}` })),
      gone: "No calls with this title now",
      empty: "This list fills in once calls have come in from Fathom.",
    },
    booking: {
      source: "calendly",
      kind: "booking",
      label: "Booking links",
      find: "Find a booking link",
      items: state.bookingTypes.map((b) => ({ id: b.id, name: b.name, link: b.id, note: b.inactive ? "No longer offered" : undefined })),
      empty: "",
    },
  } as Record<LineTab, LineList>;
  const tabs: LineTab[] = [...chatLists.tabs, "call", "booking"];
  const current = lists[tabs.includes(tab) ? tab : "slack-chat"];
  const picks = state.chatLines.filter((l) => l.source === current.source && l.kind === current.kind);
  const pickOf = (id: string) => picks.find((l) => l.id === id)?.line ?? null;
  const count = (t: LineTab) => state.chatLines.filter((l) => l.source === lists[t].source && l.kind === lists[t].kind).length;
  // A pick for a chat, person or call gone from the list since still shows, by the name it was picked under.
  const items = [...current.items, ...picks.filter((l) => !current.items.some((i) => i.id === l.id)).map((l) => ({ id: l.id, name: l.name, note: current.gone, link: current.kind === "booking" ? l.id : undefined }))];
  const words = filter.trim().toLowerCase();
  const shown = items.filter((i) => (!words || `${i.name} ${i.link ?? ""}`.toLowerCase().includes(words)) && (!onlyPicked || pickOf(i.id)));
  return (
    <div className="panel set-sec" id="lines">
      <div className="panel-head">
        <h3>Agency, Consulting or Sales</h3>
        <span className="muted" style={{ fontSize: 13 }}>
          {state.chatLines.length} picked
        </span>
      </div>
      <p className="set-intro">
        Pick which side of the business each channel, group, person, call and booking link is for. Every task that comes from one of them is labelled with it on the board and in the review,
        the tasks already there too, so it is clear whose it is. A person counts in a direct chat with them; a channel or group comes first. A call takes the line of the Calendly link it was
        booked through, else of its title: every call with the same title counts, so a weekly check-in is picked once. A label set on a task by hand wins. The list is{" "}
        {ownerName ? `${ownerName}'s` : "your"} channels, groups and people and the team&apos;s calls, and the picks are the team&apos;s: everyone with a login sees and sets the same.
      </p>
      <div className="imp-tabs" role="tablist" aria-label="What to pick for">
        {tabs.map((t) => (
          <button key={t} role="tab" aria-selected={current === lists[t]} onClick={() => setTab(t)}>
            {lists[t].label} <span className="n">{count(t)}</span>
          </button>
        ))}
      </div>
      {current.kind === "booking" && (
        <>
          <p className="st-help" style={{ padding: "0 16px" }}>
            A call booked through a picked link is known from the Calendly invite on the calendar, by the link&apos;s name, such as &ldquo;Introduction Session&rdquo;.
            {state.bookingTypes.length === 0 && (
              <>
                {" "}
                Connecting Calendly on the <Link href="/connections#calendly">Connections</Link> page is not needed for that. If it is connected, every link is listed here, and a link
                renamed in Calendly keeps working.
              </>
            )}
          </p>
          <AddBookingLink />
        </>
      )}
      {items.length === 0 ? (
        current.empty && <p className="empty">{current.empty}</p>
      ) : (
        <>
          <div className="imp-tools">
            <input className="f" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={current.find} aria-label={current.find} />
            <label className="inline-check">
              <input type="checkbox" checked={onlyPicked} onChange={(e) => setOnlyPicked(e.target.checked)} /> Only picked
            </label>
          </div>
          <ul className="channel-list line-list">
            {shown.map((i) => (
              <li key={i.id}>
                <span className="line-name" title={i.link ?? i.name}>
                  {i.name}
                  {i.link && i.link !== i.name && <span className="muted line-link">{i.link}</span>}
                </span>
                {i.note && <span className="chip">{i.note}</span>}
                <select
                  className={`f line-pick ${pickOf(i.id) ? `line-${pickOf(i.id)}` : ""}`}
                  value={pickOf(i.id) ?? ""}
                  aria-label={`Agency, Consulting or Sales: ${i.name}`}
                  onChange={(e) => setChatLine(current.source, current.kind, i.id, i.name, (e.target.value || null) as TaskLine | null)}
                >
                  <option value="">Not set</option>
                  {TASK_LINES.map((l) => (
                    <option key={l} value={l}>
                      {TASK_LINE_NAME[l]}
                    </option>
                  ))}
                </select>
              </li>
            ))}
            {shown.length === 0 && <li className="muted">{onlyPicked && !words ? "Nothing picked here yet." : "Nothing matches that."}</li>}
          </ul>
        </>
      )}
    </div>
  );
}

/**
 * How someone on the team list signs in to see only their own tasks, and nothing else of the
 * dashboard (see server/task-logins.ts). The owner's alone.
 */
function TaskLoginEdit({ p, now }: { p: Person; now: number }) {
  const login = p.taskLogin;
  const [editing, setEditing] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const edit = () => {
    setEmail(login?.email ?? "");
    setPassword("");
    setEditing(true);
  };
  const save = async () => {
    if (!email.trim()) return toast("Write the email they sign in with");
    if (password && password.length < MIN_PASSWORD) return toast(`The password needs at least ${MIN_PASSWORD} characters, or none for Google only`);
    if (await setTaskLogin(p.id, p.name, email, password)) {
      setEditing(false);
      setPassword("");
    }
  };
  if (editing) {
    return (
      <div className="person-login-set">
        <input className="f" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Their email" aria-label={`The email ${p.name} signs in with`} autoComplete="off" />
        <div className="login-pass-set">
          <input className="f" type="text" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password, or empty for Google only" aria-label={`${p.name}'s password`} autoComplete="off" spellCheck={false} />
          <button className="linkbtn" onClick={() => setPassword(madePassword())}>
            Make one
          </button>
        </div>
        <p className="muted person-login-hint">
          If the email is a Google account they can use Sign in with Google. Give anyone else a password, and send it to them yourself.
          {login && " Saving signs them out everywhere."}
        </p>
        <div className="login-acts">
          <button className="btn primary" onClick={() => void save()}>
            Save
          </button>
          <button className="linkbtn" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </div>
      </div>
    );
  }
  if (!login) {
    return (
      <button className="linkbtn person-login-add" onClick={edit}>
        Let them sign in to see their tasks
      </button>
    );
  }
  return (
    <div className="person-login">
      <span className="chip good">Sees their tasks</span>
      <span className="person-login-email">{login.email}</span>
      <span className="muted">
        {login.password ? "Password or Google" : "Google only"} · {login.lastIn ? `signed in ${ago(login.lastIn, now)} ago` : "not signed in yet"}
      </span>
      <span className="login-acts">
        <button className="linkbtn" onClick={edit}>
          Change
        </button>
        <button
          className="linkbtn danger"
          onClick={() => {
            const again = login.email.endsWith(`@${TEAM_GOOGLE_DOMAIN}`) ? ` They can sign in again with their ${TEAM_GOOGLE_DOMAIN} Google account while they are on the team's Slack.` : "";
            if (window.confirm(`${p.name} will be signed out and can no longer sign in with this login.${again} Their tasks stay on the board.`)) removeTaskLogin(p.id, p.name);
          }}
        >
          Remove
        </button>
      </span>
    </div>
  );
}

/** `telegram` is the signed-in person's Telegram chats: an assignment goes from their own account, to someone in them. */
function PersonRow({ p, telegram, owner, now }: { p: Person; telegram: { id: string; name: string }[]; owner: boolean; now: number }) {
  const [handle, setHandle] = useState("");
  return (
    <tr>
      <td>
        <div style={{ fontWeight: 600 }}>{p.name}</div>
        <div className="muted" style={{ fontSize: 13 }}>
          {p.role}
          {!p.slackUserId && " · no Slack account linked"}
        </div>
        {(telegram.length > 0 || p.telegramId) && (
          <div className="person-tg">
            <Combo
              value={p.telegramId ?? ""}
              label={`${p.name}'s Telegram`}
              placeholder="Telegram: type or pick…"
              none="No Telegram"
              choices={[...telegram.map((t) => ({ value: t.id, label: t.name })), ...(p.telegramId && !telegram.some((t) => t.id === p.telegramId) ? [{ value: p.telegramId, label: "Linked by someone else" }] : [])]}
              onChange={(id) => setPersonTelegram(p.id, id)}
            />
          </div>
        )}
        {owner && <TaskLoginEdit p={p} now={now} />}
        {owner && (
          <label className="inline-check person-sends" title="They see a Send a task form on their task page. What they send lands on your board, marked as sent by them.">
            <input type="checkbox" checked={Boolean(p.sendsTasks)} onChange={(e) => setMemberSends(p.id, p.name, e.target.checked)} /> Can send you tasks from their task page
          </label>
        )}
      </td>
      {DEPARTMENTS && (
        <td>
          <div className="tagset">
            {DEPTS.map((d) => (
              <button key={d} className="deptchip" aria-pressed={p.depts.includes(d)} onClick={() => togglePersonDept(p.id, d)}>
                {d}
              </button>
            ))}
          </div>
        </td>
      )}
      <td>
        <div className="tagset">
          {p.handles.map((h, k) => (
            <span className="tag" key={h}>
              {h}
              <button aria-label={`Remove ${h}`} onClick={() => removeHandle(p.id, k)}>
                ×
              </button>
            </span>
          ))}
          <form
            className="tagadd"
            onSubmit={(e) => {
              e.preventDefault();
              if (!handle.trim()) return;
              addHandle(p.id, handle.trim());
              setHandle("");
            }}
          >
            <input className="f" value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="Add responsibility" aria-label={`Add responsibility for ${p.name}`} maxLength={40} />
            <button className="btn" type="submit">
              Add
            </button>
          </form>
        </div>
      </td>
      <td style={{ textAlign: "right" }}>
        <button className="iconbtn del" aria-label={`Remove ${p.name}`} onClick={() => removePerson(p.id)}>
          Remove
        </button>
      </td>
    </tr>
  );
}

/** The shortest password a team login may have (as the server checks it). */
const MIN_PASSWORD = 10;

/** A password that is hard to guess and easy to read out: 16 letters and digits, no look-alikes. */
function madePassword(): string {
  const letters = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
  return Array.from(crypto.getRandomValues(new Uint32Array(16)), (n) => letters[n % letters.length]).join("");
}

function LoginRow({ login }: { login: TeamLogin }) {
  const [changing, setChanging] = useState(false);
  const [password, setPassword] = useState("");
  const save = async () => {
    if (password.length < MIN_PASSWORD) return toast(`The password needs at least ${MIN_PASSWORD} characters`);
    if (await setTeamPassword(login.id, login.name, password)) {
      setChanging(false);
      setPassword("");
    }
  };
  return (
    <tr>
      <td>
        <strong>{login.name}</strong>
      </td>
      <td>{login.email}</td>
      <td>{login.active ? <span className="chip good">Can sign in</span> : <span className="chip">Turned off</span>}</td>
      <td>
        {changing ? (
          <div className="login-pass-set">
            <input className="f" type="text" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="New password" aria-label={`New password for ${login.name}`} autoComplete="off" spellCheck={false} />
            <button className="linkbtn" onClick={() => setPassword(madePassword())}>
              Make one
            </button>
            <button className="btn primary" onClick={() => void save()}>
              Save
            </button>
            <button className="linkbtn" onClick={() => setChanging(false)}>
              Cancel
            </button>
          </div>
        ) : (
          <div className="login-acts">
            <button className="linkbtn" onClick={() => setChanging(true)}>
              {login.active ? "New password" : "Turn on with a new password"}
            </button>
            {login.active && (
              <button className="linkbtn danger" onClick={() => turnOffTeamLogin(login.id, login.name)}>
                Turn off
              </button>
            )}
            <button
              className="linkbtn danger"
              onClick={() => {
                if (window.confirm(`Remove ${login.name}'s login and everything of theirs: their connections, messages and tasks? Nothing of yours is touched.`)) removeTeamLogin(login.id, login.name);
              }}
            >
              Remove
            </button>
          </div>
        )}
      </td>
    </tr>
  );
}

/**
 * Logins for the team, the owner's alone: each person gets a Command Center of their own and
 * sees only what they connect themselves. Nothing of the owner's is shared or changed.
 */
function TeamLogins({ app }: { app: App }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const add = async () => {
    if (!name.trim() || !email.trim()) return toast("Write their name and email");
    if (password.length < MIN_PASSWORD) return toast(`The password needs at least ${MIN_PASSWORD} characters`);
    if (await addTeamLogin(name, email, password)) {
      setName("");
      setEmail("");
      setPassword("");
    }
  };
  return (
    <div className="panel set-sec" id="logins">
      <div className="panel-head">
        <h3>Team logins</h3>
      </div>
      <p className="set-intro">
        Give someone on the team a Command Center of their own. They sign in at this same address with the email and password below, connect their own Slack, Google, Telegram and Fathom on
        their Connections page, and see only their own messages and tasks. Nothing of yours is shown to them, and your connections stay exactly as they are. Send them the email and password
        yourself: the dashboard does not.
      </p>
      {app.state.logins.length > 0 && (
        <div className="table-scroll">
          <table className="set">
            <thead>
              <tr>
                <th>Person</th>
                <th>Signs in with</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {app.state.logins.map((l) => (
                <LoginRow key={l.id} login={l} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="login-add">
        <input className="f" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, such as Alex" aria-label="Their name" />
        <input className="f" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Their email" aria-label="Their email" autoComplete="off" />
        <div className="login-pass-set">
          <input className="f" type="text" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={`Password, at least ${MIN_PASSWORD} characters`} aria-label="Their password" autoComplete="off" spellCheck={false} />
          <button className="linkbtn" onClick={() => setPassword(madePassword())}>
            Make one
          </button>
        </div>
        <button className="btn primary" onClick={() => void add()}>
          Add login
        </button>
      </div>
    </div>
  );
}

function Team({ app }: { app: App }) {
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [dept, setDept] = useState<string>("Operations");
  const [handles, setHandles] = useState("");
  const [slackUserId, setSlackUserId] = useState("");
  return (
    <div className="panel set-sec" id="team">
      <div className="panel-head">
        <h3>Team and responsibilities</h3>
      </div>
      <p className="set-intro">
        The people you assign work to. {DEPARTMENTS ? "When you assign a task, people in its department are offered first, and anyone" : "When you assign a task, anyone"} whose responsibilities match the task is marked as the best fit. You can also assign to anyone on Slack; they are added here the first time. Pick each person&apos;s Slack account, and their Telegram if they use it, so an assigned task can reach them. The list is the team&apos;s: everyone with a login assigns from it.
        {app.state.me.isOwner &&
          ` Anyone on the team's Slack with a ${TEAM_GOOGLE_DOMAIN} Google account can sign in with Google to see only the tasks given to them, and is added here the first time. Anyone else, let in below with an email and a password.`}
      </p>
      <div className="table-scroll">
        <table className="set">
          <thead>
            <tr>
              <th>Person</th>
              {DEPARTMENTS && <th>Departments</th>}
              <th>Can be responsible for</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {app.state.team.map((p) => (
              <PersonRow key={p.id} p={p} telegram={app.state.telegramPeople} owner={app.state.me.isOwner} now={app.now.getTime()} />
            ))}
          </tbody>
        </table>
      </div>
      <form
        className="set-add"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          addPerson({ name: name.trim(), role: role.trim() || "Team member", depts: DEPARTMENTS ? [dept] : [], handles: handles.split(",").map((x) => x.trim()).filter(Boolean), slackUserId: slackUserId || null });
          setName("");
          setRole("");
          setHandles("");
          setSlackUserId("");
        }}
      >
        <Combo
          value={slackUserId}
          label="Their Slack account"
          placeholder="Slack account: type or pick…"
          none="No Slack account"
          choices={app.state.slackPeople.map((p) => ({ value: p.id, label: p.name }))}
          onChange={(id) => {
            setSlackUserId(id);
            // Picking the Slack account fills in the name.
            const person = app.state.slackPeople.find((p) => p.id === id);
            if (person) setName(person.name);
          }}
        />
        <input className="f" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" required aria-label="Name" maxLength={60} />
        <input className="f" value={role} onChange={(e) => setRole(e.target.value)} placeholder="Role" aria-label="Role" maxLength={60} />
        {DEPARTMENTS && (
          <select className="f" value={dept} aria-label="Department" onChange={(e) => setDept(e.target.value)}>
            {DEPTS.map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        )}
        <input className="f" value={handles} onChange={(e) => setHandles(e.target.value)} placeholder="Responsibilities, comma separated" aria-label="Responsibilities" maxLength={200} />
        <button className="btn primary" type="submit">
          Add person
        </button>
      </form>
    </div>
  );
}

const SOURCE_LABEL: Record<Source | "any", string> = { any: "Any app", ...SOURCE_NAME };
const WHEN_LABEL: Record<Rule["when"], string> = {
  tagged: "You are tagged",
  direct: "Direct message",
  ctx: "Channel or chat",
  from: "Person",
  any: "Anything",
};
const OP_LABEL: Record<Rule["op"], string> = { is: "is", starts: "starts with", contains: "contains" };

function Condition({ r }: { r: Rule }) {
  if (r.when === "tagged") return <>you are tagged</>;
  if (r.when === "direct") return <>a direct message</>;
  if (r.when === "any") return <>any message</>;
  return (
    <>
      {WHEN_LABEL[r.when].toLowerCase()} {OP_LABEL[r.op]} <code>{r.value}</code>
    </>
  );
}

function RuleList<T extends string>({ app, kind, id, title, intro, outcomes, outcomeOf, makeOutcome, footer }: {
  app: App;
  kind: RuleKind;
  id: string;
  title: string;
  intro: string;
  /** What a rule can set, as [value, label]. */
  outcomes: [T, string][];
  outcomeOf(r: Rule): string;
  makeOutcome(value: T): Partial<Rule>;
  footer?: React.ReactNode;
}) {
  const rules = app.state[kind];
  const hits = ruleHits(rules, app.state.inbox);
  const sources = liveSources(app.state.telegramAvailable, app.state.googleAvailable);
  const [source, setSource] = useState<Source | "any">("slack");
  const [when, setWhen] = useState<Rule["when"]>("ctx");
  const [op, setOp] = useState<Rule["op"]>("starts");
  const [value, setValue] = useState("");
  const [outcome, setOutcome] = useState<T>(outcomes[0][0]);
  const needsText = when === "ctx" || when === "from";

  return (
    <div className="panel set-sec" id={id}>
      <div className="panel-head">
        <h3>{title}</h3>
        {footer}
      </div>
      <p className="set-intro">{intro}</p>
      <ol className="rules">
        {rules.map((r, k) => (
          <li key={r.id}>
            <div className="when">
              {/* With one app connected there is nothing to tell apart, so the app is not named. */}
              {sources.length > 1 && <>{SOURCE_LABEL[r.source]}: </>}
              <Condition r={r} />
              <span className="arrow">→</span>
              <strong>{outcomeOf(r)}</strong>
            </div>
            <span className="hits">
              {hits[r.id]} {hits[r.id] === 1 ? "chat" : "chats"}
            </span>
            <span style={{ display: "flex", gap: 4 }}>
              <button className="iconbtn" disabled={k === 0} aria-label="Move up" onClick={() => moveRule(kind, r.id, -1)}>
                ↑
              </button>
              <button className="iconbtn" disabled={k === rules.length - 1} aria-label="Move down" onClick={() => moveRule(kind, r.id, 1)}>
                ↓
              </button>
            </span>
            <button className="iconbtn del" aria-label="Delete rule" onClick={() => deleteRule(kind, r.id)}>
              Delete
            </button>
          </li>
        ))}
      </ol>
      <form
        className="rule-add"
        onSubmit={(e) => {
          e.preventDefault();
          if (needsText && !value.trim()) return toast("Add what the rule should match");
          addRule(kind, { source, when, op, value: needsText ? value.trim() : "", ...makeOutcome(outcome) });
          setValue("");
        }}
      >
        {sources.length > 1 && (
          <select className="f" value={source} aria-label="App" onChange={(e) => setSource(e.target.value as Source | "any")}>
            {(["any", ...sources] as const).map((s) => (
              <option key={s} value={s}>
                {SOURCE_LABEL[s]}
              </option>
            ))}
          </select>
        )}
        <select className="f" value={when} aria-label="Match on" onChange={(e) => setWhen(e.target.value as Rule["when"])}>
          {(Object.keys(WHEN_LABEL) as Rule["when"][]).map((w) => (
            <option key={w} value={w}>
              {WHEN_LABEL[w]}
            </option>
          ))}
        </select>
        <select className="f" value={op} aria-label="How to match" disabled={!needsText} onChange={(e) => setOp(e.target.value as Rule["op"])}>
          {(Object.keys(OP_LABEL) as Rule["op"][]).map((o) => (
            <option key={o} value={o}>
              {OP_LABEL[o]}
            </option>
          ))}
        </select>
        <input className="f" value={value} disabled={!needsText} onChange={(e) => setValue(e.target.value)} placeholder="e.g. #client- or a name" aria-label="Value" maxLength={80} />
        <select className="f" value={outcome} aria-label="Set to" onChange={(e) => setOutcome(e.target.value as T)}>
          {outcomes.map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
        <button className="btn primary" type="submit">
          Add rule
        </button>
      </form>
    </div>
  );
}

export default function SettingsPage() {
  const app = useApp();
  if (!app) return null;
  const manual = app.state.inbox.filter((c) => c.manualPri || c.manualMode).length;

  return (
    <section className="view">
      <div className="view-head">
        <div>
          <h2>Settings</h2>
          <div className="muted" style={{ fontSize: 14 }}>
            How often it checks, who is on the team, and the rules the dashboard follows.
          </div>
        </div>
      </div>
      <nav className="set-nav" aria-label="Settings sections">
        <a href="#timers">Sync</a>
        <a href="#important">Important</a>
        <a href="#lines">Agency, Consulting or Sales</a>
        <a href="#channels">Channels</a>
        {app.state.telegramAvailable && app.state.connections.telegram.connected && <a href="#telegram">Telegram chats</a>}
        <a href="#team">Team</a>
        <a href="#digest">Task digest</a>
        {app.state.me.isOwner && <a href="#logins">Team logins</a>}
        <a href="#urgent">What is urgent</a>
        <a href="#labels">{PERSONAL_SIDE ? "Personal or Professional" : "Agency or Consulting"}</a>
      </nav>

      <Timers app={app} />
      <Important app={app} />
      <ChatLines app={app} />
      <Channels app={app} />
      <TelegramChats app={app} />
      <Team app={app} />
      <DigestSettings app={app} />
      {app.state.me.isOwner && <TeamLogins app={app} />}

      <RuleList<Priority>
        app={app}
        kind="priorityRules"
        id="urgent"
        title="What is urgent"
        intro="Rules that decide how urgent a message is. They run top to bottom and the first match wins. A message that matches no rule is Low. A priority you set by hand in the inbox keeps your choice."
        outcomes={[["high", PRIORITY_NAME.high], ["mid", PRIORITY_NAME.mid], ["low", PRIORITY_NAME.low]]}
        outcomeOf={(r) => PRIORITY_NAME[r.pri ?? "low"]}
        makeOutcome={(pri) => ({ pri })}
        footer={
          manual > 0 ? (
            <button className="linkbtn" onClick={clearManualPriorities}>
              Reset {manual} hand-sorted {manual === 1 ? "chat" : "chats"} to the rules
            </button>
          ) : null
        }
      />

      {!PERSONAL_SIDE && (
        <RuleList<Line>
          app={app}
          kind="labelRules"
          id="labels"
          title="Agency or Consulting"
          intro="Rules that label a chat in the inbox as Agency or Consulting. They run top to bottom and the first match wins. A chat that matches no rule is Agency. Tasks are labelled under Agency, Consulting or Sales above."
          outcomes={[["consulting", "Consulting"], ["agency", "Agency"]]}
          outcomeOf={(r) => LINE_NAME[r.line ?? "agency"]}
          makeOutcome={(line) => ({ line })}
        />
      )}
      {PERSONAL_SIDE && (
        <RuleList<"personal" | "agency" | "consulting">
          app={app}
          kind="labelRules"
          id="labels"
          title="Personal or Professional"
          intro="Rules that decide which side of the dashboard a chat belongs to, and whether a professional chat is Agency or Consulting. They run top to bottom and the first match wins. A chat that matches no rule is Professional, Agency. A chat you move by hand in the inbox keeps your choice."
          outcomes={[["personal", "Personal"], ["consulting", "Professional · Consulting"], ["agency", "Professional · Agency"]]}
          outcomeOf={(r) => (r.mode === "personal" ? "Personal" : `Professional · ${LINE_NAME[r.line ?? "agency"]}`)}
          makeOutcome={(to) => (to === "personal" ? { mode: "personal" } : { mode: "professional", line: to })}
        />
      )}
    </section>
  );
}
