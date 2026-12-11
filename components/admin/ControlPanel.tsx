import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { ArrowLeftRight, Camera, CameraOff, Ear, Mic, MicOff, Power, Volume2, VolumeX } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { VideoBox } from "@/components/VideoBox";
import { controlQuery, type ControlRow } from "@/lib/admin-queries";
import type { AdminEngine, AdminSnapshot } from "@/lib/admin-engine";
import { DEVICE_LABEL } from "@/lib/labels";
import type { DeviceState } from "@/lib/rtc";
import { cn } from "@/lib/utils";

// ✅ CSC CONTROL ke saare Field — USB Mic / Laptop Mic bhi isi me
type Field = "cam1_on" | "cam2_on" | "mic_laptop_on" | "speaker_on" | "csc_usb_mic" | "csc_laptop_mic";

function ToggleRow({
  label,
  on,
  actual,
  onToggle,
  pending,
}: {
  label: string;
  on: boolean;
  actual?: string | undefined;
  onToggle: () => void;
  pending?: boolean | undefined;
}) {
  return (
    <div className="flex items-center gap-2 py-1">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold leading-tight">{label}</p>
        {actual && <p className="text- text-muted-foreground">CSC par: {actual}</p>}
      </div>
      <Button size="sm" variant={on ? "on" : "off"} onClick={onToggle} disabled={pending} className="w-24">
        {on ? "ON Hai" : "Band Hai"}
      </Button>
    </div>
  );
}

// ✅ FIX — Mic ke 2 naam ke Column hamesha ek saath badlenge
function syncMicPatch(patch: Partial<ControlRow>): Partial<ControlRow> {
  const out: Record<string, any> = { ...patch };
  // Naya naam aaya to purana naam bhi wahi kar do, purana aaya to naya bhi
  if (typeof (patch as any).csc_usb_mic === "boolean") out.mic_usb_on = (patch as any).csc_usb_mic;
  if (typeof (patch as any).csc_laptop_mic === "boolean") out.mic_laptop_on = (patch as any).csc_laptop_mic;
  if (typeof (patch as any).mic_usb_on === "boolean") out.csc_usb_mic = (patch as any).mic_usb_on;
  if (typeof (patch as any).mic_laptop_on === "boolean") out.csc_laptop_mic = (patch as any).mic_laptop_on;
  // Ek Mic ON ho to dusra OFF — dono kabhi ek saath ON nahi
  const usb = out.csc_usb_mic ?? out.mic_usb_on;
  const laptop = out.csc_laptop_mic ?? out.mic_laptop_on;
  if (usb === true && laptop === true) {
    // Jo abhi badla hai usko jeetao — dono bheje gaye ho to USB ko jeetao
    out.csc_laptop_mic = false; out.mic_laptop_on = false;
  }
  return out as Partial<ControlRow>;
}

