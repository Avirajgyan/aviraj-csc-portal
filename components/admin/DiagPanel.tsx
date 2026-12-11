import type { AdminDiag, ConnState } from "@/lib/admin-engine";
import type { StreamStat } from "@/lib/rtc-stats";

function Stream({ label, s, video }: { label: string; s: StreamStat | null; video: boolean }) {
  if (!s) return <p className="text-muted-foreground">{label}: —</p>;
  return (
    <p>
      <b>{label}:</b> {s.flowing ? "✓ aa raha" : "✗ ruka"} · {s.kbps} kbps
      {video && ` · ${s.w}×${s.h} @ ${s.fps} fps · dropped ${s.dropped} · freeze ${s.freezes}`} · loss {s.loss}% · jitter{" "}
      {s.jitterMs} ms
    </p>
  );
}

/** Developer diagnostics for the live call (toggle from the admin header). */
export function DiagPanel({ diag, conn }: { diag: AdminDiag; conn: ConnState }) {
  return (
    <div className="mx-3 mt-3 space-y-0.5 rounded-lg border bg-card p-3 font-mono text-[11px] leading-relaxed shadow-panel">
      <p className="font-sans text-sm font-bold">
        Jaanch: <span className="text-primary">{diag.hint || "—"}</span>
      </p>
      <p>
        status {conn} · webrtc {diag.pcState} · ice {diag.iceState} · route {diag.route} · TURN {diag.turn}
      </p>
      <p>
        RTT {diag.rttMs ?? "—"} ms · upload estimate {diag.outKbps ?? "—"} kbps · retry {diag.attempts} · last connect{" "}
        {diag.lastConnectMs != null ? `${diag.lastConnectMs} ms` : "—"}
      </p>
      <p>
        CSC encoder limit: CAM1 {diag.cscLimit?.cam1 ?? "—"} · CAM2 {diag.cscLimit?.cam2 ?? "—"}
      </p>
      <Stream label="CAM 1" s={diag.cam1} video />
      <Stream label="CAM 2" s={diag.cam2} video />
      <Stream label="CSC Mic" s={diag.mic} video={false} />
    </div>
  );
}
