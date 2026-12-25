import { useState, type ReactNode } from "react";
import { Copy, Check, UserRound } from "lucide-react";
import { safeCopyText } from "../lib/markdown";

export function XPreview({ draft, username, published, children }: {
  draft: { text: string; due?: number };
  username?: string;
  published: boolean;
  children: ReactNode;
}) {
  const [copied, setCopied] = useState<boolean | null>(null);
  const label = published ? "Published on X" : "X draft";
  return (
    <section className="x-proposal" aria-label={label}>
      <div className="x-preview-main">
        <span className="x-preview-avatar" aria-hidden="true">
          {username ? username[0].toUpperCase() : <UserRound size={15} />}
        </span>
        <div className="min-w-0">
          <div className="x-line">
            <strong>{username ? "@" + username : "Your X account"}</strong>
            <span className="muted x-post-meta">· {label}</span>
            <button type="button" className="ml-auto" title="Copy post text" aria-label="Copy post text"
              onClick={async () => setCopied(await safeCopyText(draft.text))}>
              {copied ? <Check size={15} /> : <Copy size={15} />}
              <span role="status">{copied === null ? "" : copied ? "Copied" : "Copy failed"}</span>
            </button>
          </div>
          <div className="x-post-text" dir="auto">
            {draft.text.split(/(https?:\/\/[^\s]+|(?:^|(?<=\s))[@#][\p{L}\p{N}_]+)/gu)
              .map((token, i) => i % 2 ? <span key={i} className="accent">{token}</span> : token)}
          </div>
        </div>
      </div>
      <div className="x-preview-footer">
        {!published && draft.due !== undefined && (
          <div className="muted x-post-meta">
            Suggested · {new Date(draft.due).toLocaleString([], {
              month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
            })}
          </div>
        )}
        {children}
      </div>
    </section>
  );
}
