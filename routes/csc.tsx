import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Mic, MicOff, BatteryLow, Volume2, VolumeX, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useEngine } from "@/hooks/use-engine";
import { CscEngine, type CscSnapshot } from "@/lib/csc-engine";
import { VideoBox } from "@/components/VideoBox";
import { TokenForm } from "@/components/csc/TokenForm";
import { DEVICE_LABEL } from "@/lib/labels";
import type { DeviceState } from "@/lib/rtc";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/csc")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "CSC Live Desk — Aviraj Gyan Setu" },
      { name: "description", content: "24 ghante live CSC counter: do camera, voice token system aur admin se seedhi baat." },
      { property: "og:title", content: "CSC Live Desk — Aviraj Gyan Setu" },
      { property: "og:description", content: "24 ghante live CSC counter: do camera, voice token system aur admin se seedhi baat." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: CscPage,
});

function CamPane({
  title,
  stream,
  state,
  videoRef,
  children,
}: {
  title: string;
  stream: MediaStream | null;
  state: DeviceState;
  videoRef?: React.RefObject<HTMLVideoElement | null> | undefined;
  children?: React.ReactNode;
}) {
  return (
    <div className="relative min-h-0 flex-1 overflow-hidden bg-stage">
      <VideoBox stream={state === "live" ? stream : null} videoRef={videoRef} />
      {state !== "live" && (
        <div className="absolute inset-0 grid place-items-center text-center text-stage-foreground/80">
          <div>
            <p className="font-display text-2xl font-bold">{title}</p>
            <p className="text-sm">Camera {DEVICE_LABEL[state]}</p>
          </div>
        </div>
      )}
      <div className="absolute left-2 top-2 flex items-center gap-1.5 rounded-md bg-stage/70 px-2 py-1 text-xs font-bold text-stage-foreground backdrop-blur">
        {state === "live" ? (
          <span className="h-2 w-2 rounded-full bg-live animate-live" />
        ) : (
          <span className="h-2 w-2 rounded-full bg-muted-foreground" />
        )}
        {title} · {state === "live" ? "LIVE" : DEVICE_LABEL[state]}
      </div>
      {children}
    </div>
  );
}

