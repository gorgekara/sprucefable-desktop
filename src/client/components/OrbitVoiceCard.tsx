import { useEffect, useState } from "react";
import { Feather, RefreshCw } from "lucide-react";
import type { OrbitVoice } from "@shared/orbitX";
import { orbit } from "./OrbitX";

export function OrbitVoiceCard({ initialHandle, select, connect }: {
  initialHandle?: string;
  select: (handle: string) => void;
  connect: () => void;
}) {
  const [handle, setHandle] = useState(initialHandle);
  const [revision, refresh] = useState(0);
  const [data, setData] = useState<OrbitVoice>();
  const [error, fail] = useState("");
  useEffect(() => {
    let active = true;
    setData(undefined);
    fail("");
    orbit<OrbitVoice>("voice", { handle }).then(
      result => { if (active) setData(result); },
      () => { if (active) fail("Couldn’t load your voice. Check Orbit X and refresh."); },
    );
    return () => { active = false; };
  }, [handle, revision]);

  return (
    <section className="orbit-today orbit-voice" aria-label="Your Orbit X writing voice">
      <div className="orbit-heading">
        <strong className="flex items-center gap-2 text-sm">
          <Feather size={16} aria-hidden="true" /> Your writing voice
        </strong>
        <span className="muted">Orbit X{data && "handle" in data && " · @" + data.handle}</span>
        <div className="orbit-tools">
          <button type="button" title="Refresh voice" aria-label="Refresh Orbit X voice"
            disabled={!data && !error} onClick={() => refresh(n => n + 1)}>
            <RefreshCw size={15} />
          </button>
          {data?.status === "disconnected" &&
            <button type="button" className="orbit-full" onClick={connect}>Connect</button>}
        </div>
      </div>
      {error ? <p role="alert">{error}</p> :
        !data ? <p role="status">Loading your voice…</p> :
        data.status === "ready" ? (
          <dl aria-live="polite">
            {data.fields.map(({ label, text }, index) => (
              <div key={index}>
                <dt className="muted">{label}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
        ) : data.status === "choose" && data.handles.length ? (
          <p>Choose the account to use for your voice and drafts.
            <select className="ml-2" aria-label="Orbit X voice account" defaultValue=""
              onChange={e => { setHandle(e.target.value); select(e.target.value); }}>
              <option value="" disabled>Choose account</option>
              {data.handles.map(h => <option key={h} value={h}>@{h}</option>)}
            </select>
          </p>
        ) : (
          <p role="status">
            {data.status === "disconnected" ? "Connect Orbit X to see your writing voice." :
              data.status === "unmatched" ? "Check that this account is linked in Orbit X, then refresh." :
              data.status === "empty" ? "Set up your writing voice in Orbit X, then refresh." :
              "Add an account in Orbit X, then refresh."}
          </p>
        )}
    </section>
  );
}
