import { useEffect, useState } from "react";
import { ChevronDown, RefreshCw } from "lucide-react";
import { orbitToday, type OrbitQueue } from "@shared/orbitX";
import { orbit } from "./OrbitX";
import { XPostText } from "./XPostText";

export function OrbitTimeline({ initialHandle, open }: {
  initialHandle?: string;
  open: (handle?: string) => void;
}) {
  const [handle, choose] = useState(initialHandle);
  const [checked, markChecked] = useState(new Date());
  const [queue, setQueue] = useState<OrbitQueue>();
  const [error, fail] = useState("");
  const [expanded, expand] = useState(true);
  const [revision, refresh] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [loading, busy] = useState(true);

  useEffect(() => {
    let active = true;
    async function load() {
      busy(true);
      fail("");
      try {
        const result = await orbit<OrbitQueue>("list", { handle });
        if (!active) return;
        const now = new Date();
        markChecked(now);
        setNow(now.getTime());
        setQueue({ ...result, posts: orbitToday(result.posts, now) });
        setTruncated(result.total > result.posts.length);
      } catch (e) {
        if (active) fail((e as Error).message);
      } finally {
        if (active) busy(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [handle, revision]);

  const posts = queue?.posts ?? [];
  const day = checked.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const [now, setNow] = useState(Date.now);
  const next = posts.find(post => post.due > now);
  useEffect(() => {
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    const deadline = next?.due ?? midnight.getTime();
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [next?.due, now]);
  const today = checked.toDateString() === new Date(now).toDateString();
  const title = queue?.handle && queue.paid && !error && posts.length
    ? posts.length + (posts.length === 1 ? " post" : " posts") + (today ? " today" : " on " + day)
    : today ? "Today’s schedule" : day;
  const notice = !queue ? "Loading schedule…" :
    !queue.connected ? "Connect Orbit X to see scheduled posts." :
    !queue.paid ? "A paid Orbit X plan is required." :
    !queue.accounts.length ? "Add an account in Orbit X." :
    !queue.handle ? "Choose an account to see its schedule." :
    !posts.length ? "No posts scheduled for today." : "";
  return (
    <section className="orbit-today" aria-label={"Orbit X schedule for " + day}>
      <div className="orbit-heading">
        <button className="orbit-toggle" aria-expanded={expanded} onClick={() => expand(!expanded)}>
          <span className="orbit-date" aria-hidden="true">
            <span>{checked.toLocaleDateString(undefined, {month: "short"})}</span>
            {checked.getDate()}
          </span>
          <strong>{title}</strong>
          <ChevronDown size={14} aria-hidden="true" />
        </button>
        <div className="orbit-source">
          Orbit X
          {queue && queue.accounts.length > 1 ? (
            <select aria-label="Orbit X account" value={queue.handle}
              onChange={e => { choose(e.target.value); busy(true); setQueue(undefined); expand(true); }}>
              <option disabled value="">Choose account</option>
              {queue.accounts.map(a => <option key={a.handle} value={a.handle}>@{a.handle}</option>)}
            </select>
          ) : queue?.handle && <span>@{queue.handle}</span>}
        </div>
        <div className="orbit-tools">
          <button disabled={loading} title="Refresh schedule" aria-label="Refresh Orbit X schedule"
            onClick={() => { expand(true); refresh(n => n + 1); }}>
            <RefreshCw size={15} />
          </button>
          <button className="orbit-full" onClick={() => open(queue?.handle || handle)}>
            {queue?.connected === false ? "Connect" : "Full queue"}
          </button>
        </div>
      </div>
      {expanded && (error ? <p role="alert">Couldn’t load Orbit X. {error} Try refreshing.</p> :
        <>
          {loading && queue && <p role="status">Refreshing…</p>}
          {notice && <p role="status">{notice}</p>}
          {!!posts.length && (
            <ol aria-label="Scheduled posts in local time">
              {posts.map(post => (
                <li key={post.id} className={post === next ? "orbit-next" : undefined}>
                  <div className="orbit-hour">
                    <time dateTime={new Date(post.due).toISOString()}>
                      {new Date(post.due).toLocaleTimeString(undefined, {timeStyle: "short"})}
                    </time>
                    {post === next && <span>Up next</span>}
                  </div>
                  <XPostText text={post.text} />
                </li>
              ))}
            </ol>
          )}
          {truncated && queue && <p>Based on the first 200 scheduled posts.</p>}
        </>
      )}
    </section>
  );
}
