"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";

const CHAPTERS = [
  { label: "Study Mode & Profile", time: 0, timestamp: "0:00" },
  { label: "Sales & Deductions", time: 34.33, timestamp: "0:34" },
  { label: "50% Rule & W1–W3", time: 59.01, timestamp: "0:59" },
  { label: "Payment & W4 TaRMS", time: 133.01, timestamp: "2:13" },
];

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function WalkthroughPlayer() {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(180);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    function handleFullscreenChange() {
      const active = document.fullscreenElement === containerRef.current ||
        document.fullscreenElement === videoRef.current;
      setIsFullscreen(Boolean(active));
    }
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
    };
  }, []);

  async function togglePlay() {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      try {
        await video.play();
      } catch {
        setLoadError(true);
      }
    } else {
      video.pause();
    }
  }

  async function seekTo(seconds: number) {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = seconds;
    setCurrentTime(seconds);
    setHasStarted(true);
    try {
      await video.play();
    } catch {
      // Autoplay might be blocked only if not directly triggered; user click allows playback.
    }
  }

  async function toggleFullscreen() {
    const container = containerRef.current;
    const video = videoRef.current as (HTMLVideoElement & {
      webkitEnterFullscreen?: () => void;
    }) | null;

    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
      return;
    }

    if (container?.requestFullscreen) {
      try {
        await container.requestFullscreen();
        return;
      } catch {
        // Fallback to direct video element fullscreen
      }
    }

    if (video?.requestFullscreen) {
      await video.requestFullscreen().catch(() => {});
    } else if (video?.webkitEnterFullscreen) {
      video.webkitEnterFullscreen();
    }
  }

  return (
    <div className="letterhead overflow-hidden rounded-md border border-line bg-surface shadow-card">
      <div className="border-b border-line px-5 py-5 sm:px-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="font-mono text-xs uppercase tracking-[0.12em] text-usd">
            How to use Twelve C
          </span>
          <span className="font-mono text-xs text-ink-faint">
            3 min walkthrough · 1080p HD · Steps 1–8
          </span>
        </div>
        <h2 className="mt-2 font-display text-2xl text-ink sm:text-[1.65rem]">
          Twelve C – Complete Practical Walkthrough
        </h2>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-soft">
          Learn how to open a Study Mode session, set up a business profile at an
          illustrative 26.80 ZiG/USD rate, enter USD and ZiG sales and deductions,
          read the 50% Currency of Trade rule and W1–W4 working papers, and record
          a QPD 3 payment in the ledger.
        </p>
      </div>

      <div ref={containerRef} className="bg-[#14261C]">
        <div className="relative aspect-video w-full bg-[#14261C]">
          <video
            ref={videoRef}
            className="h-full w-full object-contain"
            controls
            playsInline
            preload="metadata"
            poster="/videos/twelve-c-walkthrough-poster.jpg"
            aria-label="Twelve C – Complete Practical Walkthrough"
            onPlay={() => {
              setIsPlaying(true);
              setHasStarted(true);
            }}
            onPause={() => setIsPlaying(false)}
            onEnded={() => setIsPlaying(false)}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => {
              if (e.currentTarget.duration) {
                setDuration(e.currentTarget.duration);
              }
            }}
            onError={() => setLoadError(true)}
          >
            <source src="/videos/twelve-c-walkthrough.mp4" type="video/mp4" />
            <track
              kind="captions"
              src="/videos/twelve-c-walkthrough.vtt"
              srcLang="en"
              label="English steps"
            />
            Your browser does not support embedded MP4 playback. You can{" "}
            <a href="/videos/twelve-c-walkthrough.mp4" className="underline">
              download the walkthrough video
            </a>{" "}
            directly.
          </video>

          {!hasStarted && !loadError && (
            <button
              type="button"
              onClick={() => void togglePlay()}
              aria-label="Play Twelve C walkthrough video"
              className="group absolute inset-0 flex items-center justify-center bg-[#14261C]/35 transition duration-200 hover:bg-[#14261C]/20"
            >
              <span className="flex h-16 w-16 items-center justify-center rounded-full border border-[#6EE7B7]/40 bg-[#14261C]/90 text-[#6EE7B7] shadow-hero transition duration-200 group-hover:scale-105 group-hover:bg-seal group-hover:text-white">
                <svg
                  viewBox="0 0 24 24"
                  width="26"
                  height="26"
                  fill="currentColor"
                  aria-hidden="true"
                  className="ml-0.5"
                >
                  <path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.86-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14Z" />
                </svg>
              </span>
            </button>
          )}

          {loadError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#14261C] p-6 text-center text-[#FAF7F2]">
              <p className="text-sm font-medium">
                Unable to stream the embedded video in this browser view.
              </p>
              <a
                href="/videos/twelve-c-walkthrough.mp4"
                download
                className="inline-flex h-10 items-center rounded border border-[#6EE7B7]/50 bg-seal px-4 text-sm font-semibold text-white transition hover:bg-usd"
              >
                Download MP4 walkthrough
              </a>
            </div>
          )}
        </div>
      </div>

      {/* Tactile Play / Pause / Restart / Full-screen controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface-2/60 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2.5">
          <Button
            type="button"
            variant="primary"
            onClick={() => void togglePlay()}
            className="h-10 min-w-[104px] gap-2 whitespace-nowrap px-4"
          >
            {isPlaying ? (
              <>
                <svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor" aria-hidden="true">
                  <path d="M4 3h2.8v10H4V3Zm5.2 0H12v10H9.2V3Z" />
                </svg>
                <span>Pause</span>
              </>
            ) : (
              <>
                <svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor" aria-hidden="true">
                  <path d="M4.5 3.2v9.6a.6.6 0 0 0 .92.51l7.7-4.8a.6.6 0 0 0 0-1.02l-7.7-4.8a.6.6 0 0 0-.92.51Z" />
                </svg>
                <span>Play</span>
              </>
            )}
          </Button>

          <Button
            type="button"
            variant="secondary"
            onClick={() => void seekTo(0)}
            className="h-10 whitespace-nowrap border-line text-ink-soft hover:border-ink hover:bg-ink hover:text-paper"
          >
            Restart
          </Button>

          <span className="ml-1 font-mono text-xs tabular-nums text-ink-soft">
            {formatClock(currentTime)} / {formatClock(duration)}
          </span>
        </div>

        <button
          type="button"
          onClick={() => void toggleFullscreen()}
          className="inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded border border-line bg-surface px-3.5 text-sm font-medium text-ink transition duration-150 hover:border-seal hover:text-seal"
        >
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true">
            {isFullscreen ? (
              <path
                d="M6 2.5V6H2.5M10 2.5V6h3.5M6 13.5V10H2.5M10 13.5V10h3.5"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : (
              <path
                d="M2.5 6V2.5H6M10 2.5h3.5V6M2.5 10v3.5H6M13.5 10v3.5H10"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
          </svg>
          <span>{isFullscreen ? "Exit full screen" : "Full screen"}</span>
        </button>
      </div>

      {/* Chapter jump row */}
      <div className="grid grid-cols-2 divide-y divide-line border-t border-line bg-surface sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        {CHAPTERS.map((chapter, idx) => {
          const nextTime = CHAPTERS[idx + 1]?.time ?? duration + 1;
          const active = hasStarted && currentTime >= chapter.time && currentTime < nextTime;
          return (
            <button
              key={chapter.label}
              type="button"
              onClick={() => void seekTo(chapter.time)}
              className={`flex flex-col items-start gap-0.5 px-4 py-3 text-left transition duration-150 ${
                active
                  ? "bg-seal-soft/70 text-ink"
                  : "hover:bg-surface-2 text-ink-soft hover:text-ink"
              }`}
            >
              <span className="font-mono text-[11px] tabular-nums text-usd">
                {chapter.timestamp}
              </span>
              <span className="text-xs font-medium text-ink">{chapter.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
