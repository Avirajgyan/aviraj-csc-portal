import { useState } from "react";
import { Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { CscSnapshot } from "@/lib/csc-engine";
import type { DevicePrefs } from "@/lib/rtc";

const selectCls = "h-9 w-full rounded-md border border-input bg-card px-2 text-sm";

export function DeviceSettings({ snap, onSave }: { snap: CscSnapshot; onSave: (p: DevicePrefs) => void }) {
  const [open, setOpen] = useState(false);
  const d = snap.devices;
  const [p, setP] = useState<DevicePrefs>({});

  const rows: { key: keyof DevicePrefs; label: string; list: MediaDeviceInfo[]; current?: string | undefined }[] = d
    ? [
        { key: "cam1", label: "CAM 1 (Laptop Camera)", list: d.cams, current: d.cam1?.deviceId },
        { key: "cam2", label: "CAM 2 (USB Camera)", list: d.cams, current: d.cam2?.deviceId },
        { key: "mic", label: "Laptop Mic", list: d.mics, current: d.mic?.deviceId },
        { key: "speaker", label: "Speaker (Admin ki awaaz)", list: d.outs, current: d.speaker?.deviceId },
      ]
    : [];

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setP({ ...snap.prefs });
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="Camera / Mic setting">
          <Settings />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Camera / Mic Setting</DialogTitle>
        </DialogHeader>
        {!d && <p className="text-sm text-muted-foreground">Device dhoondh rahe hain…</p>}
        <div className="space-y-3">
          {rows.map((r) => (
            <div key={r.key} className="grid grid-cols-[9rem_1fr] items-center gap-2">
              <label className="text-sm font-semibold">{r.label}</label>
              <select
                className={selectCls}
                value={p[r.key] ?? r.current ?? ""}
                onChange={(e) => setP({ ...p, [r.key]: e.target.value || undefined })}
              >
                <option value="">Auto</option>
                {r.list.map((dev, i) => (
                  <option key={dev.deviceId} value={dev.deviceId}>
                    {dev.label || `Device ${i + 1}`}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button
            variant="outline"
            onClick={() => {
              onSave({});
              setOpen(false);
            }}
          >
            Auto par Wapas
          </Button>
          <Button
            onClick={() => {
              onSave(p);
              setOpen(false);
            }}
          >
            Save Karo
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
