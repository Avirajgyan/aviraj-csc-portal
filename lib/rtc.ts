/**
 * Shared WebRTC + signaling contract between /csc and /admin.
 *
 * Admin is always the offerer and creates transceivers in this fixed order, so both sides
 * know which m-line carries what without extra negotiation:
 *   0 video  CSC -> Admin  (CAM 1, laptop)
 *   1 video  CSC -> Admin  (CAM 2, USB)
 *   2 audio  CSC -> Admin  (laptop built-in mic — the only CSC mic)
 *   3 audio  Admin -> CSC  (admin mic)
 *   4 video  Admin -> CSC  (admin camera)
 */
export const SIGNAL_CHANNEL = "csc-live-v1";

export const TX = { cam1: 0, cam2: 1, mic: 2, adminMic: 3, adminCam: 4 } as const;

/** Transceiver at a fixed index (see order above); throws if the offer is malformed. */
export function txAt(pc: RTCPeerConnection, i: number): RTCRtpTransceiver {
  const t = pc.getTransceivers()[i];
  if (!t) throw new Error(`missing transceiver ${i}`);
  return t;
}

export const ICE_SERVERS: RTCIceServer[] = [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
  { urls: "stun:global.stun.twilio.com:3478" },
];

// Awaaz Instant ke liye — Noise + Gain BAND, yehi sabse zyada late karte the
export const AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: false,
  autoGainControl: false,
  channelCount: 1,
  latency: 0,
  sampleRate: 48000,
};

/** CSC cameras: 640x360 @ 15fps — Video halka hoga to Awaaz ko rasta milega, Phone Call jaisi lagegi. */
export const CAM_CONSTRAINTS: MediaTrackConstraints = {
  width: { ideal: 640 },
  height: { ideal: 360 },
  frameRate: { ideal: 15, max: 15 },
};
/** Upper bitrate per CSC camera; WebRTC congestion control adapts below this to the real network. */
export const CAM_MAX_BITRATE = 1_500_000;
export const ADMIN_CAM_MAX_BITRATE = 1_000_000;
/** Lower cap per CSC camera while the call goes through the paid TURN relay (keeps usage in the free allowance). */
export const RELAY_CAM_MAX_BITRATE = 500_000;
/** CSC Mic ke liye pakka bitrate — Awaaz ko hamesha itna rasta milega */
export const CSC_MIC_MAX_BITRATE = 128_000;
export const ADMIN_MIC_MAX_BITRATE = 128_000;

/** Accept only well-formed ICE server entries received over signaling. */
export function sanitizeIce(list: unknown): RTCIceServer[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((s): s is RTCIceServer => !!s && typeof s === "object" && "urls" in s)
    .map((s) => ({
      urls: (Array.isArray(s.urls) ? s.urls : [s.urls]).filter(
        (u): u is string => typeof u === "string" && /^(stun|turn|turns):/.test(u),
      ),
      ...(typeof s.username === "string" ? { username: s.username } : {}),
      ...(typeof s.credential === "string" ? { credential: s.credential } : {}),
    }))
    .filter((s) => s.urls.length > 0)
    .slice(0, 6);
}

/**
 * Cap a video sender's bitrate and let it degrade smoothly (lower resolution/fps) instead of freezing.
 * Call after the local description is set so the encoding exists.
 */
export async function capVideoSender(sender: RTCRtpSender, maxBitrate: number, scale = 1.5) {
  try {
    const p = sender.getParameters();
    const enc = p.encodings?.[0];
    if (!enc) return;
    enc.maxBitrate = Math.max(10_000, maxBitrate);
    enc.active = maxBitrate > 0;
    enc.scaleResolutionDownBy = scale;
    enc.priority = "low";
    (enc as RTCRtpEncodingParameters & { networkPriority?: string }).networkPriority = "low";
    enc.maxFramerate = 15;
    (p as RTCRtpSendParameters & { degradationPreference?: string }).degradationPreference = "maintain-framerate";
    await sender.setParameters(p);
  } catch {
    /* older browsers: defaults still adapt */
  }
}

/** CSC / Admin Mic ko sabse zyada Priority — Awaaz late ka asli ilaaj yahi hai */
export async function capAudioSender(sender: RTCRtpSender, maxBitrate = 128_000) {
  try {
    const p = sender.getParameters();
    const enc = p.encodings?.[0];
    if (!enc) return;
    enc.maxBitrate = maxBitrate;
    enc.active = true;
    enc.priority = "high";
    (enc as RTCRtpEncodingParameters & { networkPriority?: string }).networkPriority = "high";
    await sender.setParameters(p);
  } catch {
    /* ignore */
  }
}

/** Why the CSC encoder is lowering quality (from outbound-rtp qualityLimitationReason). */
export async function prioritizeAudio(sender: RTCRtpSender) {
  // Purana naam waisa hi rakha, andar se naya wala kaam karega
  await capAudioSender(sender, 128_000);
}

