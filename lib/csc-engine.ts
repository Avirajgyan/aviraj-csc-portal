import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import {
  AUDIO_CONSTRAINTS,
  CAM_CONSTRAINTS,
  CAM_MAX_BITRATE,
  capAudioSender,
  capVideoSender,
  CSC_MIC_MAX_BITRATE,
  prioritizeAudio,
  type LimitReason,
  ICE_SERVERS,
  sanitizeIce,
  SIGNAL_CHANNEL,
  TX,
  txAt,
  loadDevicePrefs,
  pickDevices,
  saveDevicePrefs,
  verifyAdminToken,
  type CscStatus,
  type DevicePrefs,
  type DeviceState,
  type Signal,
} from "./rtc";

import { mobileSlotWanted, videoBudget, videoScale } from "./media-policy";

type Slot = "cam1" | "cam2" | "mic";
const SLOTS: Slot[] = ["cam1", "cam2", "mic"];
const RETRY_MS = 3000;

export type CscControl = {
  cam1_on: boolean;
  cam2_on: boolean;
  mic_laptop_on: boolean;
  speaker_on: boolean;
  restart_requested_at: string | null;
  cam1_device: string | null;
  cam2_device: string | null;
  // ✅ ADMIN CONTROL — USB Mic / Laptop Mic — CSC par koi Option nahi
  csc_usb_mic?: boolean | null;
  csc_laptop_mic?: boolean | null;
};

type Peer = {
  sid: string;
  pc: RTCPeerConnection;
  pendingIce: RTCIceCandidateInit[];
  remoteSet: boolean;
  audio: HTMLAudioElement | null;
  video: MediaStream | null;
  recv?: { cam1: boolean; cam2: boolean; mic: boolean; at: number };
  budget?: number;
  inPrev?: { mic: number; cam: number; micMove: number; camMove: number };
  askedAt?: number;
};

export type CscSnapshot = {
  cam1: MediaStream | null;
  cam2: MediaStream | null;
  state: Record<Slot, DeviceState>;
  speakerOn: boolean;
  adminsConnected: number;
  adminWatching: number;
  adminVideo: MediaStream | null;
  adminCamOn: boolean;
  adminMicOn: boolean;
  audioBlocked: boolean;
  online: boolean;
  permissionError: string | null;
  devices: ReturnType<typeof pickDevices> | null;
  prefs: DevicePrefs;
  mobile: boolean;
  lowPower: boolean;
  micMuted: boolean;
  adminLive: "live" | "connecting" | "offline";
  adminLastSeen: number | null;
  adminReception: { video: boolean; audio: boolean };
};

type SetSinkAudio = HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };

export class CscEngine {
  private tracks: Record<Slot, MediaStreamTrack | undefined> = { cam1: undefined, cam2: undefined, mic: undefined };
  private desired: Record<Slot, boolean> = { cam1: true, cam2: true, mic: true };
  private retry: Record<Slot, ReturnType<typeof setTimeout> | undefined> = {
    cam1: undefined,
    cam2: undefined,
    mic: undefined,
  };
  private remoteCams: { cam1?: string | undefined; cam2?: string | undefined } = {};
  private starting = new Set<Slot>();
  private peers = new Map<string, Peer>();
  private latestOffer = new Map<string, string>();
  private earlyIce = new Map<string, { sid: string; list: RTCIceCandidateInit[] }>();
  private channel: RealtimeChannel | null = null;
  private controlChannel: RealtimeChannel | null = null;
  private listeners = new Set<() => void>();
  private bootRestartAt: string | null | undefined = undefined;
  private destroyed = false;
  private presenceTimer: ReturnType<typeof setTimeout> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private limit: { cam1: LimitReason; cam2: LimitReason } = { cam1: "none", cam2: "none" };
  private mobileMic: boolean | null = null;
  private slotGen: Record<Slot, number> = { cam1: 0, cam2: 0, mic: 0 };
  private since = new Date().toISOString();
  // ✅ Mic Mode — Admin hi badal sakta hai, CSC par koi Option nahi
  // 'usb' = USB Mic ON, Laptop OFF (Default — Eco nahi aayega)
  // 'laptop' = Laptop Mic ON, USB OFF
  // 'off' = Dono OFF
  private cscMicMode: "usb" | "laptop" | "off" = "usb";
  private snap: CscSnapshot = {
    cam1: null,
    cam2: null,
    state: { cam1: "starting", cam2: "starting", mic: "starting" },
    speakerOn: true,
    adminsConnected: 0,
    adminWatching: 0,
    adminVideo: null,
    adminCamOn: false,
    adminMicOn: false,
    audioBlocked: false,
    online: true,
    permissionError: null,
    devices: null,
    prefs: {}, mobile: false, lowPower: false, micMuted: false,
    adminLive: "offline", adminLastSeen: null, adminReception: { video: false, audio: false },
  };

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = () => this.snap;

