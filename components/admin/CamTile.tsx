import { useEffect, useRef, useState } from "react";
import { Maximize, Minimize, Minus, Plus, ZoomIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { VideoBox } from "@/components/VideoBox";
import { DEVICE_LABEL } from "@/lib/labels";
import type { DeviceState } from "@/lib/rtc";
import { cn } from "@/lib/utils";
import { videoQuality } from "@/lib/media-policy";
import type { StreamStat } from "@/lib/rtc-stats";

export type TileSize = "sm" | "md" | "lg";
const HEIGHT: Record<TileSize, string> = { sm: "h-40", md: "h-60 lg:h-72", lg: "h-72 lg:h-96" };

export function CamTile({
  title,
  stream,
  state,
  connected,
  flowing,
  size,
  onSize,
  stat,
}: {
  title: string;
  stream: MediaStream | null;
  state: DeviceState | undefined;
  connected: boolean;
  /** Frames are actually arriving (from WebRTC stats). */
  flowing: boolean;
  size: TileSize;
  onSize: (s: TileSize) => void;
  stat?: StreamStat | null | undefined;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [fs, setFs] = useState(false);
  const [pseudo, setPseudo] = useState(false);
  const [playing, setPlaying] = useState(false);
  useEffect(() => { setPlaying(false); }, [stream]);

  useEffect(() => {
    const onChange = () => setFs(document.fullscreenElement === box.current);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setPseudo(false);
    document.addEventListener("fullscreenchange", onChange);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const toggleFs = async () => {
    if (fs) return void document.exitFullscreen().catch(() => {});
    if (pseudo) return setPseudo(false);
    const el = box.current;
    if (el?.requestFullscreen) {
      try {
        await el.requestFullscreen();
        return;
      } catch {
        /* fall back */
      }
    }
    setPseudo(true);
  };

  const big = fs || pseudo;
  const live = connected && state === "live" && flowing && playing;

  return (
    <div
      ref={box}
      className={cn(
        "group relative overflow-hidden rounded-lg bg-stage",
        big ? "fixed inset-0 z-50 h-dvh w-screen rounded-none" : HEIGHT[size],
        fs && "static",
      )}
    >
      <div className="h-full w-full overflow-hidden">
        {/* ✅ ECO FIX — Video me Audio Track ko yahan bajne mat do, warna double awaaz = Eco */}
        {/* Awaaz sirf Admin Engine wale ek Audio se bajegi */}
        <VideoBox
          stream={stream}
          muted
          className={cn("transition-transform duration-150", big && "object-contain")}
          style={{ transform: `scale(${zoom})` }}
          onPlayback={setPlaying}
        />
      </div>
      {!live && (
        <div className="absolute inset-0 grid place-items-center text-center text-stage-foreground/85">
          <div>
            <p className="font-display text-xl font-bold">{title}</p>
            <p className="text-sm">
              {!connected
                ? "Jud raha hai…"
                : state === "live"
                  ? "Video aa raha hai…"
                  : state
                    ? `Camera ${DEVICE_LABEL[state]}`
                    : "CSC Offline"}
            </p>
          </div>
        </div>
      )}
      <div className="absolute left-2 top-2 flex items-center gap-1.5 rounded-md bg-stage/70 px-2 py-1 text-xs font-bold text-stage-foreground backdrop-blur">
        <span className={cn("h-2 w-2 rounded-full", live ? "bg-live animate-live" : "bg-muted-foreground")} />
        {title} {live ? `· LIVE · ${videoQuality(stat)}` : ""}
      </div>
      <div className="absolute right-2 top-2 flex gap-1">
        {!big && (
          <>
            <Button variant="stage" size="icon-sm" aria-label="Chhota karo" onClick={() => onSize(size === "lg" ? "md" : "sm")} disabled={size === "sm"}>
              <Minus />
            </Button>
            <Button variant="stage" size="icon-sm" aria-label="Bada karo" onClick={() => onSize(size === "sm" ? "md" : "lg")} disabled={size === "lg"}>
              <Plus />
            </Button>
          </>
        )}
        <Button variant="stage" size="icon-sm" aria-label={big ? "Fullscreen band" : "Fullscreen"} onClick={toggleFs}>
          {big ? <Minimize /> : <Maximize />}
        </Button>
      </div>
      <div className="absolute inset-x-2 bottom-2 flex items-center gap-2 rounded-md bg-stage/70 px-2 py-1.5 text-stage-foreground backdrop-blur">
        <ZoomIn className="h-4 w-4 shrink-0" />
        <Slider
          value={[zoom]}
          min={1}
          max={3}
          step={0.1}
          onValueChange={(v) => setZoom(v[0] ?? 1)}
          aria-label={`${title} zoom`}
          className="flex-1"
        />
        <span className="w-9 text-right font-display text-sm font-bold">{zoom.toFixed(1)}x</span>
      </div>
    </div>
  );
}