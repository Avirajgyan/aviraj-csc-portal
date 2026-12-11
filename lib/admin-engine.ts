import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import {
  ADMIN_CAM_MAX_BITRATE,
  ADMIN_MIC_MAX_BITRATE,
  CAM_CONSTRAINTS,
  capAudioSender,
  capVideoSender,
  prioritizeAudio,
  setLowLatencyPlayout,
  AUDIO_CONSTRAINTS,
  ICE_SERVERS,
  SIGNAL_CHANNEL,
  type CscStatus,
  type Signal,
} from "./rtc";
import { diagnose, emptyDiag, readStats, type AdminDiag, type StatPrev } from "./rtc-stats";

import { AudioMeter, PlaybackOwner } from "./audio-tools";
import { shouldRecoverFreeze } from "./media-policy";

export type { AdminDiag } from "./rtc-stats";

// Tuned for "connected within 5 s": a lost offer is retried after 3 s, stuck ICE after 8 s.
const ANSWER_TIMEOUT_MS = 3000;
const CONNECT_TIMEOUT_MS = 8000;
const DISCONNECT_GRACE_MS = 4000;
const FREEZE_MS = 10_000;
const HEALTH_MS = 5000;

export type ConnState = "waiting" | "connecting" | "connected" | "reconnecting" | "rejected" | "offline";

export type AdminSnapshot = {
  cscOnline: boolean;
  cscStatus: CscStatus | null;
  conn: ConnState;
  cam1: MediaStream | null;
  cam2: MediaStream | null;
  myCam: MediaStream | null;
  micOn: boolean;
  camOn: boolean;
  speakerOn: boolean;
  listenOnly: boolean;
  audioBlocked: boolean;
  online: boolean;
  deviceError: string | null;
  /** Media actually arriving (frames decoded / audio bytes) — LIVE is shown only when true. */
  flow: { cam1: boolean; cam2: boolean; mic: boolean };
  diag: AdminDiag;
  playbackOwner: boolean;
  micMuted: boolean;
  micLevel: number;
  remoteLevel: number;
  devices: { mics: MediaDeviceInfo[]; cams: MediaDeviceInfo[] };
  micId: string;
  camId: string;
  activeMic: string;
  activeCam: string;
  connectedAt: number | null;
  lastConnectedAt: number | null;
  duration: number;
  history: { at: number; reason: string }[];
  /** ✅ Sirf Admin me CSC ki awaaz Mute hai ya nahi — Customer Live par ON hota hai */
  cscMuted: boolean;
};

type WakeLockSentinelLike = { release: () => Promise<void> };

export class AdminEngine {
  readonly id = `admin-${crypto.randomUUID().slice(0, 8)}`;
  private pc: RTCPeerConnection | null = null;
  private micSender: RTCRtpSender | null = null;
  private camSender: RTCRtpSender | null = null;
  private sid = "";
  private lastConnect = 0;
  private remoteSet = false;
  private pendingIce: RTCIceCandidateInit[] = [];
  private channel: RealtimeChannel | null = null;
  private listeners = new Set<() => void>();
  private audios: HTMLAudioElement[] = [];
  private micTrack: MediaStreamTrack | null = null;
  private camTrack: MediaStreamTrack | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private answerTimer: ReturnType<typeof setTimeout> | null = null;
  private wakeLock: WakeLockSentinelLike | null = null;
  private offlineTimer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;
  private gen = 0;
  private failures = 0;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private statPrev = new Map<string, StatPrev>();
  private connectStartedAt = 0;
  private connectedAt = 0;
  private lastFreezeFix = 0;
  private healthTimer: ReturnType<typeof setInterval> | null = null;
  private channelBad = 0;
  private owner = new PlaybackOwner((owns) => {
    this.set({ playbackOwner: owns });
    this.syncPlayback();
  });
  private meter = new AudioMeter();
  private meterTimer: ReturnType<typeof setInterval> | null = null;
  private micGen = 0;
  private camGen = 0;
  private visibleAt = 0;
  private cscBoot = "";
  // ✅ Sirf Admin me CSC ki awaaz Mute — CSC Office me kuch band nahi hoga
  private cscMuted = false;
  private snap: AdminSnapshot = {
    cscOnline: false,
    cscStatus: null,
    conn: "waiting",
    cam1: null,
    cam2: null,
    myCam: null,
    micOn: false,
    camOn: false,
    speakerOn: true,
    listenOnly: false,
    audioBlocked: false,
    online: true,
    deviceError: null,
    flow: { cam1: false, cam2: false, mic: false },
    diag: emptyDiag(),
    playbackOwner: false, micMuted: false, micLevel: 0, remoteLevel: 0,
    devices: { mics: [], cams: [] }, micId: "", camId: "", activeMic: "", activeCam: "",
    connectedAt: null, lastConnectedAt: null, duration: 0, history: [],
    cscMuted: false,
  };

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = () => this.snap;
  private set(patch: Partial<AdminSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    this.listeners.forEach((l) => l());
  }

