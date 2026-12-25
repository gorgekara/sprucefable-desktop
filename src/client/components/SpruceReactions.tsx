import { useEffect, useRef, useState } from "react";
import { ModalHeader } from "./ModalHeader";
import { SmilePlus } from "lucide-react";
import type { Post } from "@shared/spruce";
import { EMOJI_CATALOG, searchEmojiShortcodes } from "../lib/emojiShortcodes";

type Props = {
  post: Post;
  disabled: boolean;
  reactTo: (postId: number, emoji: string, active: boolean) => void;
};
const names = new Map(
  EMOJI_CATALOG.map((e) => [e.emoji, e.shortcode.replaceAll("_", " ")]),
);
names.set("👍", "Like");
names.set("👎", "Dislike");

function option(
  { post, disabled, reactTo }: Props,
  emoji: string,
  chip = false,
) {
  const active = !!post.reactions?.includes(emoji);
  const label = names.get(emoji) ?? emoji;
  const description = active ? "Remove reaction · " + label : label;
  return (
    <button
      key={emoji}
      type="button"
      title={description}
      aria-label={description}
      aria-pressed={active}
      disabled={disabled}
      onClick={() => reactTo(post.id, emoji, !active)}
    >
      {emoji}
      {chip && <span>1</span>}
    </button>
  );
}

export function ReactionControls(props: Props & { open: () => void }) {
  return (
    <span className="spruce-react" role="group" aria-label="Message reactions">
      {props.post.reactions?.map((e) => option(props, e, true))}
      {["👍", "👎", "😂"]
        .filter((e) => !props.post.reactions?.includes(e))
        .map((e) => option(props, e))}
      <button
        type="button"
        title="Add reaction"
        aria-label="Add reaction"
        aria-haspopup="dialog"
        disabled={props.disabled}
        onClick={props.open}
      >
        <SmilePlus size={14} />
      </button>
    </span>
  );
}
export function EmojiPicker({
  post,
  close,
  choose,
}: {
  post?: Post;
  close: () => void;
  choose: (emoji: string) => void;
}) {
  const title = post ? "Add reaction" : "Insert emoji";
  const ref = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const term = query.trim().replace(/^:|:$/g, "");
  const choices = term ? searchEmojiShortcodes(term, 100) : EMOJI_CATALOG;
  const emojis = [
    ...new Set([
      ...EMOJI_CATALOG.filter((e) => term && e.emoji.includes(term)).map(
        (e) => e.emoji,
      ),
      ...choices.map((e) => e.emoji),
    ]),
  ];
  return (
    <dialog
      className="studio-modal"
      ref={ref}
      onCancel={close}
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          const box = e.currentTarget.getBoundingClientRect();
          if (
            e.clientX < box.left ||
            e.clientX > box.right ||
            e.clientY < box.top ||
            e.clientY > box.bottom
          )
            close();
        }
      }}
    >
      <ModalHeader title={title} onClose={close} closeLabel="Close emoji picker" />
      <input
        autoFocus
        type="search"
        aria-label="Search emoji"
        placeholder="Search emoji"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing && emojis.length)
            choose(emojis[0]);
        }}
      />
      <div className="spruce-emoji-grid">
        {emojis.map((emoji) => (
          <button
            key={emoji}
            type="button"
            title={names.get(emoji)}
            aria-label={names.get(emoji)}
            aria-pressed={post?.reactions?.includes(emoji)}
            onClick={() => choose(emoji)}
          >
            {emoji}
          </button>
        ))}
      </div>
      {!emojis.length && <p className="muted">No matching emoji</p>}
    </dialog>
  );
}
