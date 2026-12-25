import { ModalClose } from "./ModalHeader";
import React from "react";
import { createPortal } from "react-dom";
import { MessagesSquare, Users } from "lucide-react";
import type {
  ExpertSummary,
  ForumDiscussionDepth,
  ForumPost,
  ForumTopic,
  Project,
  Thread,
} from "@shared/types";
import { ForumCanvas } from "./ForumCanvas";

interface ForumModalProps {
  open: boolean;
  project: Project | null;
  thread: Thread | null;
  experts: ExpertSummary[];
  topics: ForumTopic[];
  activeTopicId: string | null;
  posts: ForumPost[];
  livePhase: string | null;
  onClose: () => void;
  onSelectTopic: (topicId: string) => void;
  onCreateTopic: (payload: {
    title?: string;
    prompt: string;
    depth: ForumDiscussionDepth;
    participantSlugs?: string[];
  }) => Promise<void>;
  onPostReply: (topicId: string, content: string) => Promise<void>;
  onContinueTopic: (topicId: string) => Promise<void>;
  onStopTopic: (topicId: string) => Promise<void>;
  onTogglePinTopic: (topicId: string, pinned: boolean) => Promise<void>;
  onRenameTopic: (topicId: string, title: string) => Promise<void>;
  onRequestDeleteTopic: (topic: ForumTopic) => void;
  onOpenSourceThread: (threadId: string) => void;
  onOpenExpertsDrawer: () => void;
  onSendForumToChat: (promptText: string) => void;
}

export const ForumModal: React.FC<ForumModalProps> = ({
  open,
  project,
  thread,
  experts,
  topics,
  activeTopicId,
  posts,
  livePhase,
  onClose,
  onSelectTopic,
  onCreateTopic,
  onPostReply,
  onContinueTopic,
  onStopTopic,
  onTogglePinTopic,
  onRenameTopic,
  onRequestDeleteTopic,
  onOpenSourceThread,
  onOpenExpertsDrawer,
  onSendForumToChat,
}) => {
  const backdropMouseDownRef = React.useRef(false);
  if (!open || !project) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Team Forum"
      className="fixed inset-0 z-[60] modal-overlay flex items-center justify-center p-4"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget) onClose();
        backdropMouseDownRef.current = false;
      }}
    >
      <div className="studio-modal w-full max-w-[980px] h-[84vh] max-h-[820px] flex flex-col overflow-hidden">
        <div className="modal-header">
          <div className="flex items-center gap-2 min-w-0">
            <MessagesSquare className="w-4 h-4 text-[var(--accent-ink)] shrink-0" />
            <span className="modal-title">Team Forum</span>
            <span className="text-[11.5px] text-[var(--ink-muted)] truncate">
              / {project.name}
            </span>
            <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full bg-[var(--bg-canvas)] border border-[var(--border)] text-[10.5px] font-mono text-[var(--ink-muted)]">
              @forum in chat
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenExpertsDrawer();
              }}
              className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[11.5px] font-medium bg-[var(--bg-canvas)] hover:bg-[var(--bg-subtle-hover)] border border-[var(--border)] text-[var(--ink-secondary)] hover:text-[var(--ink)] cursor-pointer transition-colors"
            >
              <Users className="w-3.5 h-3.5" />
              <span>Manage team ({experts.length})</span>
            </button>
            <ModalClose onClose={onClose} closeLabel="Close Team Forum" />
          </div>
        </div>

        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <ForumCanvas
            embedded={false}
            inModal={true}
            project={project}
            thread={thread}
            experts={experts}
            topics={topics}
            activeTopicId={activeTopicId}
            posts={posts}
            livePhase={livePhase}
            onSelectTopic={onSelectTopic}
            onCreateTopic={onCreateTopic}
            onPostReply={onPostReply}
            onContinueTopic={onContinueTopic}
            onStopTopic={onStopTopic}
            onTogglePinTopic={onTogglePinTopic}
            onRenameTopic={onRenameTopic}
            onRequestDeleteTopic={onRequestDeleteTopic}
            onOpenSourceThread={(tid) => {
              onClose();
              onOpenSourceThread(tid);
            }}
            onOpenExpertsDrawer={() => {
              onClose();
              onOpenExpertsDrawer();
            }}
            onOpenChatFromTerminal={(promptText) => {
              onClose();
              onSendForumToChat(promptText);
            }}
          />
        </div>
      </div>
    </div>,
    document.body
  );
};