  private set(patch: Partial<CscSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    this.listeners.forEach((l) => l());
  }

  private setState(slot: Slot, s: DeviceState) {
    if (this.snap.state[slot] === s) return;
    this.set({ state: { ...this.snap.state, [slot]: s } });
    this.pushPresence();
  }

  async start() {
    const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    this.mobileMic = mobile ? false : null;
    this.set({ prefs: loadDevicePrefs(), online: navigator.onLine, mobile });
    document.addEventListener("visibilitychange", this.onVisible);
    window.addEventListener("online", this.onOnline);
    window.addEventListener("offline", this.onOffline);
    navigator.mediaDevices?.addEventListener("devicechange", this.onDeviceChange);
    document.addEventListener("pointerdown", this.onGesture, true);
    document.addEventListener("keydown", this.onGesture, true);

    await this.ensurePermission();
    if (this.destroyed) return;
    await this.loadControl();
    this.subscribeControl();
    this.joinSignal();
    this.pollTimer = setInterval(() => void this.loadControl(), 30_000);
    this.statsTimer = setInterval(() => {
      void this.sampleLimits();
      this.channelHealth();
    }, 5000);
    (navigator as unknown as { connection?: EventTarget }).connection?.addEventListener("change", this.onNetChange);
  }

  private channelBad = 0;
  private channelHealth() {
    if (this.destroyed || !this.channel) return;
    const st = (this.channel as unknown as { state?: string }).state;
    this.channelBad = st !== "joined" && st !== "joining" ? this.channelBad + 1 : 0;
    if (this.channelBad < 2) return;
    this.channelBad = 0;
    const old = this.channel;
    this.channel = null;
    supabase.removeChannel(old);
    this.joinSignal();
  }

  private netType: string | undefined = (typeof navigator !== "undefined"
    ? (navigator as unknown as { connection?: { type?: string } }).connection?.type
    : undefined);
  private onNetChange = () => {
    const type = (navigator as unknown as { connection?: { type?: string } }).connection?.type;
    const switched = type !== undefined && this.netType !== undefined && type !== this.netType;
    this.netType = type;
    if (!switched || !navigator.onLine) return;
    setTimeout(() => this.send({ type: "csc-ready", from: "csc" }), 1500);
  };

  destroy() {
    this.destroyed = true;
    window.removeEventListener("online", this.onOnline);
    window.removeEventListener("offline", this.onOffline);
    navigator.mediaDevices?.removeEventListener("devicechange", this.onDeviceChange);
    (navigator as unknown as { connection?: EventTarget }).connection?.removeEventListener("change", this.onNetChange);
    document.removeEventListener("pointerdown", this.onGesture, true);
    document.removeEventListener("keydown", this.onGesture, true);
    document.removeEventListener("visibilitychange", this.onVisible);
    if (this.presenceTimer) clearTimeout(this.presenceTimer);
    if (this.statsTimer) clearInterval(this.statsTimer);
    Object.values(this.retry).forEach((t) => t && clearTimeout(t));
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.peers.forEach((_p, id) => this.closePeer(id));
    SLOTS.forEach((s) => this.tracks[s]?.stop());
    if (this.channel) supabase.removeChannel(this.channel);
    if (this.controlChannel) supabase.removeChannel(this.controlChannel);
  }