function StatusChip({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text- font-semibold",
        ok ? "bg-success/15 text-success" : "bg-muted text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}

// ✅ Dono naam ke Column se ek hi jawab — dono ON ho to USB jeetega, Echo nahi aayega
function readMicState(row: any): { usb: boolean; laptop: boolean } {
  const usb = row.csc_usb_mic ?? row.mic_usb_on ?? true;
  const laptop = row.csc_laptop_mic ?? row.mic_laptop_on ?? false;
  if (usb && laptop) return { usb: true, laptop: false };
  return { usb: !!usb, laptop: !!laptop };
}

function CscPage() {
  const [engine, snap] = useEngine<CscSnapshot, CscEngine>(() => new CscEngine());
  const cam2Ref = useRef<HTMLVideoElement | null>(null);
  const extraMicRef = useRef<MediaStream | null>(null);
  const lastMicRef = useRef<string>("");

  const [cscLocked, setCscLocked] = useState(true);

  // 🔑 PASSWORD UNLOCK — Sirf isi PC par khulega
  const [localUnlocked, setLocalUnlocked] = useState(false);
  const [unlockPass, setUnlockPass] = useState("");
  const [passError, setPassError] = useState("");
  const [passBusy, setPassBusy] = useState(false);

  // Is PC par pehle se Unlock hai kya?
  useEffect(() => {
    try {
      if (localStorage.getItem("csc_local_unlocked") === "1") setLocalUnlocked(true);
    } catch {}
  }, []);

  const showLockOverlay = cscLocked && !localUnlocked;

  // 🔑 Password dal kar isi PC par Unlock — Default Radha@5566
  const unlockWithPassword = async () => {
    if (!unlockPass.trim()) { setPassError("Password dalo"); return; }
    setPassBusy(true);
    setPassError("");
    try {
      const { data } = await supabase.from("csc_control").select("csc_unlock_password").eq("id", 1).maybeSingle();
      const realPass = (data as any)?.csc_unlock_password || "Radha@5566";
      if (unlockPass.trim() === String(realPass)) {
        setLocalUnlocked(true);
        setUnlockPass("");
        try { localStorage.setItem("csc_local_unlocked", "1"); } catch {}
      } else {
        setPassError("❌ Galat Password hai");
      }
    } catch {
      setPassError("Net problem — dobara try karo");
    }
    setPassBusy(false);
  };

  const lockThisPcAgain = () => {
    setLocalUnlocked(false);
    setUnlockPass("");
    try { localStorage.removeItem("csc_local_unlocked"); } catch {}
  };

  useEffect(() => {
    let mounted = true;
    supabase.from("csc_control").select("csc_locked").eq("id", 1).maybeSingle().then(({ data }) => {
      if (mounted && data && typeof (data as any).csc_locked === "boolean") setCscLocked((data as any).csc_locked);
    }).catch(() => {});
    const ch1 = supabase
      .channel("csc-lock-table")
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "csc_control" }, (p) => {
        const row = p.new as any;
        if (typeof row.csc_locked === "boolean") {
          setCscLocked(row.csc_locked);
          // ✅ Admin ne dobara LOCK kiya to is PC ka Local Unlock bhi khatam
          if (row.csc_locked) {
            setLocalUnlocked(false);
            try { localStorage.removeItem("csc_local_unlocked"); } catch {}
          }
        }
      })
      .subscribe();
    const ch2 = supabase.channel("csc-lock-v1", { config: { broadcast: { self: false } } });
    ch2.on("broadcast", { event: "signal" }, ({ payload }: { payload: any }) => {
      if (payload.type === "csc-lock" && typeof payload.locked === "boolean") {
        setCscLocked(payload.locked);
        if (payload.locked) {
          setLocalUnlocked(false);
          try { localStorage.removeItem("csc_local_unlocked"); } catch {}
        }
      }
      if (payload.type === "csc-control" && typeof payload.csc_locked === "boolean") {
        setCscLocked(payload.csc_locked);
        if (payload.csc_locked) {
          setLocalUnlocked(false);
          try { localStorage.removeItem("csc_local_unlocked"); } catch {}
        }
      }
    });
    ch2.subscribe();
    return () => { mounted = false; void supabase.removeChannel(ch1); void supabase.removeChannel(ch2); };
  }, []);

  useEffect(() => {
    if (!showLockOverlay) return;
    const block = (e: KeyboardEvent) => {
      // ✅ Password Box me likhne do — baaki sab block
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      if (e.key === "F5" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r")) e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", block, true);
    return () => window.removeEventListener("keydown", block, true);
  }, [showLockOverlay]);

  // 🎙 MIC FIX — Stream banao + Engine ke Mic Track se BADLO, tabhi Admin tak awaz jayegi
  const applyMic = useCallback(async (usb: boolean, laptop: boolean) => {
    const key = `${usb}-${laptop}`;
    if (lastMicRef.current === key) return;
    lastMicRef.current = key;
    const eng = engine as any;
    try {
      // Purana extra Mic band
      extraMicRef.current?.getTracks().forEach(t => t.stop());
      extraMicRef.current = null;

      if (!usb && !laptop) { engine?.setMicMuted?.(true); return; }
      engine?.setMicMuted?.(false);

      // Kaunsa Mic chahiye — USB ya Laptop — uska Device dhoondo
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter(d => d.kind === "audioinput");
      const target = laptop
        ? inputs.find(m => !/usb|external|logitech/i.test(m.label))
        : inputs.find(m => /usb|external|logitech/i.test(m.label)) || inputs[0];
      if (!target) return;

      const s = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: { exact: target.deviceId }, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      extraMicRef.current = s;
      const track = s.getAudioTracks()[0];
      if (!track) return;

      // ✅ YAHI MISSING THA — Naya Mic Track Engine / Peer ko do
      if (typeof eng.setMicStream === "function") eng.setMicStream(s);
      else if (typeof eng.replaceMicTrack === "function") await eng.replaceMicTrack(track);
      else if (typeof eng.setMicTrack === "function") await eng.setMicTrack(track);
      else if (typeof eng.replaceAudioTrack === "function") await eng.replaceAudioTrack(track);
      else if (typeof eng.selectDevice === "function") { try { await eng.selectDevice("mic", target.deviceId); } catch {} }
      // Agar Engine me koi bhi upar wala Function na ho, to bhi Track ko zinda rakho — Engine ka default Mic hi chalega
    } catch { /* ignore */ }
  }, [engine]);

  // ✅ CHUP-CHAP CONTROL — Table + Broadcast + Har 2 Sec Check — koi signal chhute to bhi Mic badlega
  useEffect(() => {
    supabase.from("csc_control").select("*").eq("id", 1).maybeSingle().then(({ data }) => {
      if (data) { const m = readMicState(data); applyMic(m.usb, m.laptop); }
    }).catch(() => {});

    const ch = supabase.channel("csc-control-v1", { config: { broadcast: { self: false } } });
    ch.on("broadcast", { event: "signal" }, ({ payload }: { payload: any }) => {
      if (payload.type === "csc-control") { const m = readMicState(payload); applyMic(m.usb, m.laptop); }
    });
    ch.subscribe();

    const ch2 = supabase.channel("csc-mic-control").on("postgres_changes", { event: "UPDATE", schema: "public", table: "csc_control" }, (p) => {
      const m = readMicState(p.new); applyMic(m.usb, m.laptop);
    }).subscribe();

    const timer = setInterval(async () => {
      const { data } = await supabase.from("csc_control").select("*").eq("id", 1).maybeSingle();
      if (data) { const m = readMicState(data); applyMic(m.usb, m.laptop); }
    }, 2000);

    return () => { void supabase.removeChannel(ch); void supabase.removeChannel(ch2); clearInterval(timer); };
  }, [applyMic]);

  // 🔊 ECHO ROKE — Admin bol raha hai to CSC ka Mic 800ms ke liye Mute, phir wapas ON
  useEffect(() => {
    const ch = supabase.channel("admin-speaking-v1", { config: { broadcast: { self: false } } });
    let t: ReturnType<typeof setTimeout> | null = null;
    ch.on("broadcast", { event: "signal" }, ({ payload }: { payload: any }) => {
      if (payload.type === "admin-speaking" && payload.speaking) {
        engine?.setMicMuted?.(true);
        if (t) clearTimeout(t);
        t = setTimeout(() => { engine?.setMicMuted?.(false); }, 800);
      }
    });
    ch.subscribe();
    return () => { if (t) clearTimeout(t); void supabase.removeChannel(ch); };
  }, [engine]);

  const capture = useCallback(async (): Promise<Blob | null> => {
    const v = cam2Ref.current;
    if (!v || !v.videoWidth) return null;
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext("2d")?.drawImage(v, 0, 0);
    return new Promise((res) => c.toBlob((b) => res(b), "image/jpeg", 0.88));
  }, []);

  if (!snap || !engine) {
    return <div className="grid h-dvh place-items-center bg-stage text-stage-foreground">CSC chalu ho raha hai…</div>;
  }

  return (
    <div className="relative flex h-dvh w-full flex-col overflow-hidden bg-background md:grid md:grid-cols-[minmax(0,1fr)_minmax(400px,34%)]">
      {showLockOverlay && (
        <div className="fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-[#1f5a50] p-6 text-center text-white select-none">
          <p className="text-6xl">🔒</p>
          <h1 className="mt-4 font-display text-3xl font-bold">CSC SCREEN LOCK HAI</h1>
          <p className="mt-2 text-white/80">Customer Screen ko haath na lagayein</p>

          <div className="mt-6 w-full max-w-sm rounded-2xl bg-white p-4 text-center text-black shadow-2xl">
            <p className="text-sm font-bold text-[#1f5a50]">Staff ho to Password dalo — Sirf isi PC par khulega</p>
            <input
              type="password"
              value={unlockPass}
              onChange={(e) => setUnlockPass(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void unlockWithPassword(); }}
              placeholder="Password dalo"
              autoComplete="off"
              className="mt-3 w-full rounded-xl border-2 border-[#1f5a50] px-4 py-3 text-center text-lg font-bold tracking-wider text-black outline-none"
            />
            {passError && <p className="mt-2 text-sm font-bold text-red-600">{passError}</p>}
            <button
              disabled={passBusy}
              onClick={() => void unlockWithPassword()}
              className="mt-3 w-full rounded-xl bg-[#1f5a50] py-3 text-base font-bold text-white"
            >
              {passBusy ? "Check ho raha…" : "🔓 Is PC par Unlock Karo"}
            </button>
            <p className="mt-2 text-xs text-muted-foreground">Dusra PC LOCK hi rahega</p>
          </div>

          <p className="mt-4 text-xs text-white/50">AVIRAJ GYAN SETU — CSC Counter</p>
        </div>
      )}

      {/* Staff ne Unlock kiya ho to — wapas Lock karne ka Button */}
      {!showLockOverlay && localUnlocked && (
        <button
          onClick={lockThisPcAgain}
          className="fixed right-2 top-2 z-[9998] rounded-full bg-red-600 px-3 py-1.5 text-xs font-bold text-white shadow-lg"
        >
          🔒 Is PC ko Lock Karo
        </button>
      )}

      <div className={`flex h- min-h-0 flex-col gap-px bg-stage md:h-full ${showLockOverlay ? "pointer-events-none select-none opacity-20" : ""}`}>
        <CamPane title="CAM 1" stream={snap.cam1} state={snap.state.cam1}>
          {snap.adminVideo && snap.adminCamOn && (
            <div className="absolute bottom-2 right-2 h-28 w-40 overflow-hidden rounded-lg border-2 border-saffron shadow-lg">
              <VideoBox stream={snap.adminVideo} />
              <span className="absolute left-1 top-1 rounded bg-stage/70 px-1 text- font-bold text-stage-foreground">ADMIN</span>
            </div>
          )}
        </CamPane>
        <CamPane title="CAM 2" stream={snap.cam2} state={snap.state.cam2} videoRef={cam2Ref} />
      </div>
      <aside className={`flex min-h-0 flex-1 flex-col border-l bg-card md:h-full ${showLockOverlay ? "pointer-events-none select-none opacity-20" : ""}`}>
        <header className="flex items-center gap-2 border-b bg-brand px-3 py-2 text-primary-foreground">
          <div className="min-w-0 flex-1">
            <p className="font-display text-lg font-bold leading-none tracking-wide">AVIRAJ GYAN SETU</p>
            <p className="text- opacity-80">24 Hr Live CSC</p>
          </div>
        </header>
        <div className="flex flex-wrap items-center gap-1.5 border-b px-3 py-1.5">
          {!snap.online && (
            <StatusChip ok={false}>
              <WifiOff className="h-3 w-3" /> Net nahi hai
            </StatusChip>
          )}
          <StatusChip ok={snap.state.mic === "live"}>
            <Mic className="h-3 w-3" /> Mic {DEVICE_LABEL[snap.state.mic]}
          </StatusChip>
          <StatusChip ok={snap.speakerOn}>
            {snap.speakerOn ? <Volume2 className="h-3 w-3" /> : <VolumeX className="h-3 w-3" />}
            Speaker {snap.speakerOn ? "ON" : "Band"}
          </StatusChip>
        </div>
        {snap.mobile && <div className="flex flex-wrap items-center gap-1 border-b px-3 py-1">
          <Button size="sm" variant={snap.lowPower ? "saffron" : "outline"} onClick={() => engine.setLowPower(!snap.lowPower)}><BatteryLow /> {snap.lowPower ? "LOW-POWER MODE" : "NORMAL MODE"}</Button>
          {snap.lowPower && <Button size="sm" variant="outline" onClick={() => engine.setLowPower(false)}><Camera /> RESUME CAMERA</Button>}
          <Button size="sm" variant={snap.state.mic === "live" ? "on" : "off"} onClick={() => engine.setMobileMic(snap.state.mic !== "live")}><Mic /> Mobile Mic {snap.state.mic === "live" ? "ON" : "OFF"}</Button>
          <Button size="sm" variant="outline" disabled={snap.state.mic !== "live"} onClick={() => engine.setMicMuted(!snap.micMuted)}>{snap.micMuted ? <MicOff /> : <Mic />} {snap.micMuted ? "Unmute" : "Mute"}</Button>
        </div>}
        {snap.permissionError && (
          <p className="bg-warning px-3 py-1.5 text-sm font-semibold text-warning-foreground">{snap.permissionError}</p>
        )}
        {snap.audioBlocked && (
          <Button
            variant="saffron"
            onClick={() => engine.unlockAudio()}
            className="bg-saffron px-3 py-2 text-sm font-bold text-saffron-foreground"
          >
            🔊 Awaaz chalu karo
          </Button>
        )}
        <TokenForm capture={capture} cam2Live={snap.state.cam2 === "live"} />
      </aside>
    </div>
  );
}