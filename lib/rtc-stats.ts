/** WebRTC getStats() parsing for the admin diagnostics panel and frozen-video detection. */
import type { LimitReason } from "./rtc";

export type StreamStat = {
  kbps: number;
  fps: number;
  w: number;
  h: number;
  /** Packet loss % over the last sample. */
  loss: number;
  jitterMs: number;
  dropped: number;
  freezes: number;
  flowing: boolean;
  /** How long no new frames/bytes have arrived. */
  stuckMs: number;
};

export type AdminDiag = {
  pcState: string;
  iceState: string;
  /** e.g. "host → srflx" — "relay" means a TURN server is in use. */
  route: string;
  rttMs: number | null;
  outKbps: number | null;
  cam1: StreamStat | null;
  cam2: StreamStat | null;
  mic: StreamStat | null;
  attempts: number;
  lastConnectMs: number | null;
  cscLimit: { cam1: LimitReason; cam2: LimitReason } | null;
  hint: string;
  /** TURN relay availability: "on" (credentials loaded), "off" (not configured / failed). */
  turn: "on" | "off";
};

export type StatPrev = { bytes: number; units: number; lost: number; recv: number; t: number; lastMove: number };

export const emptyDiag = (): AdminDiag => ({
  pcState: "none",
  iceState: "none",
  route: "—",
  rttMs: null,
  outKbps: null,
  cam1: null,
  cam2: null,
  mic: null,
  attempts: 0,
  lastConnectMs: null,
  cscLimit: null,
  hint: "",
  turn: "off",
});

type Raw = Record<string, unknown> & { type: string; id: string };
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

export function readStats(
  rep: RTCStatsReport,
  ids: { cam1: string; cam2: string; mic: string },
  prev: Map<string, StatPrev>,
  now: number,
): Pick<AdminDiag, "route" | "rttMs" | "outKbps" | "cam1" | "cam2" | "mic"> {
  const byId = new Map<string, Raw>();
  rep.forEach((s: Raw) => byId.set(s.id, s));
  let pair: Raw | undefined;
  const inbound: Partial<Record<"cam1" | "cam2" | "mic", Raw>> = {};
  byId.forEach((s) => {
    if (s.type === "transport" && typeof s["selectedCandidatePairId"] === "string")
      pair = byId.get(s["selectedCandidatePairId"]);
    if (s.type === "inbound-rtp") {
      for (const k of ["cam1", "cam2", "mic"] as const) if (s["trackIdentifier"] === ids[k]) inbound[k] = s;
    }
  });
  if (!pair) byId.forEach((s) => s.type === "candidate-pair" && s["nominated"] && s["state"] === "succeeded" && (pair = s));

  const cand = (id: unknown) => (typeof id === "string" ? String(byId.get(id)?.["candidateType"] ?? "?") : "?");
  const route = pair ? `${cand(pair["localCandidateId"])} → ${cand(pair["remoteCandidateId"])}` : "—";
  const rtt = pair && typeof pair["currentRoundTripTime"] === "number" ? Math.round(num(pair["currentRoundTripTime"]) * 1000) : null;
  const out = pair && typeof pair["availableOutgoingBitrate"] === "number" ? Math.round(num(pair["availableOutgoingBitrate"]) / 1000) : null;

  const one = (k: "cam1" | "cam2" | "mic"): StreamStat | null => {
    const s = inbound[k];
    if (!s) return null;
    const video = k !== "mic";
    const bytes = num(s["bytesReceived"]);
    const units = video ? num(s["framesDecoded"]) : num(s["packetsReceived"]);
    const lost = Math.max(0, num(s["packetsLost"]));
    const recv = num(s["packetsReceived"]);
    const p = prev.get(k);
    const moved = !p || units > p.units;
    const lastMove = moved ? now : p.lastMove;
    prev.set(k, { bytes, units, lost, recv, t: now, lastMove });
    if (!p) return { kbps: 0, fps: 0, w: 0, h: 0, loss: 0, jitterMs: 0, dropped: 0, freezes: 0, flowing: false, stuckMs: 0 };
    const dt = Math.max(0.001, (now - p.t) / 1000);
    const dLost = lost - p.lost;
    const dRecv = recv - p.recv;
    return {
      kbps: Math.round(((bytes - p.bytes) * 8) / 1000 / dt),
      fps: video ? Math.round((units - p.units) / dt) : 0,
      w: num(s["frameWidth"]),
      h: num(s["frameHeight"]),
      loss: dLost + dRecv > 0 ? Math.round((dLost / (dLost + dRecv)) * 1000) / 10 : 0,
      jitterMs: Math.round(num(s["jitter"]) * 1000),
      dropped: num(s["framesDropped"]),
      freezes: num(s["freezeCount"]),
      flowing: units > p.units,
      stuckMs: now - lastMove,
    };
  };
  return { route, rttMs: rtt, outKbps: out, cam1: one("cam1"), cam2: one("cam2"), mic: one("mic") };
}

/** Plain-language guess at the cause of poor quality (Hinglish). */
export function diagnose(d: AdminDiag): string {
  if (d.pcState === "none") return "Call shuru nahi hui";
  if (d.pcState !== "connected") return d.attempts > 2
      ? d.turn === "on"
        ? "Jud nahi pa raha — dono taraf internet check karo"
        : "Jud nahi pa raha — ye network free STUN/direct connection rok raha hai; iska hal sirf TURN relay hai (paid, band rakha gaya)"
      : "Jud raha hai…";
  const lim = d.cscLimit;
  if (lim && (lim.cam1 === "cpu" || lim.cam2 === "cpu")) return "CSC laptop ka CPU bhara hua — video quality apne aap kam ho rahi hai";
  if (lim && (lim.cam1 === "bandwidth" || lim.cam2 === "bandwidth")) return "CSC ka upload internet slow — resolution apne aap kam ho rahi hai";
  const vids = [d.cam1, d.cam2].filter((v): v is StreamStat => !!v && v.flowing);
  if (vids.some((v) => v.loss > 5) || (d.mic?.loss ?? 0) > 5) return "Packet loss zyada — internet kamzor hai";
  if ((d.rttMs ?? 0) > 500) return "Network delay zyada (RTT > 500 ms)";
  if (vids.some((v) => v.fps > 0 && v.fps < 12)) return "FPS kam — camera / roshni ya admin phone slow";
  if (d.route.includes("relay")) return "TURN relay se jud raha hai (video thodi halki rakhi gayi hai)";
  return "Sab theek";
}