export function CscControlCard({ snap }: { snap: AdminSnapshot }) {
  const qc = useQueryClient();
  const { data: control } = useSuspenseQuery(controlQuery);
  const st = snap.cscStatus;

  const update = useMutation({
    mutationFn: async (patch: Partial<ControlRow>) => {
      const full = syncMicPatch(patch);
      const { error } = await supabase
        .from("csc_control")
        .update({ ...full, updated_at: new Date().toISOString() })
        .eq("id", 1);
      if (error) throw error;
      // ✅ Broadcast bhi bhejo — CSC ko Table ka intezaar na karna pade
      try {
        const ch = supabase.channel("csc-control-v1", { config: { broadcast: { self: false } } });
        await ch.subscribe();
        await ch.send({ type: "broadcast", event: "signal", payload: { type: "csc-control", ...full } });
        await supabase.removeChannel(ch);
      } catch {}
    },
    onMutate: (patch) => {
      const full = syncMicPatch(patch);
      qc.setQueryData(controlQuery.queryKey, (old) => (old ? { ...old, ...full } : old));
    },
    onError: (e) => {
      toast.error(`Control nahi badla: ${e.message}`);
      void qc.invalidateQueries({ queryKey: controlQuery.queryKey });
    },
  });

  const toggle = (f: Field) => update.mutate({ [f]: !(control as any)[f] } as Partial<ControlRow>);
  const actual = (s?: DeviceState) => (st && s ? DEVICE_LABEL[s] : snap.cscOnline ? undefined : "CSC Offline");

  // USB Mic / Laptop Mic ki halat — dono naam me se koi bhi dekho, ek hi jawab milega
  const usbMicOn = (control as any).csc_usb_mic ?? (control as any).mic_usb_on ?? true;
  const laptopMicOn = (control as any).csc_laptop_mic ?? (control as any).mic_laptop_on ?? false;
  // Dono ON dikhe to USB ko sahi maano — CSC bhi wahi karega
  const showUsb = usbMicOn;
  const showLaptop = usbMicOn && laptopMicOn ? false : laptopMicOn;

  return (
    <section className="rounded-lg border bg-card p-3 shadow-panel">
      <h3 className="mb-1 font-display text-lg font-bold tracking-wide text-primary">CSC CONTROL</h3>
      <div className="divide-y">
        <ToggleRow label="CSC Cam 1 (Laptop)" on={control.cam1_on} actual={actual(st?.cam1)} onToggle={() => toggle("cam1_on")} />
        <ToggleRow label="CSC Cam 2 (USB)" on={control.cam2_on} actual={actual(st?.cam2)} onToggle={() => toggle("cam2_on")} />
        {/* ✅ ECO FIX — CSC Office ke Mic — Sirf Admin ke paas Control, CSC par koi Option nahi */}
        <ToggleRow
          label="🔌 CSC Mic (USB) — Main Mic"
          on={showUsb}
          actual={actual(st?.mic)}
          onToggle={() => {
            const next = !showUsb;
            // USB + mic_usb_on dono ek saath, Laptop dono jagah OFF
            update.mutate({ csc_usb_mic: next, csc_laptop_mic: next ? false : showLaptop } as Partial<ControlRow>);
          }}
        />
        <ToggleRow
          label="💻 CSC Mic (Laptop) — Zaroorat pe"
          on={showLaptop}
          actual={actual(st?.mic)}
          onToggle={() => {
            const next = !showLaptop;
            // Laptop + mic_laptop_on dono ek saath, USB dono jagah OFF
            update.mutate({ csc_laptop_mic: next, csc_usb_mic: next ? false : showUsb } as Partial<ControlRow>);
          }}
        />
        {usbMicOn && laptopMicOn && (
          <p className="py-1 text-xs font-bold text-amber-700">⚠ Dono Mic ON hai — Eco aayega! Ek ko OFF karo.</p>
        )}
        {/* ✅ Purana Mic Button hataya — wahi Laptop Mic hai, alag Button se dobara jhagda hota tha */}
        <ToggleRow
          label="CSC Speaker"
          on={control.speaker_on}
          actual={st ? (st.speaker ? "ON Hai" : "Band Hai") : undefined}
          onToggle={() => toggle("speaker_on")}
        />
      </div>
      {st && st.cams.length > 0 && (
        <div className="mt-2 space-y-1.5 rounded-md bg-secondary/50 p-2">
          <p className="text-xs font-semibold text-muted-foreground">Camera Chuno ({st.cams.length} mile)</p>
          {(["cam1", "cam2"] as const).map((slot) => {
            const current = slot === "cam1" ? st.cam1Id : st.cam2Id;
            const other = slot === "cam1" ? st.cam2Id : st.cam1Id;
            return (
              <div key={slot} className="grid grid-cols-[3.5rem_1fr] items-center gap-2">
                <span className="text-sm font-semibold">{slot === "cam1" ? "CAM 1" : "CAM 2"}</span>
                <select
                  className="h-8 min-w-0 rounded-md border border-input bg-card px-1.5 text-xs"
                  value={current ?? ""}
                  aria-label={`${slot === "cam1" ? "CAM 1" : "CAM 2"} camera`}
                  onChange={(e) => {
                    const id = e.target.value || null;
                    const otherKey = slot === "cam1" ? "cam2_device" : "cam1_device";
                    update.mutate(
                      id && id === other
                        ? { [`${slot}_device`]: id, [otherKey]: current }
                        : { [`${slot}_device`]: id },
                    );
                  }}
                >
                  {!current && <option value="">— Camera nahi mila —</option>}
                  {st.cams.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
          {st.cams.length > 1 && (
            <Button
              size="sm"
              variant="outline"
              className="w-full"
              onClick={() => update.mutate({ cam1_device: st.cam2Id, cam2_device: st.cam1Id })}
            >
              <ArrowLeftRight /> CAM 1 ↔ CAM 2 Badlo
            </Button>
          )}
        </div>
      )}
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button variant="destructive" className="mt-2 w-full">
            <Power /> CSC System Restart
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>CSC Restart karein?</AlertDialogTitle>
            <AlertDialogDescription>
              CSC screen dobara load hogi aur camera / mic phir se chalu honge. Hang hone par yahi use karein.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Nahi</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                update.mutate({ restart_requested_at: new Date().toISOString() });
                toast.success("Restart bheja gaya — CSC 10 sec me wapas aayega");
              }}
            >
              Haan, Restart Karo
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <RestartStatus requestedAt={control.restart_requested_at} since={st?.since ?? null} online={snap.cscOnline} />
    </section>
  );
}

function RestartStatus({ requestedAt, since, online }: { requestedAt: string | null; since: string | null; online: boolean }) {
  if (!requestedAt) return null;
  const req = new Date(requestedAt).getTime();
  if (Date.now() - req > 10 * 60_000) return null;
  const done = online && since && new Date(since).getTime() > req;
  return (
    <p className={cn("mt-1.5 text-center text-xs font-semibold", done ? "text-success" : "text-accent-foreground")}>
      {done ? "✓ CSC Restart ho gaya — wapas LIVE" : online ? "Restart bheja gaya… CSC reload ho raha hai" : "CSC Restart ho raha hai… wapas aane ka intezaar"}
    </p>
  );
}

export function MyControlCard({ engine, snap }: { engine: AdminEngine; snap: AdminSnapshot }) {
  return (
    <section className="rounded-lg border bg-card p-3 shadow-panel">
      <h3 className="mb-2 font-display text-lg font-bold tracking-wide text-primary">MERA CONTROL</h3>
      <div className="grid grid-cols-2 gap-2">
        <Button variant={snap.micOn ? "on" : "off"} onClick={() => void engine.setMic(!snap.micOn)}>
          {snap.micOn ? <Mic /> : <MicOff />} {snap.micOn ? "Mera Mic ON" : "Mera Mic Band"}
        </Button>
        <Button variant={snap.camOn ? "on" : "off"} onClick={() => void engine.setCam(!snap.camOn)}>
          {snap.camOn ? <Camera /> : <CameraOff />} {snap.camOn ? "Camera ON Hai" : "Camera Band"}
        </Button>
        <Button variant={snap.speakerOn ? "on" : "off"} onClick={() => engine.setSpeaker(!snap.speakerOn)}>
          {snap.speakerOn ? <Volume2 /> : <VolumeX />} {snap.speakerOn ? "Speaker ON" : "Mera Speaker Band"}
        </Button>
        <Button
          variant={snap.listenOnly ? "saffron" : "outline"}
          onClick={() => void engine.setListenOnly(!snap.listenOnly)}
          className={cn(snap.listenOnly && "font-sans text-sm")}
        >
          <Ear /> Only Listen {snap.listenOnly ? "ON" : ""}
        </Button>
      </div>
      <div className="mt-2 space-y-2">
        <label className="block text-xs font-semibold">
          Mera Microphone (PC / USB)
          <select aria-label="Admin microphone" value={snap.micId} onChange={(e) => void engine.selectDevice("mic", e.target.value)} className="mt-1 h-8 w-full min-w-0 rounded-md border border-input bg-card px-2 text-xs">
            <option value="">System default</option>
            {snap.devices.mics.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Mic ${i + 1}`}</option>)}
          </select>
        </label>
        <div className="flex flex-wrap gap-1">
          {([false, true] as const).map((usb) => {
            const device = snap.devices.mics.find((d) => d.deviceId !== "default" && d.deviceId !== "communications" && /usb|logitech|external/i.test(d.label) === usb);
            const active = snap.micOn && /usb|logitech|external/i.test(snap.activeMic) === usb;
            return <Button key={String(usb)} size="sm" variant={active ? "on" : "off"} disabled={!device} onClick={async () => {
              if (active) { await engine.setMic(false); return; }
              if (!device) return;
              await engine.selectDevice("mic", device.deviceId);
              await engine.setMic(true);
            }}><Mic /> {usb ? "USB Mic" : "PC Mic"} {active ? "ON" : "OFF"}</Button>;
          })}
          <Button size="sm" variant="outline" disabled={!snap.micOn} onClick={() => engine.setMicMuted(!snap.micMuted)}>{snap.micMuted ? <MicOff /> : <Mic />} {snap.micMuted ? "Unmute" : "Mute"}</Button>
        </div>
        <p className="break-words text- text-muted-foreground">{snap.activeMic || "Mic Band"}</p>
        <label className="flex items-center gap-2 text-xs">Mic test <progress aria-label="Admin microphone level" value={snap.micLevel} max={100} className="h-2 min-w-0 flex-1 accent-primary" /><span className="w-8 text-right">{snap.micLevel}%</span></label>
        <label className="flex items-center gap-2 text-xs">CSC awaaz <progress aria-label="CSC audio level" value={snap.remoteLevel} max={100} className="h-2 min-w-0 flex-1 accent-primary" /><span className="w-8 text-right">{snap.remoteLevel}%</span></label>
        <label className="block text-xs font-semibold">
          Mera Camera (PC / USB)
          <select aria-label="Admin camera" value={snap.camId} onChange={(e) => void engine.selectDevice("cam", e.target.value)} className="mt-1 h-8 w-full min-w-0 rounded-md border border-input bg-card px-2 text-xs">
            <option value="">System default</option>
            {snap.devices.cams.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Camera ${i + 1}`}</option>)}
          </select>
        </label>
        <p className="break-words text- text-muted-foreground">{snap.activeCam || "Camera Band"}</p>
        {!snap.playbackOwner && <p className="text-xs text-warning-foreground">Awaaz doosre Admin tab mein hai; ya browser single-tab audio support nahi karta.</p>}
      </div>
      {!snap.speakerOn && (
        <p className="mt-2 text-xs text-muted-foreground">Aapko sunai nahi dega, par CSC ko aapki awaaz jaati rahegi.</p>
      )}
      {snap.deviceError && <p className="mt-2 text-xs font-semibold text-destructive">{snap.deviceError}</p>}
      {snap.myCam && (
        <div className="mt-2 h-28 w-40 overflow-hidden rounded-md border bg-stage">
          <VideoBox stream={snap.myCam} mirror />
        </div>
      )}
    </section>
  );
}