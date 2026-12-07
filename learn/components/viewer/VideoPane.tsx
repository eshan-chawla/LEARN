'use client';

import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';

/** What the viewer can do with a pane: go to a page (PDF) or a time in seconds (video). */
export interface ViewerPaneHandle {
  goTo: (position: number) => void;
  /** Current page (PDF) or time in seconds (video), when known. */
  getPosition: () => number | null;
}

interface VideoPaneProps {
  src: string;
  title: string;
  /** Seconds to start at; applied once, when the video first loads. */
  startAt: number | null;
  ref?: Ref<ViewerPaneHandle>;
}

/**
 * A video that fits its pane at its own aspect ratio. Resizing the pane (split view) never
 * remounts the element, so playback continues.
 */
export function VideoPane({ src, title, startAt, ref }: VideoPaneProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const startAppliedRef = useRef(false);
  const [aspectRatio, setAspectRatio] = useState(16 / 9);

  const seek = useCallback((seconds: number) => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(seconds) || seconds < 0) return;

    const apply = () => {
      const maxTime = Number.isFinite(video.duration) ? Math.max(video.duration - 0.25, 0) : seconds;
      video.currentTime = Math.max(0, Math.min(seconds, maxTime));
    };

    if (video.readyState >= 1) apply();
    else video.addEventListener('loadedmetadata', apply, { once: true });
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      goTo: seek,
      getPosition: () => {
        const time = videoRef.current?.currentTime;
        return typeof time === 'number' && Number.isFinite(time) ? time : null;
      },
    }),
    [seek]
  );

  // Apply the requested start time once per mounted video, even if the metadata is already loaded.
  useEffect(() => {
    if (startAppliedRef.current || startAt === null) return;
    startAppliedRef.current = true;
    seek(startAt);
  }, [seek, startAt]);

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (video && video.videoWidth > 0 && video.videoHeight > 0) {
      setAspectRatio(video.videoWidth / video.videoHeight);
    }
  };

  return (
    <div className="flex h-full w-full items-center justify-center" style={{ containerType: 'size' }}>
      <div
        className="overflow-hidden rounded-[24px] border border-stone-200/80 bg-black shadow-[0_24px_80px_rgba(28,25,23,0.18)]"
        style={{
          aspectRatio: String(aspectRatio),
          width: `min(100cqw, calc(100cqh * ${aspectRatio}))`,
        }}
      >
        <video
          ref={videoRef}
          controls
          playsInline
          preload="metadata"
          onLoadedMetadata={handleLoadedMetadata}
          className="block h-full w-full bg-black"
          src={src}
          aria-label={title}
        >
          Your browser does not support the video tag.
        </video>
      </div>
    </div>
  );
}