/** Admin side pe Awaaz sunne ka delay kam karo — Jitter Buffer chhota karo */
export async function setLowLatencyPlayout(receiver: RTCRtpReceiver) {
  try {
    const r = receiver as unknown as { playoutDelayHint?: number; jitterBufferTarget?: number };
    // Chrome me ye 2 setting Awaaz ko 200-400ms fast kar deti hain
    if ("playoutDelayHint" in r) r.playoutDelayHint = 0;
    if ("jitterBufferTarget" in r) r.jitterBufferTarget = 20;
  } catch {
    /* ignore */
  }
}

export type LimitReason = "none" | "cpu" | "bandwidth" | "other";

export type CscStatus = {
  role: "csc";
  cam1: DeviceState;
  cam2: DeviceState;
  mic: DeviceState;
  speaker: boolean;
  since: string;
  cams: { id: string; label: string }[];
  cam1Id: string | null;
  cam2Id: string | null;
  lowPower?: boolean;
  mobile?: boolean;
  micMuted?: boolean;
  limit?: { cam1: LimitReason; cam2: LimitReason } | undefined;
};

export type DeviceState = "live" | "off" | "starting" | "error";

export type Signal =
  | {
      type: "offer";
      from: string;
      to: "csc";
      sid: string;
      token: string;
      sdp: RTCSessionDescriptionInit;
      /** TURN relay servers (short-lived credentials) the CSC should also use for this call. */
      ice?: RTCIceServer[] | undefined;
    }
  | { type: "reception"; from: string; to: "csc"; sid: string; cam1: boolean; cam2: boolean; mic: boolean }
  | { type: "answer"; from: "csc"; to: string; sid: string; sdp: RTCSessionDescriptionInit }
  | { type: "ice"; from: string; to: string; sid: string; candidate: RTCIceCandidateInit }
  | { type: "hangup"; from: string; to: string }
  | { type: "reject"; from: "csc"; to: string; reason: string }
  | { type: "csc-ready"; from: "csc" }
  /** CSC asks the admin to redo the call (e.g. admin audio/video stopped arriving at the CSC). */
  | { type: "restart"; from: "csc"; to: string; reason: string };

/** Verify that an access token belongs to the admin (used by the CSC before answering). */
export async function verifyAdminToken(token: string): Promise<boolean> {
  const url = import.meta.env["VITE_SUPABASE_URL"] as string;
  const key = import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] as string;
  try {
    const res = await fetch(`${url}/rest/v1/rpc/am_i_admin`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: "{}",
    });
    if (!res.ok) return false;
    return (await res.json()) === true;
  } catch {
    return false;
  }
}

// ---------- CSC device selection ----------

export type DevicePrefs = {
  cam1?: string | undefined;
  cam2?: string | undefined;
  mic?: string | undefined;
  speaker?: string | undefined;
};

const PREFS_KEY = "ags-csc-devices";

export function loadDevicePrefs(): DevicePrefs {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") as DevicePrefs;
  } catch {
    return {};
  }
}

export function saveDevicePrefs(p: DevicePrefs) {
  localStorage.setItem(PREFS_KEY, JSON.stringify(p));
}

const USB_RE = /usb|logitech|external|c270|c310|c920|c922|webcam c/i;
const BUILTIN_RE = /integrated|built-?in|internal|facetime|truevision|easycamera|user facing|laptop|realtek|microphone array|mic array/i;

function exists(list: MediaDeviceInfo[], id?: string) {
  return id ? list.find((d) => d.deviceId === id) : undefined;
}

/** Pick CAM1 (laptop), CAM2 (USB), laptop mic and laptop speaker. Saved prefs win. */
export function pickDevices(devices: MediaDeviceInfo[], prefs: DevicePrefs) {
  const real = (d: MediaDeviceInfo) => d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications";
  const cams = devices.filter((d) => d.kind === "videoinput" && d.deviceId);
  const mics = devices.filter((d) => d.kind === "audioinput" && real(d));
  const outs = devices.filter((d) => d.kind === "audiooutput" && real(d));

  const cam1 =
    exists(cams, prefs.cam1) ??
    cams.find((c) => BUILTIN_RE.test(c.label) && !USB_RE.test(c.label)) ??
    cams.find((c) => !USB_RE.test(c.label)) ??
    cams[0];
  const cam2 =
    (prefs.cam2 !== cam1?.deviceId ? exists(cams, prefs.cam2) : undefined) ??
    cams.find((c) => c.deviceId !== cam1?.deviceId && USB_RE.test(c.label)) ??
    cams.find((c) => c.deviceId !== cam1?.deviceId);

  // Only the laptop built-in mic is used (never a webcam's mic).
  const mic =
    exists(mics, prefs.mic) ??
    mics.find((m) => BUILTIN_RE.test(m.label) && !USB_RE.test(m.label)) ??
    mics.find((m) => !USB_RE.test(m.label) && !(cam2 && m.groupId && m.groupId === cam2.groupId)) ??
    mics[0];

  const speaker =
    exists(outs, prefs.speaker) ??
    outs.find((o) => BUILTIN_RE.test(o.label) || /speaker/i.test(o.label)) ??
    undefined;

  return { cams, mics, outs, cam1, cam2, mic, speaker };
}