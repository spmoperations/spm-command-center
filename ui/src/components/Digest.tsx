"use client";

// Settings for the daily task digest (see server/digest.ts): the channel, whose Slack account posts
// it, on or off, and for a first test the few people it covers. With how it reads now, and a button
// to post it at once.

import { postDigestNow, setDigest, type App } from "@/store/store";

/** The digest as people will read it in Slack: tags as names, links as their titles, and emoji. */
function readable(app: App, text: string): string {
  const names = new Map([...app.state.teamSlack, ...app.state.slackPeople].map((u) => [u.id, u.name]));
  return text
    .replace(/<@([A-Z0-9]+)>/g, (_, id: string) => `@${names.get(id) ?? "someone"}`)
    .replace(/<([^|>]+)\|([^>]+)>/g, "$2")
    // Bold, as Slack shows it: without the stars.
    .replace(/(^|\s)\*([^*\n]+)\*/g, "$1$2")
    .replace(/:warning:/g, "⚠️")
    .replace(/:sunny:/g, "☀️")
    .replace(/:white_check_mark:/g, "✅")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

export function DigestSettings({ app }: { app: App }) {
  const d = app.state.digest;
  const people = app.state.people;
  const flip = (id: string, on: boolean) => void setDigest({ onlyPeople: on ? [...d.onlyPeople, id] : d.onlyPeople.filter((p) => p !== id) });
  return (
    <div className="panel set-sec" id="digest">
      <div className="panel-head">
        <h3>Daily task digest</h3>
        <span className="muted" style={{ fontSize: 13 }}>
          {d.enabled ? `On: weekdays at 9:00 Amsterdam time${d.channel ? ` in #${d.channel.name}` : ""}` : "Off"}
        </span>
      </div>
      <p className="set-intro">
        One short message in the team&apos;s channel at 9:00 Amsterdam time on weekdays: the day, and how many tasks each person has open and overdue. In its thread, one message lists everyone&apos;s tasks: each person is tagged above their own, overdue first. It skips people with nothing open.
        {d.lastDay ? ` Last posted for ${d.lastDay}.` : ""}
      </p>
      <div className="digest-body">
        <div className="digest-row">
          <label className="tk-field">
            <span>Channel</span>
            <select className="f" value={d.channel?.id ?? ""} onChange={(e) => void setDigest({ channelId: e.target.value || null }, "Channel saved")}>
              <option value="">Pick a channel</option>
              {d.channels.map((c) => (
                <option key={c.id} value={c.id}>
                  #{c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="tk-field">
            <span>Posted from the Slack account of</span>
            <select className="f" value={d.postAs ?? ""} onChange={(e) => void setDigest({ postAs: e.target.value || null }, "Saved")}>
              <option value="">Pick a login</option>
              {d.posters.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="inline-check">
            <input type="checkbox" checked={d.enabled} onChange={(e) => void setDigest({ enabled: e.target.checked }, e.target.checked ? "Digest on: weekdays at 9:00 Amsterdam time" : "Digest off")} /> Post it every weekday at 9:00
          </label>
        </div>
        <div className="tk-field">
          <span>Only for these people, to try it first. None ticked is everyone.</span>
          <div className="digest-people">
            {people.map((p) => (
              <label key={p.id} className="inline-check">
                <input type="checkbox" checked={d.onlyPeople.includes(p.id)} onChange={(e) => flip(p.id, e.target.checked)} /> {p.name}
              </label>
            ))}
          </div>
        </div>
        <div className="tk-field">
          <span>How it reads now</span>
          <pre className="digest-preview">{readable(app, d.preview)}</pre>
          {d.previewThread.length > 0 && (
            <div className="digest-thread">
              <span className="muted">In its thread, one message</span>
              <div className="digest-preview">
                {d.previewThread.map((text, k) => (
                  <pre key={k} className="digest-part">
                    {readable(app, text)}
                  </pre>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="digest-row">
          <button
            className="btn"
            disabled={!d.channel || !d.postAs}
            onClick={() => {
              if (window.confirm(`Post the digest in #${d.channel?.name} now? Today's 9:00 digest is then not posted again.`)) void postDigestNow();
            }}
          >
            Post now
          </button>
          <span className="muted" style={{ fontSize: 13 }}>
            To try it. Tags in the message notify the people in it.
          </span>
        </div>
      </div>
    </div>
  );
}