  start() {
    let prefs = { micId: "", camId: "" };
    try { prefs = JSON.parse(localStorage.getItem("ags-admin-devices") ?? "{}"); } catch { /* defaults */ }
    this.set({ online: navigator.onLine, micId: prefs.micId || "", camId: prefs.camId || "" });
    this.owner.start();
    void this.refreshDevices();
    navigator.mediaDevices?.addEventListener("devicechange", this.onDeviceChange);
    this.meterTimer = setInterval(() => {
      this.set({ micLevel: this.snap.micMuted ? 0 : this.meter.level(), duration: this.snap.connectedAt ? Math.floor((Date.now() - this.snap.connectedAt) / 1000) : 0 });
    }, 250);
    window.addEventListener("online", this.onOnline);
    window.addEventListener("offline", this.onOffline);
    document.addEventListener("visibilitychange", this.onVisible);
    window.addEventListener("pagehide", this.onPageHide);
    document.addEventListener("pointerdown", this.onGesture, true);
    document.addEventListener("keydown", this.onGesture, true);
    this.statsTimer = setInterval(() => void this.sample(), 2000);
    this.healthTimer = setInterval(() => this.health(), HEALTH_MS);
    const conn = (navigator as unknown as { connection?: EventTarget & { type?: string } }).connection;
    this.netType = conn?.type;
    conn?.addEventListener("change", this.onNetChange);
    void this.requestWakeLock();
    if ("mediaSession" in navigator && typeof MediaMetadata !== "undefined") {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: "CSC Live",
        artist: "Aviraj Gyan Setu",
      });
    }
    this.joinSignal();
  }

  destroy() {
    this.destroyed = true;
    window.removeEventListener("online", this.onOnline);
    window.removeEventListener("offline", this.onOffline);
    document.removeEventListener("visibilitychange", this.onVisible);
    window.removeEventListener("pagehide", this.onPageHide);
    document.removeEventListener("pointerdown", this.onGesture, true);
    document.removeEventListener("keydown", this.onGesture, true);
    if (this.statsTimer) clearInterval(this.statsTimer);
    if (this.healthTimer) clearInterval(this.healthTimer);
    (navigator as unknown as { connection?: EventTarget }).connection?.removeEventListener("change", this.onNetChange);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.offlineTimer) clearTimeout(this.offlineTimer);
    if (this.meterTimer) clearInterval(this.meterTimer);
    navigator.mediaDevices?.removeEventListener("devicechange", this.onDeviceChange);
    this.micGen++;
    this.camGen++;
    this.owner.stop();
    this.meter.stop();
    this.onPageHide();
    this.micTrack?.stop();
    this.camTrack?.stop();
    void this.wakeLock?.release().catch(() => {});
    if (this.channel) supabase.removeChannel(this.channel);
  }

  private onOnline = () => {
    this.set({ online: true });
    this.channelBad = 2;
    this.health();
    this.lastConnect = 0;
    this.scheduleReconnect(500, "Internet wapas aaya");
  };
  private onOffline = () => {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.closePc();
    this.set({ online: false, conn: "offline" });
  };
  /** Wi-Fi <-> mobile data switch: the old network path is dead, start a fresh call right away. */
  private netType: string | undefined = undefined;
  private onNetChange = () => {
    if (!navigator.onLine || this.destroyed) return;
    const type = (navigator as unknown as { connection?: { type?: string } }).connection?.type;
    const switched = type !== undefined && this.netType !== undefined && type !== this.netType;
    this.netType = type;
    if (!switched && this.snap.conn === "connected") return;
    setTimeout(() => {
      if (this.destroyed || !this.snap.cscOnline) return;
      this.lastConnect = 0;
      this.scheduleReconnect(0, "Network badla");
    }, 1500);
  };
  private onGesture = () => {
    this.meter.resume();
    if (this.snap.audioBlocked) this.unlockAudio();
  };
  private onVisible = () => {
    if (document.visibilityState === "visible") {
      this.statPrev.clear();
      this.visibleAt = Date.now();
      this.set({ flow: { cam1: false, cam2: false, mic: false } });
      void this.requestWakeLock();
      this.syncPlayback();
      void this.sample();
      this.health();
      if (this.snap.cscOnline && this.snap.conn !== "connected" && this.snap.conn !== "connecting") void this.connect();
    }
  };
  private onPageHide = () => {
    this.send({ type: "hangup", from: this.id, to: "csc" });
    this.closePc();
  };

  private async requestWakeLock() {
    try {
      const wl = (navigator as unknown as { wakeLock?: { request: (t: "screen") => Promise<WakeLockSentinelLike> } }).wakeLock;
      if (wl && !this.wakeLock && !document.hidden) {
        this.wakeLock = await wl.request("screen");
        const sentinel = this.wakeLock as WakeLockSentinelLike & { addEventListener?: (event: string, fn: () => void) => void };
        sentinel.addEventListener?.("release", () => { this.wakeLock = null; });
      }
    } catch {
      /* not allowed — fine */
    }
  }

  // ---------- health (every 5 s) ----------

  private health() {
    if (this.destroyed || !this.snap.online) return;
    const st = (this.channel as unknown as { state?: string } | null)?.state;
    if (this.channel && st !== "joined" && st !== "joining") this.channelBad++;
    else this.channelBad = 0;
    if (this.channelBad >= 2 && this.channel) {
      this.channelBad = 0;
      const old = this.channel;
      this.channel = null;
      supabase.removeChannel(old);
      this.joinSignal();
    }
    if (
      this.snap.cscOnline &&
      this.snap.online &&
      !this.pc &&
      !this.reconnectTimer &&
      this.snap.conn !== "rejected" &&
      performance.now() - this.connectStartedAt > CONNECT_TIMEOUT_MS
    )
      void this.connect();
  }

  // ---------- signaling ----------

  private joinSignal() {
    const ch = supabase.channel(SIGNAL_CHANNEL, {
      config: { broadcast: { self: false }, presence: { key: this.id } },
    });
    this.channel = ch;
    ch.on("broadcast", { event: "signal" }, ({ payload }) => void this.onSignal(payload as Signal));
    ch.on("presence", { event: "sync" }, () => this.onPresence());
    ch.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        this.pushPresence();
      } else if ((status === "CHANNEL_ERROR" || status === "TIMED_OUT") && !this.destroyed) {
        setTimeout(() => {
          if (this.destroyed || this.channel !== ch) return;
          supabase.removeChannel(ch);
          this.joinSignal();
        }, 3000);
      }
    });
  }

  private send(sig: Signal) {
    void this.channel?.send({ type: "broadcast", event: "signal", payload: sig });
  }

  private pushPresence() {
    void this.channel?.track({ role: "admin", camOn: this.snap.camOn, micOn: this.snap.micOn && !this.snap.micMuted });
  }

  private onPresence() {
    if (!this.channel) return;
    const state = this.channel.presenceState<CscStatus>();
    const csc = (state["csc"] ?? [])[0] as CscStatus | undefined;
    const wasOnline = this.snap.cscOnline;
    if (csc) {
      if (this.offlineTimer) clearTimeout(this.offlineTimer);
      this.offlineTimer = null;
      this.set({ cscOnline: true, cscStatus: csc });
      if (!wasOnline || this.cscBoot !== csc.since) {
        this.cscBoot = csc.since;
        this.lastConnect = 0;
        void this.connect();
        if (!wasOnline && typeof Notification !== "undefined" && Notification.permission === "granted") {
          try { new Notification("CSC Online", { body: "CSC call jud rahi hai", tag: "csc-online" }); } catch { /* unsupported */ }
        }
      }
    } else if (wasOnline && !this.offlineTimer) {
      this.offlineTimer = setTimeout(() => {
        this.offlineTimer = null;
        const again = (this.channel?.presenceState()["csc"] ?? [])[0];
        if (again) return;
        this.closePc();
        this.set({ cscOnline: false, cscStatus: null, conn: "waiting" });
      }, 6000);
    }
  }

  private async onSignal(sig: Signal) {
    if (sig.type === "csc-ready") {
      if (this.snap.conn !== "connected" && this.snap.conn !== "connecting") void this.connect();
    } else if (sig.type === "answer" && sig.to === this.id && this.pc && sig.sid === this.sid) {
      if (this.remoteSet) return;
      const pc = this.pc;
      if (this.answerTimer) clearTimeout(this.answerTimer);
      try {
        await pc.setRemoteDescription(sig.sdp);
        if (this.pc !== pc || sig.sid !== this.sid) return;
        this.remoteSet = true;
        this.pendingIce.forEach((c) => void this.pc?.addIceCandidate(c).catch(() => {}));
        this.pendingIce = [];
      } catch {
        this.scheduleReconnect(2000);
      }
    } else if (sig.type === "ice" && sig.to === this.id && this.pc && sig.sid === this.sid) {
      if (this.remoteSet) void this.pc.addIceCandidate(sig.candidate).catch(() => {});
      else if (this.pendingIce.length < 100) this.pendingIce.push(sig.candidate);
    } else if (sig.type === "restart" && sig.to === this.id) {
      if (Date.now() - this.lastFreezeFix < 30_000) return;
      this.lastFreezeFix = Date.now();
      console.warn(`[rtc] CSC asked to reconnect: ${sig.reason}`);
      this.scheduleReconnect(0);
    } else if (sig.type === "reject" && sig.to === this.id) {
      this.closePc();
      this.set({ conn: "rejected" });
    }
  }

  /** Retry with backoff (base, then 1s, 2s, 4s … max 15s) so a dead network isn't hammered. */
  private scheduleReconnect(base: number, reason = "Call recovery") {
    if (this.destroyed || !this.snap.online || this.reconnectTimer) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    const ms = Math.min(base + (this.failures ? 1000 * 2 ** (this.failures - 1) : 0), 15_000);
    this.failures++;
    this.closePc();
    this.set({ history: [...this.snap.history, { at: Date.now(), reason }].slice(-10), conn: "reconnecting", diag: { ...this.snap.diag, attempts: this.snap.diag.attempts + 1 } });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.lastConnect = 0;
      void this.connect();
    }, ms);
  }

  private closePc() {
    if (this.answerTimer) clearTimeout(this.answerTimer);
    if (this.connectTimer) clearTimeout(this.connectTimer);
    this.statPrev.clear();
    if (this.pc) {
      this.pc.onconnectionstatechange = null;
      this.pc.onicecandidate = null;
      this.pc.close();
    }
    this.pc = null;
    this.micSender = null;
    this.camSender = null;
    this.remoteSet = false;
    this.pendingIce = [];
    this.audios.forEach((a) => {
      a.pause();
      a.srcObject = null;
    });
    this.audios = [];
    this.set({ connectedAt: null, cam1: null, cam2: null, remoteLevel: 0 });
    if (this.snap.flow.cam1 || this.snap.flow.cam2 || this.snap.flow.mic)
      this.set({ flow: { cam1: false, cam2: false, mic: false } });
  }

  async connect() {
    if (this.destroyed || !this.snap.cscOnline || !this.snap.online) return;
    if (Date.now() - this.lastConnect < 1500) return;
    this.lastConnect = Date.now();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (this.pc) this.send({ type: "hangup", from: this.id, to: "csc" });
    this.closePc();
    const gen = ++this.gen;
    this.connectStartedAt = performance.now();
    this.set({ conn: this.failures ? "reconnecting" : "connecting" });
    const { data } = await supabase.auth.getSession();
    if (gen !== this.gen || this.destroyed) return;
    const token = data.session?.access_token;
    if (!token) {
      this.set({ conn: "rejected" });
      return;
    }

    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.pc = pc;
    const sid = crypto.randomUUID();
    this.sid = sid;
    const tCam1 = pc.addTransceiver("video", { direction: "recvonly" });
    const tCam2 = pc.addTransceiver("video", { direction: "recvonly" });
    const tCscMic = pc.addTransceiver("audio", { direction: "recvonly" });
    const tAdminMic = pc.addTransceiver("audio", { direction: "sendonly", sendEncodings: [{ priority: "high" }] });
    const tAdminCam = pc.addTransceiver("video", {
      direction: "sendonly",
      sendEncodings: [{ maxBitrate: ADMIN_CAM_MAX_BITRATE, maxFramerate: 30 }],
    });
    this.micSender = tAdminMic.sender;
    this.camSender = tAdminCam.sender;
    if (this.micTrack) await tAdminMic.sender.replaceTrack(this.micTrack);
    if (this.camTrack) await tAdminCam.sender.replaceTrack(this.camTrack);
    if (this.pc !== pc) return;

    void setLowLatencyPlayout(tCscMic.receiver);
    this.audios = [tCscMic].map((tr) => {
      const a = new Audio();
      a.autoplay = true;
      // @ts-expect-error — Chrome low-latency playout
      if ("playoutDelayHint" in a) (a as unknown as { playoutDelayHint: number }).playoutDelayHint = 0;
      a.srcObject = new MediaStream([tr.receiver.track]);
      // ✅ Customer Live par CSC Mute ho to yahan se bhi Mute rahega
      a.muted = !this.snap.speakerOn || !this.snap.playbackOwner || this.cscMuted;
      a.play().catch(() => this.set({ audioBlocked: true }));
      return a;
    });
    this.set({
      cam1: new MediaStream([tCam1.receiver.track]),
      cam2: new MediaStream([tCam2.receiver.track]),
    });

    pc.onicecandidate = (e) => {
      if (e.candidate) this.send({ type: "ice", from: this.id, to: "csc", sid, candidate: e.candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => {
      if (this.pc !== pc) return;
      const s = pc.connectionState;
      if (s === "connected") {
        if (this.connectTimer) clearTimeout(this.connectTimer);
        this.failures = 0;
        this.connectedAt = Date.now();
        const ms = Math.round(performance.now() - this.connectStartedAt);
        this.set({ conn: "connected", connectedAt: this.connectedAt, lastConnectedAt: this.connectedAt, diag: { ...this.snap.diag, lastConnectMs: ms } });
        this.syncPlayback();
        console.info(`[rtc] connected in ${ms} ms`);
      } else if (s === "failed") this.scheduleReconnect(1000);
      else if (s === "disconnected") {
        this.set({ conn: "reconnecting" });
        setTimeout(() => {
          if (this.pc === pc && pc.connectionState === "disconnected") this.scheduleReconnect(0);
        }, DISCONNECT_GRACE_MS);
      }
    };

    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
    } catch {
      if (this.pc === pc) this.scheduleReconnect(1000);
      return;
    }
    if (this.pc !== pc || !pc.localDescription) return;
    void prioritizeAudio(tAdminMic.sender);
    void capAudioSender(tAdminMic.sender, ADMIN_MIC_MAX_BITRATE);
    void capVideoSender(tAdminCam.sender, ADMIN_CAM_MAX_BITRATE, 1.5);
    this.send({ type: "offer", from: this.id, to: "csc", sid, token, sdp: pc.localDescription.toJSON() });
    this.answerTimer = setTimeout(() => {
      if (this.pc === pc && !this.remoteSet) this.scheduleReconnect(0);
    }, ANSWER_TIMEOUT_MS);
    this.connectTimer = setTimeout(() => {
      if (this.pc === pc && pc.connectionState !== "connected") this.scheduleReconnect(0);
    }, CONNECT_TIMEOUT_MS);
  }

  // ---------- stats, freeze recovery ----------

  private async sample() {
    const pc = this.pc;
    if (!pc || this.destroyed) {
      if (this.snap.diag.pcState !== "none")
        this.set({
          diag: { ...emptyDiag(), attempts: this.snap.diag.attempts, lastConnectMs: this.snap.diag.lastConnectMs, turn: this.snap.diag.turn },
        });
      return;
    }
    const tr = pc.getTransceivers();
    const ids = {
      cam1: tr[0]?.receiver.track.id ?? "",
      cam2: tr[1]?.receiver.track.id ?? "",
      mic: tr[2]?.receiver.track.id ?? "",
    };
    let rep: RTCStatsReport;
    try {
      rep = await pc.getStats();
    } catch {
      return;
    }
    if (this.pc !== pc) return;
    const now = Date.now();
    const r = readStats(rep, ids, this.statPrev, now);
    const diag: AdminDiag = {
      ...r,
      pcState: pc.connectionState,
      iceState: pc.iceConnectionState,
      attempts: this.snap.diag.attempts,
      lastConnectMs: this.snap.diag.lastConnectMs,
      cscLimit: this.snap.cscStatus?.limit ?? null,
      hint: "",
      turn: this.snap.diag.turn,
    };
    diag.hint = diagnose(diag);
    const flow = {
      cam1: !!r.cam1?.flowing,
      cam2: !!r.cam2?.flowing,
      mic: !!r.mic?.flowing,
    };
    let remoteLevel = 0;
    rep.forEach((stat: Record<string, unknown>) => {
      if (stat["type"] === "inbound-rtp" && stat["trackIdentifier"] === ids.mic) remoteLevel = Math.min(100, Math.round(Number(stat["audioLevel"] ?? 0) * 400));
    });
    this.set({ diag, flow, remoteLevel });
    if (pc.connectionState === "connected") this.send({ type: "reception", from: this.id, to: "csc", sid: this.sid, ...flow });

    const st = this.snap.cscStatus;
    if (this.snap.conn !== "connected" || now - this.visibleAt < FREEZE_MS || now - this.connectedAt < FREEZE_MS || now - this.lastFreezeFix < 60_000) return;
    for (const k of ["cam1", "cam2", "mic"] as const) {
      const stuck = r[k]?.stuckMs ?? 0;
      if (st?.[k] === "live" && shouldRecoverFreeze(document.hidden, k, stuck)) {
        this.lastFreezeFix = now;
        console.warn(`[rtc] ${k} frozen ${stuck} ms — reconnecting`);
        this.scheduleReconnect(0);
        return;
      }
    }
  }

  // ---------- my controls ----------

  private async refreshDevices() {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      if (this.destroyed) return;
      this.set({ devices: { mics: all.filter((d) => d.kind === "audioinput"), cams: all.filter((d) => d.kind === "videoinput") } });
    } catch { /* device permissions may still be pending */ }
  }

  private onDeviceChange = async () => {
    await this.refreshDevices();
    if (this.snap.micOn || this.micWanted) await this.setMic(true);
    if (this.snap.camOn || this.camWanted) await this.setCam(true);
  };
  private micWanted = false;
  private camWanted = false;

  async selectDevice(kind: "mic" | "cam", id: string) {
    this.set(kind === "mic" ? { micId: id } : { camId: id });
    try { localStorage.setItem("ags-admin-devices", JSON.stringify({ micId: this.snap.micId, camId: this.snap.camId })); } catch { /* private mode */ }
    if (kind === "mic" && this.micWanted) await this.setMic(true);
    if (kind === "cam" && this.camWanted) await this.setCam(true);
  }

  async setMic(on: boolean) {
    this.micWanted = on;
    const gen = ++this.micGen;
    const id = this.snap.devices.mics.some((d) => d.deviceId === this.snap.micId) ? this.snap.micId : "";
    if (on && this.micTrack?.readyState === "live" && (this.micTrack.getSettings().deviceId ?? "") === id) return;
    let track: MediaStreamTrack | null = null;
    try {
      if (on) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { ...AUDIO_CONSTRAINTS, ...(id ? { deviceId: { exact: id } } : {}) } });
        track = stream.getAudioTracks()[0] ?? null;
        if (!track) throw new Error("Mic nahi mila");
        if (gen !== this.micGen || this.destroyed) { track.stop(); return; }
        track.enabled = !this.snap.micMuted;
        track.contentHint = "speech";
      }
      await this.micSender?.replaceTrack(track);
      if (gen !== this.micGen || this.destroyed) { track?.stop(); return; }
      this.micTrack?.stop();
      this.micTrack = track;
      this.meter.attach(track);
      this.meter.resume();
      if (track) track.onended = () => { if (this.micTrack === track) { this.set({ micOn: false, deviceError: "Mic nikal gaya" }); void this.onDeviceChange(); } };
      this.set({ micOn: !!track, activeMic: track?.label ?? "", deviceError: null, listenOnly: on ? false : this.snap.listenOnly });
      if (this.micSender) {
        void capAudioSender(this.micSender, ADMIN_MIC_MAX_BITRATE);
        void prioritizeAudio(this.micSender);
      }
      this.pushPresence();
      await this.refreshDevices();
    } catch {
      track?.stop();
      if (gen === this.micGen) this.set({ deviceError: "Mic nahi mila / permission nahi di — purana mic chalu rakha" });
    }
  }

  setMicMuted(muted: boolean) {
    if (this.micTrack) this.micTrack.enabled = !muted;
    this.set({ micMuted: muted });
    this.pushPresence();
  }

  async setCam(on: boolean) {
    this.camWanted = on;
    const gen = ++this.camGen;
    const id = this.snap.devices.cams.some((d) => d.deviceId === this.snap.camId) ? this.snap.camId : "";
    if (on && this.camTrack?.readyState === "live" && (this.camTrack.getSettings().deviceId ?? "") === id) return;
    let track: MediaStreamTrack | null = null;
    try {
      if (on) {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { ...CAM_CONSTRAINTS, ...(id ? { deviceId: { exact: id } } : { facingMode: "user" }) } });
        track = stream.getVideoTracks()[0] ?? null;
        if (!track) throw new Error("Camera nahi mila");
        if (gen !== this.camGen || this.destroyed) { track.stop(); return; }
        track.contentHint = "motion";
      }
      await this.camSender?.replaceTrack(track);
      if (gen !== this.camGen || this.destroyed) { track?.stop(); return; }
      this.camTrack?.stop();
      this.camTrack = track;
      if (track) track.onended = () => { if (this.camTrack === track) { this.set({ camOn: false, myCam: null, deviceError: "Camera nikal gaya" }); void this.onDeviceChange(); } };
      this.set({ camOn: !!track, activeCam: track?.label ?? "", myCam: track ? new MediaStream([track]) : null, deviceError: null, listenOnly: on ? false : this.snap.listenOnly });
      if (this.camSender) void capVideoSender(this.camSender, ADMIN_CAM_MAX_BITRATE, 1.5);
      this.pushPresence();
      await this.refreshDevices();
    } catch {
      track?.stop();
      if (gen === this.camGen) this.set({ deviceError: "Camera nahi mila / permission nahi di — purana camera chalu rakha" });
    }
  }

  private syncPlayback() {
    for (const a of this.audios) {
      // ✅ CSC Mute ON ho to Speaker ON hone par bhi CSC ki awaaz nahi bajegi
      a.muted = !this.snap.speakerOn || !this.snap.playbackOwner || this.cscMuted;
      if (!a.muted) void a.play().catch(() => this.set({ audioBlocked: true }));
      else a.pause();
    }
  }

  setSpeaker(on: boolean) {
    this.set({ speakerOn: on });
    this.syncPlayback();
  }

  // ✅ SIRF ADMIN ME CSC KI AWAAZ MUTE / UNMUTE — CSC Office / Customer par koi asar nahi
  setCscMuted(muted: boolean) {
    this.cscMuted = muted;
    this.set({ cscMuted: muted });
    this.syncPlayback();
  }
  setCscAudioMuted(muted: boolean) { this.setCscMuted(muted); }
  muteCscAudio() { this.setCscMuted(true); }
  unmuteCscAudio() { this.setCscMuted(false); }

  async setListenOnly(on: boolean) {
    if (on) {
      await this.setCam(false);
      await this.setMic(false);
      this.setSpeaker(true);
    }
    this.set({ listenOnly: on });
  }

  unlockAudio() {
    this.meter.resume();
    this.syncPlayback();
    void Promise.allSettled(this.audios.map((a) => a.play())).then((r) =>
      this.set({ audioBlocked: r.some((x) => x.status === "rejected") }),
    );
  }

  retry() {
    this.lastConnect = 0;
    this.failures = 0;
    void this.connect();
  }
}