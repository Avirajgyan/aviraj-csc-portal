import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminEngine, type AdminSnapshot } from "./admin-engine";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  channel: () => { const ch = { on: () => ch, subscribe: () => ch, track: vi.fn(), send: vi.fn(), presenceState: () => ({}) }; return ch; },
  removeChannel: vi.fn(), auth: { getSession: vi.fn() },
} }));

function track(id: string) {
  return { id, label: id, readyState: "live", enabled: true, getSettings: () => ({ deviceId: id }), stop: vi.fn(), onended: null };
}
type Inside = {
  pc: RTCPeerConnection | null; micSender: RTCRtpSender | null;
  snap: AdminSnapshot; micTrack: MediaStreamTrack | null;
  statPrev: Map<string, unknown>; connectedAt: number; lastFreezeFix: number; visibleAt: number;
  sample: () => Promise<void>; onVisible: () => void;
};
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Admin background handling with the real engine", () => {
  it("keeps a hidden stalled call, clears old statistics on return, and gives recovery a fresh grace period", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(200_000);
    const engine = new AdminEngine();
    const inside = engine as unknown as Inside;
    const close = vi.fn();
    const report = new Map([["in", { id: "in", type: "inbound-rtp", trackIdentifier: "cam1", framesDecoded: 100, bytesReceived: 10000, packetsReceived: 100, packetsLost: 0 }]]);
    inside.pc = { getTransceivers: () => [{ receiver: { track: { id: "cam1" } } }], getStats: async () => report, connectionState: "connected", iceConnectionState: "connected", close } as unknown as RTCPeerConnection;
    inside.snap = { ...engine.getSnapshot(), cscOnline: true, conn: "connected", cscStatus: { cam1: "live" } as AdminSnapshot["cscStatus"] };
    inside.connectedAt = 100_000;
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    await inside.sample();
    vi.setSystemTime(260_000);
    await inside.sample();
    expect(close).not.toHaveBeenCalled();
    expect(inside.statPrev.size).toBe(1);
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    inside.onVisible();
    expect(inside.statPrev.size).toBe(0);
    await Promise.resolve();
    vi.setSystemTime(269_000);
    await inside.sample();
    expect(close).not.toHaveBeenCalled();
    expect(engine.getSnapshot().flow.cam1).toBe(false);
    inside.pc = null;
  });
});

describe("safe independent Admin mic switching", () => {
  it("uses replaceTrack; an OFF request wins over a late permission response without dropping video", async () => {
    const engine = new AdminEngine();
    const inside = engine as unknown as Inside;
    const mic = track("usb");
    let resolve: ((value: unknown) => void) | undefined;
    const getUserMedia = vi.fn(() => new Promise((r) => { resolve = r; }));
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia, enumerateDevices: async () => [] } });
    const replace = vi.fn(async () => {});
    inside.micSender = { replaceTrack: replace, getParameters: () => ({ encodings: [] }) } as unknown as RTCRtpSender;
    const pc = { close: vi.fn() };
    inside.pc = pc as unknown as RTCPeerConnection;
    const pending = engine.setMic(true);
    await engine.setMic(false);
    resolve?.({ getAudioTracks: () => [mic] });
    await pending;
    expect(replace).toHaveBeenCalledWith(null);
    expect(replace).not.toHaveBeenCalledWith(mic);
    expect(mic.stop).toHaveBeenCalledOnce();
    expect(engine.getSnapshot().micOn).toBe(false);
    expect(inside.pc).toBe(pc);
    expect(pc.close).not.toHaveBeenCalled();
  });
  it("mute/unmute only changes the audio track, preserving camera and peer", () => {
    const engine = new AdminEngine();
    const inside = engine as unknown as Inside;
    const mic = track("builtin");
    inside.micTrack = mic as unknown as MediaStreamTrack;
    engine.setMicMuted(true);
    expect(mic.enabled).toBe(false);
    engine.setMicMuted(false);
    expect(mic.enabled).toBe(true);
    expect(mic.stop).not.toHaveBeenCalled();
  });
});