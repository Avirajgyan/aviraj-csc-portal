/** Shared, browser-safe rules; no device capture, signaling or customer data here. */
export function videoBudget(available: number | null, cameras: number, peers = 1) {
  if (cameras <= 0) return 0;
  const total = Math.max(0, (available ?? 2_500_000) * 0.8 - 128_000);
  return Math.round(Math.min(4_000_000, total / cameras / Math.max(1, peers)));
}

export function videoScale(bitrate: number, cpuLimited = false) {
  if (cpuLimited || bitrate < 350_000) return 4;
  if (bitrate < 800_000) return 2.25;
  if (bitrate < 2_000_000) return 1.5;
  return 1;
}

export function videoQuality(s: { flowing: boolean; w: number; h: number; fps: number; loss: number; jitterMs: number } | null | undefined): "HD" | "GOOD" | "LOW" | "—" {
  if (!s?.flowing) return "—";
  if (s.w >= 1280 && s.h >= 720 && s.fps >= 25 && s.loss <= 2 && s.jitterMs <= 50) return "HD";
  if (s.w >= 640 && s.h >= 360 && s.fps >= 15 && s.loss <= 5 && s.jitterMs <= 100) return "GOOD";
  return "LOW";
}

export function shouldRecoverFreeze(hidden: boolean, slot: string, stuckMs: number) {
  // Audio packets can stop during silence (DTX); silence is not a failed call.
  return !hidden && slot !== "mic" && stuckMs >= 10_000;
}

export function mobileSlotWanted(slot: string, configured: boolean, lowPower: boolean, micOverride: boolean | null) {
  if (slot === "mic" && micOverride !== null) return micOverride;
  return configured && !lowPower;
}

// --- NAYA: Awaaz Instant ke liye — Purane function ko haath nahi lagaya, alag se add kiya ---

// Mic ke liye best setting — Late Awaaz ka sabse bada ilaaj
export function micConstraints(): MediaTrackConstraints {
  return {
    echoCancellation: true,
    noiseSuppression: false, // Yehi sabse zyada late karta hai — BAND
    autoGainControl: false, // Ye bhi late karta hai — BAND
    channelCount: 1, // Mono — Stereo se aadha time
    latency: 0,
    sampleRate: 48000,
  };
}

// Camera ke liye halki setting — Video halka hoga to Awaaz fast jayegi
export function cameraConstraints(): MediaTrackConstraints {
  return {
    width: { ideal: 640 }, // 1280 mat rakho
    height: { ideal: 360 },
    frameRate: { ideal: 15 }, // 30 mat rakho — 15 kaafi hai baat karne ke liye
  };
}