  private onOnline = () => {
    this.set({ online: true });
    if (this.destroyed) return;
    this.channelBad = 2;
    this.channelHealth();
    void this.loadControl();
    SLOTS.forEach((slot) => this.ensure(slot));
    this.pushPresence(true);
    this.send({ type: "csc-ready", from: "csc" });
  };
  private onOffline = () => {
    this.set({ online: false, adminLive: "offline", adminReception: { video: false, audio: false } });
    this.peers.forEach((_p, id) => this.closePeer(id));
  };
  private onVisible = () => {
    if (document.hidden || this.destroyed) return;
    this.peers.forEach((p) => { delete p.inPrev; });
    this.channelHealth();
    SLOTS.forEach((slot) => this.ensure(slot));
    this.send({ type: "csc-ready", from: "csc" });
  };
  private onGesture = () => {
    if (this.snap.audioBlocked) this.unlockAudio();
  };
  private onDeviceChange = async () => {
    await this.refreshDevices();
    SLOTS.forEach((s) => this.ensure(s));
  };

  private async ensurePermission(): Promise<void> {
    while (!this.destroyed) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        s.getTracks().forEach((t) => t.stop());
        this.set({ permissionError: null });
        await this.refreshDevices();
        return;
      } catch (e) {
        const msg = e instanceof Error ? e.name : "Error";
        try {
          const s = await navigator.mediaDevices.getUserMedia({ video: true });
          s.getTracks().forEach((t) => t.stop());
          this.set({ permissionError: null });
          await this.refreshDevices();
          return;
        } catch {
          this.set({
            permissionError:
              msg === "NotAllowedError"
                ? "Camera / Mic ki permission do (browser me Allow dabao)"
                : "Camera nahi mila — har 3 sec me dobara koshish ho rahi hai",
          });
          await new Promise((r) => setTimeout(r, RETRY_MS));
        }
      }
    }
  }

  private async refreshDevices() {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const prefs = { ...this.snap.prefs };
      if (this.remoteCams.cam1) prefs.cam1 = this.remoteCams.cam1;
      if (this.remoteCams.cam2) prefs.cam2 = this.remoteCams.cam2;
      const picked = pickDevices(list, prefs);
      // ✅ ADMIN MIC SELECTION — CSC par koi Option nahi, Engine khud Mic chunta hai
      // USB Mic mile to USB lo, nahi to Laptop Mic lo — kabhi dono ek saath nahi
      const mics = list.filter(d => d.kind === "audioinput");
      const usbMic = mics.find(m => /usb|external/i.test(m.label));
      const laptopMic = mics.find(m => !/usb|external/i.test(m.label));
      if (this.cscMicMode === "laptop" && laptopMic) {
        (picked as any).mic = laptopMic;
      } else if (this.cscMicMode === "usb" && usbMic) {
        (picked as any).mic = usbMic;
      } else if (this.cscMicMode === "off") {
        (picked as any).mic = undefined;
      }
      // Agar USB Mic nahi mila to jo bhi Mic hai wahi lo (Laptop Mic)
      if (!picked.mic && mics.length > 0) (picked as any).mic = mics[0];
      this.set({ devices: picked });
      this.pushPresence();
    } catch {
      /* ignore */
    }
  }

  setPrefs(prefs: DevicePrefs) {
    saveDevicePrefs(prefs);
    this.set({ prefs });
    void this.refreshDevices().then(() => {
      SLOTS.forEach((s) => this.stopSlot(s, false));
      SLOTS.forEach((s) => this.ensure(s));
      this.applySink();
    });
  }

  private async loadControl() {
    const { data } = await supabase.from("csc_control").select("*").eq("id", 1).maybeSingle();
    if (data) this.applyControl(data);
  }

  private subscribeControl() {
    this.controlChannel = supabase
      .channel(`csc-control-${Math.random().toString(36).slice(2)}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "csc_control" },
        (payload) => this.applyControl(payload.new as CscControl),
      )
      .subscribe();
  }

  private applyControl(c: CscControl) {
    if (this.bootRestartAt === undefined) {
      this.bootRestartAt = c.restart_requested_at;
    } else if (c.restart_requested_at && c.restart_requested_at !== this.bootRestartAt) {
      window.location.reload();
      return;
    }
    // ✅ MIC MODE — Admin ka hukum
    // Naye columns hai to unko maano, nahi to purane mic_laptop_on ko maano
    const hasNew = typeof c.csc_usb_mic === "boolean" || typeof c.csc_laptop_mic === "boolean";
    let newMode: "usb" | "laptop" | "off" = this.cscMicMode;
    if (hasNew) {
      const usb = c.csc_usb_mic ?? true;
      const laptop = c.csc_laptop_mic ?? false;
      // Dono ON hai to bhi sirf USB lo — Eco rokne ke liye
      if (usb) newMode = "usb";
      else if (laptop) newMode = "laptop";
      else newMode = "off";
    } else {
      // Purana system — mic_laptop_on = Mic ON/OFF
      newMode = c.mic_laptop_on ? "usb" : "off";
    }
    const micChanged = newMode !== this.cscMicMode;
    this.cscMicMode = newMode;
    // Mic ON hai ya OFF — us hisab se desired set karo
    this.desired = { cam1: c.cam1_on, cam2: c.cam2_on, mic: newMode !== "off" && c.mic_laptop_on !== false ? true : newMode !== "off" };
    // Agar purane column me mic OFF hai aur naye me bhi OFF hai to Mic band
    if (!hasNew && !c.mic_laptop_on) this.desired.mic = false;
    if (hasNew) this.desired.mic = newMode !== "off";

    const nextCams = { cam1: c.cam1_device ?? undefined, cam2: c.cam2_device ?? undefined };
    const changed = (["cam1", "cam2"] as const).filter((k) => nextCams[k] !== this.remoteCams[k]);
    if (this.snap.speakerOn !== c.speaker_on) {
      this.set({ speakerOn: c.speaker_on });
      this.countPeers();
      this.pushPresence();
    }
    if (changed.length || micChanged) {
      this.remoteCams = nextCams;
      void this.refreshDevices().then(() => {
        changed.forEach((k) => this.stopSlot(k, false));
        // Mic badla hai to purana Mic band karke naya Mic chalu karo
        if (micChanged) this.stopSlot("mic", false);
        SLOTS.forEach((s) => this.ensure(s));
      });
    } else {
      SLOTS.forEach((s) => this.ensure(s));
    }
  }

  private ensure(slot: Slot) {
    const want = mobileSlotWanted(slot, this.desired[slot], this.snap.lowPower, this.mobileMic);
    const track = this.tracks[slot];
    if (want && (!track || track.readyState === "ended")) void this.startSlot(slot);
    if (!want && (track || this.snap.state[slot] !== "off")) this.stopSlot(slot);
  }

  private scheduleRetry(slot: Slot) {
    if (this.retry[slot]) clearTimeout(this.retry[slot]);
    this.retry[slot] = setTimeout(async () => {
      this.retry[slot] = undefined;
      if (this.destroyed) return;
      await this.refreshDevices();
      this.ensure(slot);
    }, RETRY_MS);
  }

  private async startSlot(slot: Slot) {
    if (this.starting.has(slot) || this.destroyed) return;
    const dev = this.snap.devices?.[slot];
    if (!dev) {
      this.setState(slot, "error");
      this.scheduleRetry(slot);
      return;
    }
    const gen = this.slotGen[slot];
    this.starting.add(slot);
    this.setState(slot, "starting");
    const isCam = slot === "cam1" || slot === "cam2";
    try {
      const stream = await navigator.mediaDevices.getUserMedia(
        isCam
          ? {
              video: { deviceId: { exact: dev.deviceId }, ...CAM_CONSTRAINTS },
            }
          : { audio: { deviceId: { exact: dev.deviceId }, ...AUDIO_CONSTRAINTS } },
      );
      const track = stream.getTracks()[0];
      if (!track) throw new Error("no track");
      if (isCam) track.contentHint = "motion";
      if (!isCam) track.contentHint = "speech";
      if (!mobileSlotWanted(slot, this.desired[slot], this.snap.lowPower, this.mobileMic) || this.destroyed || gen !== this.slotGen[slot]) {
        track.stop();
        if (gen === this.slotGen[slot]) this.setState(slot, "off");
        return;
      }
      track.onended = () => {
        if (this.tracks[slot] !== track) return;
        this.tracks[slot] = undefined;
        if (isCam) this.set({ [slot]: null } as Partial<CscSnapshot>);
        this.setState(slot, "error");
        this.updatePeers(slot);
        this.scheduleRetry(slot);
      };
      if (!isCam) track.enabled = !this.snap.micMuted;
      this.tracks[slot] = track;
      if (isCam) this.set({ [slot]: new MediaStream([track]) } as Partial<CscSnapshot>);
      this.setState(slot, "live");
      this.updatePeers(slot);
    } catch {
      this.setState(slot, "error");
      this.scheduleRetry(slot);
    } finally {
      this.starting.delete(slot);
      if (gen !== this.slotGen[slot]) this.ensure(slot);
    }
  }

  private stopSlot(slot: Slot, markOff = true) {
    this.slotGen[slot]++;
    const t = this.tracks[slot];
    this.tracks[slot] = undefined;
    if (t) {
      t.onended = null;
      t.stop();
    }
    if (slot === "cam1" || slot === "cam2") this.set({ [slot]: null } as Partial<CscSnapshot>);
    if (markOff) this.setState(slot, "off");
    this.updatePeers(slot);
  }

  private updatePeers(slot: Slot) {
    const track = this.tracks[slot] ?? null;
    this.peers.forEach(({ pc }) => {
      const tr = pc.getTransceivers()[TX[slot]];
      if (tr) void tr.sender.replaceTrack(track).catch(() => {});
    });
  }

  private joinSignal() {
    const ch = supabase.channel(SIGNAL_CHANNEL, {
      config: { broadcast: { self: false }, presence: { key: "csc" } },
    });
    this.channel = ch;
    ch.on("broadcast", { event: "signal" }, ({ payload }) => void this.onSignal(payload as Signal));
    ch.on("presence", { event: "sync" }, () => this.onPresence());
    ch.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        this.pushPresence(true);
        this.send({ type: "csc-ready", from: "csc" });
      } else if ((status === "CHANNEL_ERROR" || status === "TIMED_OUT") && !this.destroyed) {
        setTimeout(() => {
          if (this.destroyed || this.channel !== ch) return;
          supabase.removeChannel(ch);
          this.joinSignal();
        }, RETRY_MS);
      }
    });
  }

  private send(sig: Signal) {
    void this.channel?.send({ type: "broadcast", event: "signal", payload: sig });
  }

  private statusPayload(): CscStatus {
    const s = this.snap.state;
    return {
      role: "csc",
      cam1: s.cam1,
      cam2: s.cam2,
      mic: s.mic,
      speaker: this.snap.speakerOn,
      since: this.since,
      cams: (this.snap.devices?.cams ?? []).map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` })),
      cam1Id: this.snap.devices?.cam1?.deviceId ?? null,
      cam2Id: this.snap.devices?.cam2?.deviceId ?? null,
      limit: this.limit, lowPower: this.snap.lowPower, mobile: this.snap.mobile, micMuted: this.snap.micMuted,
    };
  }

  private lastPresence = "";
  private pushPresence(now = false) {
    if (!this.channel) return;
    if (this.presenceTimer) clearTimeout(this.presenceTimer);
    const run = () => {
      const payload = this.statusPayload();
      const key = JSON.stringify(payload);
      if (!now && key === JSON.stringify(payload) && key === this.lastPresence) return;
      this.lastPresence = key;
      void this.channel?.track(payload);
    };
    if (now) run();
    else this.presenceTimer = setTimeout(run, 400);
  }

  private onPresence() {
    if (!this.channel) return;
    const state = this.channel.presenceState<{ role: string; camOn?: boolean; micOn?: boolean }>();
    const admins = Object.values(state)
      .flat()
      .filter((p) => p.role === "admin");
    this.set({
      adminWatching: admins.length,
      adminCamOn: [...this.peers.keys()].some((id) => (state[id] ?? []).some((a) => a.camOn)),
      adminMicOn: [...this.peers.keys()].some((id) => (state[id] ?? []).some((a) => a.micOn)),
    });
    this.countPeers();
  }

  private async onSignal(sig: Signal) {
    if (sig.type === "reception" && sig.to === "csc") {
      const peer = this.peers.get(sig.from);
      if (!peer || peer.sid !== sig.sid || peer.pc.connectionState !== "connected") return;
      peer.recv = { cam1: sig.cam1 === true, cam2: sig.cam2 === true, mic: sig.mic === true, at: Date.now() };
      this.countPeers();
    } else if (sig.type === "offer" && sig.to === "csc") {
      this.latestOffer.set(sig.from, sig.sid);
      const ok = await verifyAdminToken(sig.token);
      if (this.latestOffer.get(sig.from) !== sig.sid) return;
      if (!ok) {
        this.earlyIce.delete(sig.from);
        this.send({ type: "reject", from: "csc", to: sig.from, reason: "not-admin" });
        return;
      }
      await this.handleOffer(sig.from, sig.sid, sig.sdp, sanitizeIce(sig.ice));
    } else if (sig.type === "ice" && sig.to === "csc") {
      const p = this.peers.get(sig.from);
      if (!p || p.sid !== sig.sid) {
        const early = this.earlyIce.get(sig.from);
        if (early && early.sid === sig.sid) {
          if (early.list.length < 100) early.list.push(sig.candidate);
        } else this.earlyIce.set(sig.from, { sid: sig.sid, list: [sig.candidate] });
        return;
      }
      if (p.remoteSet) void p.pc.addIceCandidate(sig.candidate).catch(() => {});
      else p.pendingIce.push(sig.candidate);
    } else if (sig.type === "hangup" && sig.to === "csc") {
      this.earlyIce.delete(sig.from);
      this.latestOffer.delete(sig.from);
      this.closePeer(sig.from);
    }
  }

  private async handleOffer(from: string, sid: string, sdp: RTCSessionDescriptionInit, relay: RTCIceServer[]) {
    this.closePeer(from);
    const pc = new RTCPeerConnection({ iceServers: relay.length ? [...ICE_SERVERS, ...relay] : ICE_SERVERS });
    const early = this.earlyIce.get(from);
    this.earlyIce.delete(from);
    const pendingIce = early && early.sid === sid ? early.list : [];
    const peer: Peer = { sid, pc, pendingIce, remoteSet: false, audio: null, video: null };
    this.peers.set(from, peer);

    pc.onicecandidate = (e) => {
      if (e.candidate) this.send({ type: "ice", from: "csc", to: from, sid, candidate: e.candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => {
      if (this.peers.get(from)?.pc !== pc) return;
      if (pc.connectionState === "failed" || pc.connectionState === "closed") this.closePeer(from);
      this.countPeers();
    };

    try {
      await pc.setRemoteDescription(sdp);
      peer.remoteSet = true;
      for (const slot of SLOTS) {
        const tr = txAt(pc, TX[slot]);
        tr.direction = "sendonly";
        await tr.sender.replaceTrack(this.tracks[slot] ?? null);
      }
      const micTr = txAt(pc, TX.adminMic);
      const camTr = txAt(pc, TX.adminCam);
      micTr.direction = "recvonly";
      camTr.direction = "recvonly";

      const audio = new Audio() as SetSinkAudio;
      audio.autoplay = true;
      audio.srcObject = new MediaStream([micTr.receiver.track]);
      audio.muted = !this.snap.speakerOn;
      peer.audio = audio;
      this.applySink();
      audio.play().catch(() => this.set({ audioBlocked: true }));
      peer.video = new MediaStream([camTr.receiver.track]);

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (this.peers.get(from) !== peer || this.latestOffer.get(from) !== sid || !pc.localDescription) return;
      this.send({ type: "answer", from: "csc", to: from, sid, sdp: pc.localDescription.toJSON() });
      await capAudioSender(txAt(pc, TX.mic).sender, CSC_MIC_MAX_BITRATE);
      const initial = videoBudget(null, 2, this.peers.size);
      void capVideoSender(txAt(pc, TX.cam1).sender, initial);
      void capVideoSender(txAt(pc, TX.cam2).sender, initial);
      void prioritizeAudio(txAt(pc, TX.mic).sender);
      peer.pendingIce.forEach((c) => void pc.addIceCandidate(c).catch(() => {}));
      peer.pendingIce = [];
      this.countPeers();
    } catch {
      if (this.peers.get(from)?.pc === pc) this.closePeer(from);
    }
  }

  private closePeer(id: string) {
    const p = this.peers.get(id);
    if (!p) return;
    this.peers.delete(id);
    p.pc.onconnectionstatechange = null;
    p.pc.onicecandidate = null;
    p.pc.close();
    if (p.audio) {
      p.audio.pause();
      p.audio.srcObject = null;
    }
    this.countPeers();
  }

  private countPeers() {
    const connected = [...this.peers.values()].filter((p) => p.pc.connectionState === "connected");
    const fresh = connected.filter((p) => p.recv && Date.now() - p.recv.at < 10_000);
    const video = fresh.some((p) => !!p.recv &&
      (this.snap.state.cam1 !== "live" || p.recv.cam1) &&
      (this.snap.state.cam2 !== "live" || p.recv.cam2) &&
      (p.recv.cam1 || p.recv.cam2));
    const audio = fresh.some((p) => p.recv?.mic);
    const chosen = connected[connected.length - 1];
    this.set({
      adminsConnected: connected.length,
      adminVideo: this.snap.lowPower ? null : chosen?.video ?? null,
      adminLive: video ? "live" : this.peers.size ? "connecting" : "offline",
      adminLastSeen: fresh.length ? Date.now() : this.snap.adminLastSeen,
      adminReception: { video, audio },
    });
    this.peers.forEach((p) => { if (p.audio) p.audio.muted = !this.snap.speakerOn || p !== chosen; });
  }

  private applySink() {
    const id = this.snap.prefs.speaker ?? "";
    this.peers.forEach((p) => {
      const a = p.audio as SetSinkAudio | null;
      if (a?.setSinkId) void a.setSinkId(id).catch(() => {});
    });
  }

  setLowPower(on: boolean) {
    if (!this.snap.mobile) return;
    this.mobileMic = false;
    this.set({ lowPower: on });
    SLOTS.forEach((slot) => this.ensure(slot));
    this.countPeers();
    this.pushPresence(true);
  }

  setMobileMic(on: boolean) {
    if (!this.snap.mobile) return;
    this.mobileMic = on;
    this.ensure("mic");
  }

  setMicMuted(muted: boolean) {
    const track = this.tracks.mic;
    if (track) track.enabled = !muted;
    this.set({ micMuted: muted });
    this.pushPresence(true);
  }

  private async sampleLimits() {
    this.countPeers();
    for (const [id, p] of this.peers) if (p.pc.connectionState === "connected") void this.checkPeer(id, p);
    const peer = [...this.peers.values()].find((p) => p.pc.connectionState === "connected");
    if (!peer) return;
    const next = { ...this.limit };
    for (const slot of ["cam1", "cam2"] as const) {
      try {
        const rep = await txAt(peer.pc, TX[slot]).sender.getStats();
        let reason: LimitReason = "none";
        rep.forEach((s: { type: string; qualityLimitationReason?: string }) => {
          if (s.type === "outbound-rtp" && s.qualityLimitationReason) {
            const r = s.qualityLimitationReason;
            reason = r === "cpu" || r === "bandwidth" || r === "none" ? r : "other";
          }
        });
        next[slot] = reason;
      } catch {
        /* ignore */
      }
    }
    if (next.cam1 !== this.limit.cam1 || next.cam2 !== this.limit.cam2) {
      this.limit = next;
      this.pushPresence();
    }
  }

  private async checkPeer(id: string, p: Peer) {
    let rep: RTCStatsReport;
    try {
      rep = await p.pc.getStats();
    } catch {
      return;
    }
    const byId = new Map<string, Record<string, unknown>>();
    rep.forEach((s: Record<string, unknown> & { id: string }) => byId.set(s.id, s));
    let available: number | null = null;
    let micPk = 0;
    let camFr = 0;
    const micId = p.pc.getTransceivers()[TX.adminMic]?.receiver.track.id;
    const camId = p.pc.getTransceivers()[TX.adminCam]?.receiver.track.id;
    byId.forEach((s) => {
      if (s["type"] === "transport" && typeof s["selectedCandidatePairId"] === "string") {
        const pair = byId.get(s["selectedCandidatePairId"]);
        if (typeof pair?.["availableOutgoingBitrate"] === "number") available = pair["availableOutgoingBitrate"];
      }
      if (s["type"] === "inbound-rtp") {
        if (s["trackIdentifier"] === micId) micPk = Number(s["packetsReceived"] ?? 0);
        if (s["trackIdentifier"] === camId) camFr = Number(s["framesDecoded"] ?? 0);
      }
    });
    if (this.peers.get(id) !== p) return;
    const active = (["cam1", "cam2"] as const).filter((slot) => this.tracks[slot]?.readyState === "live");
    const connections = [...this.peers.values()].filter((peer) => peer.pc.connectionState === "connected").length;
    const target = videoBudget(available, active.length, connections);
    const cap = p.budget !== undefined && target > p.budget ? Math.min(target, Math.round(p.budget * 1.25 + 50_000)) : target;
    p.budget = cap;
    await capAudioSender(txAt(p.pc, TX.mic).sender, CSC_MIC_MAX_BITRATE);
    for (const slot of active) {
      const scale = videoScale(cap, this.limit[slot] === "cpu");
      void capVideoSender(txAt(p.pc, TX[slot]).sender, cap, scale);
    }
    void prioritizeAudio(txAt(p.pc, TX.mic).sender);
    const now = Date.now();
    const prev = p.inPrev;
    p.inPrev = {
      mic: micPk,
      cam: camFr,
      micMove: !prev || micPk > prev.mic ? now : prev.micMove,
      camMove: !prev || camFr > prev.cam ? now : prev.camMove,
    };
    const me = (this.channel?.presenceState<{ micOn?: boolean; camOn?: boolean }>()[id] ?? [])[0];
    const micStuck = false;
    const camStuck = !document.hidden && !this.snap.lowPower && !!me?.camOn && now - p.inPrev.camMove > 15_000;
    if ((micStuck || camStuck) && now - (p.askedAt ?? 0) > 60_000) {
      p.askedAt = now;
      p.inPrev = { ...p.inPrev, micMove: now, camMove: now };
      this.send({ type: "restart", from: "csc", to: id, reason: micStuck ? "admin-audio-stuck" : "admin-video-stuck" });
    }
  }

  unlockAudio() {
    const plays = [...this.peers.values()].map((p) => p.audio?.play() ?? Promise.resolve());
    void Promise.allSettled(plays).then((r) => this.set({ audioBlocked: r.some((x) => x.status === "rejected") }));
  }
}