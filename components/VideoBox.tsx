import { useEffect, useRef, type CSSProperties, type RefObject } from "react";
import { cn } from "@/lib/utils";

export function VideoBox({
  stream,
  className,
  style,
  mirror,
  videoRef,
  onPlayback,
}: {
  stream: MediaStream | null;
  className?: string | undefined;
  style?: CSSProperties | undefined;
  mirror?: boolean | undefined;
  videoRef?: RefObject<HTMLVideoElement | null> | undefined;
  onPlayback?: ((playing: boolean) => void) | undefined;
}) {
  const local = useRef<HTMLVideoElement | null>(null);
  const ref = videoRef ?? local;
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (v.srcObject !== stream) v.srcObject = stream;
    if (stream) v.play().catch(() => onPlayback?.(false));
    return () => {
      if (v.srcObject === stream) { v.pause(); v.srcObject = null; }
    };
  }, [stream, ref]);
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      // Retry playback once data arrives (autoplay can fail before the first frame).
      onLoadedMetadata={(e) => void e.currentTarget.play().catch(() => {})}
      onPlaying={() => onPlayback?.(true)}
      onPause={() => onPlayback?.(false)}
      onWaiting={() => onPlayback?.(false)}
      onError={() => onPlayback?.(false)}
      className={cn("h-full w-full object-cover", mirror && "-scale-x-100", className)}
      style={style}
    />
  );
}
