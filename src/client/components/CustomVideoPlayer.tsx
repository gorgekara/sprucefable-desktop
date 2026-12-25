import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Captions,
  Download,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";

export interface VideoChapterMark {
  title: string;
  startSec: number;
}

export interface CustomVideoPlayerHandle {
  seekAndPlay: (sec: number) => void;
  toggleFullscreen: () => void;
}

interface CustomVideoPlayerProps {
  src: string;
  poster?: string;
  title?: string;
  captionsUrl?: string;
  initialDurationSec?: number;
  chapters?: VideoChapterMark[];
  threadMuted?: boolean;
  compact?: boolean;
  maxHeightClass?: string;
  downloadUrl?: string;
  ariaLabel?: string;
  onTimeUpdate?: (sec: number) => void;
  onError?: () => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2] as const;

function decodeVttCueText(raw: string): string {
  const withoutTags = raw.replace(/<\/?[^>]+>/g, "");
  return withoutTags
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .trim();
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const rounded = Math.floor(sec);
  const hrs = Math.floor(rounded / 3600);
  const mins = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function getNativeFullscreenElement(): Element | null {
  const doc = document as Document & { webkitFullscreenElement?: Element | null };
  return document.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

async function requestNativeFullscreen(el: HTMLElement): Promise<boolean> {
  const target = el as HTMLElement & {
    webkitRequestFullscreen?: () => Promise<void> | void;
  };
  try {
    if (typeof target.requestFullscreen === "function") {
      await target.requestFullscreen();
      return true;
    }
    if (typeof target.webkitRequestFullscreen === "function") {
      await target.webkitRequestFullscreen();
      return true;
    }
  } catch {
    // Gracefully fall back to full-window cinema fullscreen (e.g. inside WKWebView)
  }
  return false;
}

async function exitNativeFullscreen(): Promise<void> {
  const doc = document as Document & {
    webkitFullscreenElement?: Element | null;
    webkitExitFullscreen?: () => Promise<void> | void;
  };
  try {
    if (document.fullscreenElement && typeof document.exitFullscreen === "function") {
      await document.exitFullscreen();
    } else if (doc.webkitFullscreenElement && typeof doc.webkitExitFullscreen === "function") {
      await doc.webkitExitFullscreen();
    }
  } catch {
    // ignore
  }
}

export const CustomVideoPlayer = forwardRef<CustomVideoPlayerHandle, CustomVideoPlayerProps>(
  (
    {
      src,
      poster,
      title,
      captionsUrl,
      initialDurationSec,
      chapters = [],
      threadMuted = false,
      compact = false,
      maxHeightClass = "max-h-[420px]",
      downloadUrl,
      ariaLabel,
      onTimeUpdate,
      onError,
    },
    ref
  ) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const progressRef = useRef<HTMLDivElement | null>(null);
    const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const isScrubbingRef = useRef(false);

    const [playing, setPlaying] = useState(false);
    const [ended, setEnded] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState<number>(initialDurationSec ?? 0);
    const [bufferedEnd, setBufferedEnd] = useState(0);
    const [muted, setMuted] = useState(threadMuted);
    const [volume, setVolume] = useState(1);
    const [playbackRate, setPlaybackRate] = useState<number>(1);
    const [captionsOn, setCaptionsOn] = useState<boolean>(threadMuted && Boolean(captionsUrl));
    const [activeCueText, setActiveCueText] = useState<string>("");
    const [controlsVisible, setControlsVisible] = useState(true);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [scrubHover, setScrubHover] = useState<{ pct: number; sec: number; chapter?: string } | null>(
      null
    );
    const pendingMetaSeekRef = useRef<{ target: number; autoPlay: boolean } | null>(null);

    // Reset playback state cleanly whenever media src switches without remounting
    useEffect(() => {
      setPlaying(false);
      setEnded(false);
      setCurrentTime(0);
      setDuration(initialDurationSec ?? 0);
      setBufferedEnd(0);
      pendingMetaSeekRef.current = null;
    }, [src, initialDurationSec]);

    const onTimeUpdateRef = useRef(onTimeUpdate);
    onTimeUpdateRef.current = onTimeUpdate;

    // Sync thread-level mute toggle with DOM element cleanly
    useEffect(() => {
      setMuted(threadMuted);
      if (videoRef.current) {
        videoRef.current.muted = threadMuted;
      }
      if (threadMuted && captionsUrl) {
        setCaptionsOn(true);
      }
    }, [threadMuted, captionsUrl]);

    useEffect(() => {
      if (videoRef.current) {
        videoRef.current.playbackRate = playbackRate;
      }
    }, [playbackRate]);

    // Parse active WebVTT cues into our own clean caption overlay (hidden native mode avoids double captions)
    useEffect(() => {
      const video = videoRef.current;
      if (!video || !captionsUrl) {
        setActiveCueText("");
        return;
      }

      const syncTrackListeners = () => {
        const tracks = video.textTracks;
        if (!tracks || tracks.length === 0) return () => {};
        const track = tracks[0];
        // Keep browser track in "hidden" mode when enabled so WebVTT loads and fires cuechange without painting native UI
        track.mode = captionsOn ? "hidden" : "disabled";

        const updateCue = () => {
          if (!captionsOn || !track.activeCues || track.activeCues.length === 0) {
            setActiveCueText("");
            return;
          }
          const lines: string[] = [];
          for (let i = 0; i < track.activeCues.length; i++) {
            const cue = track.activeCues[i] as VTTCue | undefined;
            if (cue && typeof cue.text === "string" && cue.text.trim()) {
              const cleaned = decodeVttCueText(cue.text);
              if (cleaned) lines.push(cleaned);
            }
          }
          setActiveCueText(lines.join("\n"));
        };

        updateCue();
        track.addEventListener("cuechange", updateCue);
        return () => {
          track.removeEventListener("cuechange", updateCue);
        };
      };

      let cleanupTrack = syncTrackListeners();
      const onAddTrack = () => {
        cleanupTrack();
        cleanupTrack = syncTrackListeners();
      };
      video.textTracks?.addEventListener?.("addtrack", onAddTrack);
      return () => {
        cleanupTrack();
        video.textTracks?.removeEventListener?.("addtrack", onAddTrack);
      };
    }, [captionsOn, captionsUrl]);

    const scheduleControlsHide = useCallback(() => {
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      setControlsVisible(true);
      if (playing && !isScrubbingRef.current) {
        hideTimerRef.current = setTimeout(() => {
          setControlsVisible(false);
        }, 2200);
      }
    }, [playing]);

    useEffect(() => {
      if (!playing) {
        if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
        setControlsVisible(true);
      } else {
        scheduleControlsHide();
      }
      return () => {
        if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      };
    }, [playing, scheduleControlsHide]);

    // Sync native OS fullscreen exits (e.g. pressing Escape in Chrome/Safari) with our cinema fullscreen state
    useEffect(() => {
      const onFsChange = () => {
        const fsEl = getNativeFullscreenElement();
        if (fsEl && fsEl === containerRef.current) {
          setIsFullscreen(true);
        } else if (!fsEl && isFullscreen) {
          // Only auto-exit if we actually entered native fullscreen on this container
          setIsFullscreen(false);
        }
      };
      document.addEventListener("fullscreenchange", onFsChange);
      document.addEventListener("webkitfullscreenchange", onFsChange as EventListener);
      return () => {
        document.removeEventListener("fullscreenchange", onFsChange);
        document.removeEventListener("webkitfullscreenchange", onFsChange as EventListener);
      };
    }, [isFullscreen]);

    const enterFullscreen = useCallback(async () => {
      setIsFullscreen(true);
      setControlsVisible(true);
      if (containerRef.current) {
        await requestNativeFullscreen(containerRef.current);
      }
    }, []);

    const exitFullscreen = useCallback(async () => {
      setIsFullscreen(false);
      if (getNativeFullscreenElement()) {
        await exitNativeFullscreen();
      }
    }, []);

    const toggleFullscreen = useCallback(() => {
      if (isFullscreen) {
        void exitFullscreen();
      } else {
        void enterFullscreen();
      }
    }, [isFullscreen, enterFullscreen, exitFullscreen]);

    const togglePlay = useCallback(() => {
      const el = videoRef.current;
      if (!el) return;
      if (el.paused || el.ended) {
        if (el.ended) el.currentTime = 0;
        void el.play().catch(() => undefined);
      } else {
        el.pause();
      }
      scheduleControlsHide();
    }, [scheduleControlsHide]);

    const seekTo = useCallback(
      (targetSec: number, autoPlay = false) => {
        const el = videoRef.current;
        if (!el) return;
        const maxDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration;
        const clamped = Math.max(0, maxDur > 0 ? Math.min(maxDur, targetSec) : targetSec);
        if (el.readyState === 0) {
          const alreadyWaiting = pendingMetaSeekRef.current !== null;
          pendingMetaSeekRef.current = { target: clamped, autoPlay };
          if (!alreadyWaiting) {
            el.addEventListener(
              "loadedmetadata",
              () => {
                const pending = pendingMetaSeekRef.current;
                pendingMetaSeekRef.current = null;
                if (!pending) return;
                el.currentTime = pending.target;
                setCurrentTime(pending.target);
                if (pending.autoPlay) void el.play().catch(() => undefined);
              },
              { once: true }
            );
            el.load();
          }
          return;
        }
        el.currentTime = clamped;
        setCurrentTime(clamped);
        onTimeUpdateRef.current?.(clamped);
        if (autoPlay) {
          void el.play().catch(() => undefined);
        }
      },
      [duration]
    );

    const toggleMute = useCallback(() => {
      const el = videoRef.current;
      if (!el) return;
      const next = !muted;
      el.muted = next;
      setMuted(next);
      if (!next && volume === 0) {
        el.volume = 0.8;
        setVolume(0.8);
      }
    }, [muted, volume]);

    const handleVolumeChange = useCallback((val: number) => {
      const clamped = Math.max(0, Math.min(1, val));
      setVolume(clamped);
      const nextMuted = clamped === 0;
      setMuted(nextMuted);
      if (videoRef.current) {
        videoRef.current.volume = clamped;
        videoRef.current.muted = nextMuted;
      }
    }, []);

    const cycleSpeed = useCallback(() => {
      setPlaybackRate((cur) => {
        const idx = SPEED_OPTIONS.indexOf(cur as (typeof SPEED_OPTIONS)[number]);
        return SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
      });
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        seekAndPlay: (sec: number) => seekTo(sec, true),
        toggleFullscreen,
      }),
      [seekTo, toggleFullscreen]
    );

    // Fullscreen keyboard shortcuts (capture Escape cleanly so modals/chat behind never react)
    useEffect(() => {
      if (!isFullscreen) return;
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopImmediatePropagation();
          void exitFullscreen();
          return;
        }
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA") return;
        if (e.code === "Space" || e.key.toLowerCase() === "k") {
          e.preventDefault();
          e.stopImmediatePropagation();
          togglePlay();
        } else if (e.key === "ArrowLeft" || e.key.toLowerCase() === "j") {
          e.preventDefault();
          e.stopImmediatePropagation();
          seekTo((videoRef.current?.currentTime ?? currentTime) - (e.key === "ArrowLeft" ? 5 : 10));
          scheduleControlsHide();
        } else if (e.key === "ArrowRight" || e.key.toLowerCase() === "l") {
          e.preventDefault();
          e.stopImmediatePropagation();
          seekTo((videoRef.current?.currentTime ?? currentTime) + (e.key === "ArrowRight" ? 5 : 10));
          scheduleControlsHide();
        } else if (e.key.toLowerCase() === "m") {
          e.preventDefault();
          e.stopImmediatePropagation();
          toggleMute();
          scheduleControlsHide();
        } else if (e.key.toLowerCase() === "c" && captionsUrl) {
          e.preventDefault();
          e.stopImmediatePropagation();
          setCaptionsOn((v) => !v);
          scheduleControlsHide();
        } else if (e.key.toLowerCase() === "f") {
          e.preventDefault();
          e.stopImmediatePropagation();
          toggleFullscreen();
        }
      };
      window.addEventListener("keydown", onKeyDown, true);
      return () => window.removeEventListener("keydown", onKeyDown, true);
    }, [
      isFullscreen,
      exitFullscreen,
      togglePlay,
      seekTo,
      currentTime,
      toggleMute,
      captionsUrl,
      toggleFullscreen,
      scheduleControlsHide,
    ]);

    const effectiveDuration = duration > 0 ? duration : initialDurationSec ?? 0;
    const progressPct =
      effectiveDuration > 0 ? Math.max(0, Math.min(100, (currentTime / effectiveDuration) * 100)) : 0;
    const bufferedPct =
      effectiveDuration > 0 ? Math.max(0, Math.min(100, (bufferedEnd / effectiveDuration) * 100)) : 0;

    const findChapterAt = useCallback(
      (sec: number): string | undefined => {
        if (chapters.length === 0) return undefined;
        let found: string | undefined;
        for (const ch of chapters) {
          if (sec + 0.15 >= ch.startSec) found = ch.title;
        }
        return found;
      },
      [chapters]
    );

    const activeChapterIdx = useMemo(() => {
      if (chapters.length === 0) return -1;
      let found = 0;
      for (let i = 0; i < chapters.length; i++) {
        if (currentTime + 0.15 >= chapters[i].startSec) found = i;
      }
      return found;
    }, [chapters, currentTime]);

    const computePositionFromPointer = (clientX: number): { pct: number; sec: number } => {
      const bar = progressRef.current;
      if (!bar) return { pct: 0, sec: 0 };
      const rect = bar.getBoundingClientRect();
      const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0;
      return {
        pct: ratio * 100,
        sec: effectiveDuration > 0 ? ratio * effectiveDuration : 0,
      };
    };

    const handleScrubPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      isScrubbingRef.current = true;
      const pos = computePositionFromPointer(e.clientX);
      seekTo(pos.sec);
      setScrubHover({ pct: pos.pct, sec: pos.sec, chapter: findChapterAt(pos.sec) });
      setControlsVisible(true);
    };

    const handleScrubPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      const pos = computePositionFromPointer(e.clientX);
      setScrubHover({ pct: pos.pct, sec: pos.sec, chapter: findChapterAt(pos.sec) });
      if (isScrubbingRef.current) {
        seekTo(pos.sec);
      }
    };

    const handleScrubPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      if (isScrubbingRef.current) {
        isScrubbingRef.current = false;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
        scheduleControlsHide();
      }
    };

    const handleInlineKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (isFullscreen) return; // Handled by window listener
      if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.code === "Space" || e.key.toLowerCase() === "k") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "ArrowLeft" || e.key.toLowerCase() === "j") {
        e.preventDefault();
        seekTo((videoRef.current?.currentTime ?? currentTime) - (e.key === "ArrowLeft" ? 5 : 10));
        scheduleControlsHide();
      } else if (e.key === "ArrowRight" || e.key.toLowerCase() === "l") {
        e.preventDefault();
        seekTo((videoRef.current?.currentTime ?? currentTime) + (e.key === "ArrowRight" ? 5 : 10));
        scheduleControlsHide();
      } else if (e.key.toLowerCase() === "m") {
        e.preventDefault();
        toggleMute();
        scheduleControlsHide();
      } else if (e.key.toLowerCase() === "c" && captionsUrl) {
        e.preventDefault();
        setCaptionsOn((v) => !v);
        scheduleControlsHide();
      } else if (e.key.toLowerCase() === "f") {
        e.preventDefault();
        toggleFullscreen();
      }
    };

    const showOverlay = controlsVisible || !playing || Boolean(scrubHover);

    return (
      <div
        ref={containerRef}
        data-video-fullscreen={isFullscreen ? "true" : undefined}
        tabIndex={0}
        role="region"
        aria-label={ariaLabel || title || "Video player"}
        onKeyDown={handleInlineKeyDown}
        onMouseMove={scheduleControlsHide}
        onMouseLeave={() => {
          setScrubHover(null);
          if (playing && !isScrubbingRef.current) {
            setControlsVisible(false);
          }
        }}
        className={
          isFullscreen
            ? "fixed inset-0 z-[105] bg-black flex flex-col justify-center items-center select-none focus:outline-none"
            : "relative w-full bg-[#09090b] overflow-hidden select-none group/vplayer focus:outline-none"
        }
      >
        {/* Top fullscreen header scrim */}
        {isFullscreen && (
          <div
            className={`absolute top-0 inset-x-0 z-20 px-5 py-3.5 bg-gradient-to-b from-black/80 via-black/40 to-transparent flex items-center justify-between gap-3 transition-opacity duration-200 ${
              showOverlay ? "opacity-100" : "opacity-0 pointer-events-none"
            }`}
          >
            <div className="min-w-0">
              <div className="text-[14px] font-medium text-white truncate">
                {title || "Video"}
              </div>
              {chapters.length > 0 && activeChapterIdx >= 0 && (
                <div className="text-[11.5px] text-white/70 truncate mt-0.5">
                  {chapters[activeChapterIdx]?.title}
                </div>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {downloadUrl && (
                <a
                  href={downloadUrl}
                  title="Download video"
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[12px] font-medium transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </a>
              )}
              <button
                type="button"
                onClick={() => void exitFullscreen()}
                aria-label="Exit fullscreen"
                title="Exit fullscreen (Esc)"
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Underlying HTML5 video (native controls disabled) */}
        <video
          ref={videoRef}
          playsInline
          preload="metadata"
          poster={poster}
          src={src}
          onClick={togglePlay}
          onDoubleClick={(e) => {
            e.preventDefault();
            toggleFullscreen();
          }}
          onLoadedMetadata={(e) => {
            const el = e.currentTarget;
            el.muted = muted;
            el.volume = volume;
            el.playbackRate = playbackRate;
            if (Number.isFinite(el.duration) && el.duration > 0) {
              setDuration(el.duration);
            }
          }}
          onDurationChange={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDuration(d);
          }}
          onProgress={(e) => {
            const el = e.currentTarget;
            if (el.buffered.length > 0) {
              setBufferedEnd(el.buffered.end(el.buffered.length - 1));
            }
          }}
          onTimeUpdate={(e) => {
            const t = e.currentTarget.currentTime;
            setCurrentTime(t);
            onTimeUpdateRef.current?.(t);
          }}
          onPlay={() => {
            setPlaying(true);
            setEnded(false);
          }}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false);
            setEnded(true);
            setControlsVisible(true);
          }}
          onVolumeChange={(e) => {
            setMuted(e.currentTarget.muted);
            setVolume(e.currentTarget.volume);
          }}
          onError={() => onError?.()}
          className={
            isFullscreen
              ? "w-full h-full max-w-full max-h-full object-contain cursor-pointer block"
              : `w-full ${maxHeightClass} object-contain cursor-pointer block`
          }
        >
          {captionsUrl && (
            <track kind="captions" src={captionsUrl} srcLang="en" label="Narration" />
          )}
        </video>

        {/* Center Play / Replay overlay button when paused */}
        {!playing && (
          <button
            type="button"
            onClick={togglePlay}
            aria-label={ended ? "Replay video" : "Play video"}
            className="absolute inset-0 m-auto w-13 h-13 rounded-full bg-black/65 hover:bg-black/80 border border-white/20 text-white backdrop-blur-xs flex items-center justify-center cursor-pointer transition-transform duration-150 hover:scale-105 shadow-lg z-10"
          >
            {ended ? (
              <RotateCcw className="w-5 h-5" />
            ) : (
              <Play className="w-5 h-5 fill-white ml-0.5" />
            )}
          </button>
        )}

        {/* Crisp custom WebVTT caption pill positioned safely above controls */}
        {captionsOn && activeCueText && (
          <div
            className={`pointer-events-none absolute inset-x-4 z-20 flex justify-center transition-all duration-200 ${
              showOverlay ? (isFullscreen ? "bottom-24" : "bottom-16") : "bottom-5"
            }`}
          >
            <div
              className={`max-w-[85%] rounded-md bg-black/80 px-3 py-1 text-center text-white backdrop-blur-xs whitespace-pre-line shadow ${
                isFullscreen ? "text-[16px] leading-snug" : "text-[12.5px] leading-snug"
              }`}
            >
              {activeCueText}
            </div>
          </div>
        )}

        {/* Custom Codex-styled bottom control dock */}
        <div
          className={`absolute bottom-0 inset-x-0 z-20 bg-gradient-to-t from-black/90 via-black/60 to-transparent pt-7 transition-opacity duration-200 ${
            isFullscreen ? "px-5 pb-4 space-y-2.5" : compact ? "px-2.5 pb-2 space-y-1.5" : "px-3.5 pb-2.5 space-y-2"
          } ${showOverlay ? "opacity-100" : "opacity-0 pointer-events-none"}`}
        >
          {/* Fullscreen inline chapter switcher pills */}
          {isFullscreen && chapters.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {chapters.map((ch, idx) => {
                const isActive = idx === activeChapterIdx;
                return (
                  <button
                    key={`${ch.title}-${idx}`}
                    type="button"
                    onClick={() => seekTo(ch.startSec, true)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11.5px] border shrink-0 cursor-pointer transition-colors ${
                      isActive
                        ? "bg-white/20 border-white/40 text-white font-medium"
                        : "bg-black/45 border-white/15 text-white/75 hover:text-white hover:bg-white/10"
                    }`}
                  >
                    <span className="font-mono text-[10px] text-white/60">
                      {formatTime(ch.startSec)}
                    </span>
                    <span className="truncate max-w-[200px]">{ch.title}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Scrubbable progress timeline with buffered rail, chapter ticks, and hover preview */}
          <div
            ref={progressRef}
            role="slider"
            tabIndex={0}
            aria-label="Video timeline"
            aria-valuemin={0}
            aria-valuemax={Math.round(effectiveDuration)}
            aria-valuenow={Math.round(currentTime)}
            aria-valuetext={`${formatTime(currentTime)} of ${formatTime(effectiveDuration)}`}
            onKeyDown={(e) => {
              const liveNow = videoRef.current?.currentTime ?? currentTime;
              if (e.key === "ArrowLeft") {
                e.preventDefault();
                e.stopPropagation();
                seekTo(liveNow - 5);
              } else if (e.key === "ArrowRight") {
                e.preventDefault();
                e.stopPropagation();
                seekTo(liveNow + 5);
              } else if (e.key === "Home") {
                e.preventDefault();
                e.stopPropagation();
                seekTo(0);
              } else if (e.key === "End" && effectiveDuration > 0) {
                e.preventDefault();
                e.stopPropagation();
                seekTo(effectiveDuration);
              }
            }}
            onPointerDown={handleScrubPointerDown}
            onPointerMove={handleScrubPointerMove}
            onPointerUp={handleScrubPointerUp}
            onPointerLeave={() => {
              if (!isScrubbingRef.current) setScrubHover(null);
            }}
            className="relative h-4 flex items-center cursor-pointer group/scrub touch-none"
          >
            {scrubHover && (
              <div
                style={{
                  left: `${Math.max(6, Math.min(94, scrubHover.pct))}%`,
                }}
                className="pointer-events-none absolute bottom-5 -translate-x-1/2 px-2 py-0.5 rounded bg-black/90 border border-white/15 text-[10.5px] font-mono text-white whitespace-nowrap shadow-md"
              >
                <span>{formatTime(scrubHover.sec)}</span>
                {scrubHover.chapter && (
                  <span className="font-sans text-white/75 ml-1.5 max-w-[180px] truncate inline-block align-bottom">
                    {scrubHover.chapter}
                  </span>
                )}
              </div>
            )}

            <div className="relative w-full h-1 group-hover/scrub:h-1.5 rounded-full bg-white/20 transition-[height] overflow-hidden">
              <div
                className="absolute inset-y-0 left-0 bg-white/30 rounded-full"
                style={{ width: `${bufferedPct}%` }}
              />
              <div
                className="absolute inset-y-0 left-0 bg-[var(--accent)] rounded-full"
                style={{ width: `${progressPct}%` }}
              />
              {effectiveDuration > 0 &&
                chapters.slice(1).map((ch, idx) => {
                  const pct = Math.max(0, Math.min(100, (ch.startSec / effectiveDuration) * 100));
                  return (
                    <span
                      key={idx}
                      style={{ left: `${pct}%` }}
                      className="absolute inset-y-0 w-[2px] bg-black/80"
                    />
                  );
                })}
            </div>

            <span
              style={{ left: `${progressPct}%` }}
              className="pointer-events-none absolute w-3 h-3 -ml-1.5 rounded-full bg-white shadow ring-2 ring-[var(--accent)] opacity-0 group-hover/scrub:opacity-100 transition-opacity"
            />
          </div>

          {/* Bottom action bar */}
          <div className="flex items-center justify-between gap-2 text-white">
            <div className="flex items-center gap-1 min-w-0">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={playing ? "Pause" : "Play"}
                title={playing ? "Pause (Space)" : "Play (Space)"}
                className="w-7 h-7 rounded-md hover:bg-white/15 flex items-center justify-center cursor-pointer transition-colors"
              >
                {playing ? (
                  <Pause className="w-3.5 h-3.5 fill-white" />
                ) : (
                  <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
                )}
              </button>

              {(!compact || isFullscreen) && (
                <>
                  <button
                    type="button"
                    onClick={() => seekTo((videoRef.current?.currentTime ?? currentTime) - 10)}
                    aria-label="Back 10 seconds"
                    title="Back 10s (J)"
                    className="w-7 h-7 rounded-md hover:bg-white/15 flex items-center justify-center text-white/80 hover:text-white cursor-pointer transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => seekTo((videoRef.current?.currentTime ?? currentTime) + 10)}
                    aria-label="Forward 10 seconds"
                    title="Forward 10s (L)"
                    className="w-7 h-7 rounded-md hover:bg-white/15 flex items-center justify-center text-white/80 hover:text-white cursor-pointer transition-colors"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                  </button>
                </>
              )}

              <span className="ml-1 text-[11px] font-mono tabular-nums text-white/85 whitespace-nowrap">
                {formatTime(currentTime)}
                <span className="text-white/45 mx-1">/</span>
                <span className="text-white/65">{formatTime(effectiveDuration)}</span>
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {/* Volume button & sleek inline slider */}
              <div className="flex items-center gap-1 group/vol">
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={muted ? "Unmute" : "Mute"}
                  title={muted ? "Unmute (M)" : "Mute (M)"}
                  className="w-7 h-7 rounded-md hover:bg-white/15 flex items-center justify-center text-white/85 hover:text-white cursor-pointer transition-colors"
                >
                  {muted || volume === 0 ? (
                    <VolumeX className="w-3.5 h-3.5 text-amber-400" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5" />
                  )}
                </button>
                {(!compact || isFullscreen) && (
                  <input
                    type="range"
                    aria-label="Volume"
                    min={0}
                    max={1}
                    step={0.05}
                    value={muted ? 0 : volume}
                    onChange={(e) => handleVolumeChange(Number(e.target.value))}
                    className="w-14 h-1 accent-[var(--accent)] cursor-pointer opacity-80 hover:opacity-100"
                  />
                )}
              </div>

              {(!compact || isFullscreen) && (
                <button
                  type="button"
                  onClick={cycleSpeed}
                  aria-label={`Playback speed ${playbackRate}x`}
                  title="Change playback speed"
                  className="h-7 px-1.5 rounded-md hover:bg-white/15 text-[11px] font-mono font-medium text-white/85 hover:text-white cursor-pointer transition-colors"
                >
                  {playbackRate}x
                </button>
              )}

              {captionsUrl && (
                <button
                  type="button"
                  onClick={() => setCaptionsOn((v) => !v)}
                  aria-pressed={captionsOn}
                  aria-label={captionsOn ? "Hide captions" : "Show captions"}
                  title={captionsOn ? "Hide captions (C)" : "Show captions (C)"}
                  className={`h-7 px-1.5 rounded-md flex items-center justify-center gap-1 text-[11px] font-mono font-medium cursor-pointer transition-colors ${
                    captionsOn
                      ? "bg-[var(--accent)] text-[var(--on-accent)]"
                      : "hover:bg-white/15 text-white/80 hover:text-white"
                  }`}
                >
                  <Captions className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={isFullscreen ? "Exit full screen" : "Full screen"}
                title={isFullscreen ? "Exit full screen (F / Esc)" : "Full screen (F)"}
                className="w-7 h-7 rounded-md hover:bg-white/15 flex items-center justify-center text-white/85 hover:text-white cursor-pointer transition-colors"
              >
                {isFullscreen ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }
);

CustomVideoPlayer.displayName = "CustomVideoPlayer";
