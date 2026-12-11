import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const Route = createFileRoute("/customer-live")({
  component: CustomerLive,
});

function getCustomerId(): string {
  try {
    let id = localStorage.getItem("aviraj_customer_id");
    if (!id) {
      id = `AGS-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      localStorage.setItem("aviraj_customer_id", id);
    }
    return id;
  } catch {
    return `AGS-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  }
}

function getSessionId(): string {
  try {
    let v = sessionStorage.getItem("aviraj_cust_session");
    if (!v) { v = `cust-${Math.random().toString(36).slice(2, 8)}`; sessionStorage.setItem("aviraj_cust_session", v); }
    return v;
  } catch { return `cust-${Math.random().toString(36).slice(2, 8)}`; }
}

const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "turn:openrelay.metered.ca:80", username: "openrelayproject", credential: "openrelayproject" },
  { urls: "turn:openrelay.metered.ca:443", username: "openrelayproject", credential: "openrelayproject" },
  { urls: "turn:openrelay.metered.ca:443?transport=tcp", username: "openrelayproject", credential: "openrelayproject" },
];

function CustomerLive() {
  const [name, setName] = useState(() => { try { return localStorage.getItem("aviraj_customer_name") || ""; } catch { return ""; } });
  const [mobile, setMobile] = useState(() => { try { return localStorage.getItem("aviraj_customer_mobile") || ""; } catch { return ""; } });
  const [customerId] = useState(() => getCustomerId());
  const [status, setStatus] = useState<"form" | "waiting" | "live" | "rejected">("form");
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [photo, setPhoto] = useState<string | null>(null);
  const [micOn, setMicOn] = useState(true);
  const [videoOn, setVideoOn] = useState(true);
  const [adminJoined, setAdminJoined] = useState(false);
  const [connInfo, setConnInfo] = useState("");
  const [showReconnect, setShowReconnect] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [incomingCall, setIncomingCall] = useState(false);
  // ✅ PC / LAPTOP ke liye Camera + Mic List
  const [camList, setCamList] = useState<MediaDeviceInfo[]>([]);
  const [micList, setMicList] = useState<MediaDeviceInfo[]>([]);
  const [selCam, setSelCam] = useState<string>("");
  const [selMic, setSelMic] = useState<string>("");
  const [isDesktop, setIsDesktop] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const adminVideoRef = useRef<HTMLVideoElement>(null);
  const adminAudioRef = useRef<HTMLAudioElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const adminVideoStreamRef = useRef<MediaStream | null>(null);
  const adminAudioStreamRef = useRef<MediaStream | null>(null);
  const myIdRef = useRef<string>(getSessionId());
  const myId = myIdRef.current;
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const chReadyRef = useRef(false);
  const facingRef = useRef<"user" | "environment">("user");
  facingRef.current = facing;
  const micOnRef = useRef(true);
  micOnRef.current = micOn;
  const videoOnRef = useRef(true);
  videoOnRef.current = videoOn;
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const remoteSetRef = useRef(false);
  const selCamRef = useRef("");
  selCamRef.current = selCam;
  const selMicRef = useRef("");
  selMicRef.current = selMic;

  const sendSignal = async (payload: any) => {
    let n = 0;
    while (!chReadyRef.current && n < 30) { await new Promise(r => setTimeout(r, 100)); n++; }
    try { await channelRef.current?.send({ type: "broadcast", event: "signal", payload }); } catch {}
  };

  const sendCameraStatus = () => {
    void sendSignal({ type: "customer-camera-status", from: myId, to: "admin", customerId, cameraOn: videoOnRef.current, facing: facingRef.current, micOn: micOnRef.current, device: selCamRef.current || "default" });
  };

  // ✅ PC hai ya Mobile — pehchan lo
  useEffect(() => {
    const desktop = !/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
    setIsDesktop(desktop);
    // Camera / Mic list lao
    navigator.mediaDevices?.enumerateDevices().then(devs => {
      const cams = devs.filter(d => d.kind === "videoinput");
      const mics = devs.filter(d => d.kind === "audioinput");
      setCamList(cams);
      setMicList(mics);
      if (cams[0]) setSelCam(cams[0].deviceId);
      if (mics[0]) setSelMic(mics[0].deviceId);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (status !== "live") return;
    const t = setTimeout(() => {
      if (videoRef.current && streamRef.current) { videoRef.current.srcObject = streamRef.current; videoRef.current.play().catch(() => {}); }
      if (adminVideoRef.current && adminVideoStreamRef.current) { adminVideoRef.current.srcObject = adminVideoStreamRef.current; adminVideoRef.current.play().catch(() => {}); }
      if (adminAudioRef.current && adminAudioStreamRef.current) { adminAudioRef.current.srcObject = adminAudioStreamRef.current; adminAudioRef.current.play().catch(() => {}); }
    }, 300);
    return () => clearTimeout(t);
  }, [status]);

  useEffect(() => {
    const ch = supabase.channel("customer-live-v1", { config: { broadcast: { self: false } } });
    channelRef.current = ch;
    ch.on("broadcast", { event: "signal" }, async ({ payload }: { payload: any }) => {
      if (payload.type === "customer-busy" && payload.to === myId) {
        setStatus("waiting");
        setShowReconnect(false);
        setIsBusy(true);
        setConnInfo("⏳ Admin abhi dusre Customer se baat kar raha hai — Admin aap se jald contact karega 🙏");
        return;
      }
      if (payload.type === "admin-call-customer" && payload.toCustomerId === customerId) {
        setIncomingCall(true);
        setStatus("form");
        try { new Audio("https://actions.google.com/sounds/v1/alarms/phone_alert.ogg").play().catch(()=>{}); } catch {}
        return;
      }
      if (payload.type === "customer-accepted" && payload.from === myId) {
        setIsBusy(false);
        setConnInfo("✅ Admin ne Call utha li — Jud raha hai…");
        return;
      }
      if (payload.type === "customer-reconnect" && payload.to === myId) {
        setStatus("waiting");
        setShowReconnect(true);
        setIsBusy(false);
        setConnInfo("🔄 Admin dobara jod raha hai — Accept dabao, wahi ID se jud jaoge…");
        return;
      }
      if (payload.type === "customer-offer" && payload.to === myId) {
        try {
          setConnInfo("Admin jud raha hai…");
          setShowReconnect(false);
          setIsBusy(false);
          setIncomingCall(false);
          try { pcRef.current?.close(); } catch {}
          pendingIceRef.current = [];
          remoteSetRef.current = false;
          adminVideoStreamRef.current = new MediaStream();
          adminAudioStreamRef.current = new MediaStream();
          if (adminVideoRef.current) adminVideoRef.current.srcObject = adminVideoStreamRef.current;
          if (adminAudioRef.current) { adminAudioRef.current.srcObject = adminAudioStreamRef.current; adminAudioRef.current.volume = 1; adminAudioRef.current.muted = false; }

          const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
          pcRef.current = pc;
          pc.ontrack = (e) => {
            const track = e.track;
            if (track.kind === "video") {
              adminVideoStreamRef.current?.addTrack(track);
              if (adminVideoRef.current) { adminVideoRef.current.srcObject = adminVideoStreamRef.current; adminVideoRef.current.play().catch(() => {}); }
            }
            if (track.kind === "audio") {
              adminAudioStreamRef.current?.addTrack(track);
              if (adminAudioRef.current) { adminAudioRef.current.srcObject = adminAudioStreamRef.current; adminAudioRef.current.play().catch(() => {}); }
            }
            setAdminJoined(true);
            setConnInfo("✅ Admin jud gaya");
          };
          pc.onconnectionstatechange = () => {
            setConnInfo(`Connection: ${pc.connectionState}`);
            if (pc.connectionState === "connected") { setShowReconnect(false); setIsBusy(false); setConnInfo("✅ Jud gaya — Baat karo"); }
            if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
              setStatus("waiting");
              setShowReconnect(true);
              setConnInfo("⚠ Net se Call kat gaya — Admin Reconnect bhejega, Accept dabao");
            }
          };
          pc.oniceconnectionstatechange = () => {
            if (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") { setShowReconnect(false); setConnInfo("✅ Jud gaya — Baat karo"); }
            if (pc.iceConnectionState === "failed") {
              setStatus("waiting");
              setShowReconnect(true);
              setConnInfo("⚠ Net se Call kat gaya — Admin Reconnect bhejega, Accept dabao");
            }
          };
          pc.onicecandidate = (e) => {
            if (e.candidate) void sendSignal({ type: "customer-ice", from: myId, to: "admin", candidate: e.candidate.toJSON() });
          };

          let s = streamRef.current;
          if (!s || s.getTracks().every(t => t.readyState === "ended")) {
            s = await navigator.mediaDevices.getUserMedia({
              video: selCamRef.current ? { deviceId: { exact: selCamRef.current }, width: { ideal: 640 }, height: { ideal: 480 } } : { facingMode: facingRef.current, width: { ideal: 640 }, height: { ideal: 480 } },
              audio: selMicRef.current ? { deviceId: { exact: selMicRef.current }, echoCancellation: true, noiseSuppression: true, autoGainControl: true } : { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            });
            streamRef.current = s;
          }
          s.getTracks().forEach(t => {
            if (t.kind === "audio") t.enabled = micOnRef.current;
            if (t.kind === "video") t.enabled = videoOnRef.current;
            pc.addTrack(t, s!);
          });
          if (videoRef.current) { videoRef.current.srcObject = s; await videoRef.current.play().catch(() => {}); }

          await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
          remoteSetRef.current = true;
          for (const c of pendingIceRef.current) { await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {}); }
          pendingIceRef.current = [];
          const ans = await pc.createAnswer();
          await pc.setLocalDescription(ans);
          await sendSignal({ type: "customer-answer", from: myId, to: "admin", sdp: pc.localDescription?.toJSON() });
          setStatus("live");
          setTimeout(() => sendCameraStatus(), 500);
        } catch {
          alert("Camera / Mic ka permission do — bina uske Video + Awaaz nahi jayegi");
          setStatus("waiting");
        }
      }
      if (payload.type === "customer-reject" && payload.to === myId) { setShowReconnect(false); setIsBusy(false); setStatus("rejected"); }
      if (payload.type === "customer-end" && payload.to === myId) {
        try { pcRef.current?.close(); } catch {}
        pcRef.current = null;
        setAdminJoined(false);
        setStatus("waiting");
        setShowReconnect(true);
        setIsBusy(false);
        setConnInfo("⚠ Call kat gaya — Admin Reconnect bhejega to Accept dabao, ya Request Dobara Bhejo");
      }
      if (payload.type === "customer-ice" && payload.to === myId) {
        if (!remoteSetRef.current) pendingIceRef.current.push(payload.candidate);
        else await pcRef.current?.addIceCandidate(new RTCIceCandidate(payload.candidate)).catch(() => {});
      }
    });
    ch.subscribe((s) => { if (s === "SUBSCRIBED") chReadyRef.current = true; });
    return () => { chReadyRef.current = false; void supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const warmCamera = async () => {
    try {
      if (streamRef.current && streamRef.current.getTracks().some(t => t.readyState === "live")) return true;
      const s = await navigator.mediaDevices.getUserMedia({
        video: selCamRef.current ? { deviceId: { exact: selCamRef.current }, width: { ideal: 640 }, height: { ideal: 480 } } : { facingMode: facingRef.current, width: { ideal: 640 }, height: { ideal: 480 } },
        audio: selMicRef.current ? { deviceId: { exact: selMicRef.current }, echoCancellation: true, noiseSuppression: true, autoGainControl: true } : { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      streamRef.current = s;
      return true;
    } catch { return false; }
  };

  const sendRequest = async () => {
    const cleanMobile = mobile.replace(/\D/g, "").slice(-10);
    if (!name.trim()) { alert("Naam dalo"); return; }
    if (cleanMobile.length !== 10) { alert("Sahi 10 digit Mobile No. dalo"); return; }
    try {
      localStorage.setItem("aviraj_customer_name", name.trim());
      localStorage.setItem("aviraj_customer_mobile", cleanMobile);
    } catch {}
    setStatus("waiting");
    setShowReconnect(false);
    setIsBusy(false);
    setIncomingCall(false);
    setConnInfo("Camera chalu ho raha hai…");
    const ok = await warmCamera();
    if (!ok) { alert("Camera / Mic ka permission do — bina uske Video + Awaaz nahi jayegi"); setStatus("form"); return; }
    setConnInfo("Request Admin ko bheji ja rahi hai…");
    await sendSignal({ type: "customer-request", from: myId, name: name.trim(), mobile: cleanMobile, customerId, at: Date.now() });
    setTimeout(() => { void sendSignal({ type: "customer-request", from: myId, name: name.trim(), mobile: cleanMobile, customerId, at: Date.now() }); }, 2000);
    setConnInfo("⏳ Admin Allow karega tabhi Live hoga…");
  };

  const resendRequest = async () => {
    setShowReconnect(false);
    setIsBusy(false);
    setConnInfo("Request dobara bhej raha hu…");
    await sendSignal({ type: "customer-request", from: myId, name: name.trim(), mobile: mobile.replace(/\D/g, "").slice(-10), customerId, at: Date.now() });
  };

  const acceptReconnect = async () => {
    setShowReconnect(false);
    setConnInfo("✅ Accept kiya — Admin jud raha hai…");
    await sendSignal({ type: "customer-reconnect-ok", from: myId, to: "admin", customerId });
  };

  const acceptIncomingCall = async () => {
    setIncomingCall(false);
    await sendSignal({ type: "customer-call-accepted", from: myId, to: "admin", customerId, name, mobile });
    setStatus("waiting");
    setConnInfo("✅ Accept kiya — Admin jud raha hai…");
  };

  // ✅ PC/Laptop me Camera Dropdown se badlo, Mobile me Front/Back
  const changeCameraDevice = async (deviceId: string) => {
    setSelCam(deviceId);
    selCamRef.current = deviceId;
    try {
      const newVideo = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: deviceId }, width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
      const newTrack = newVideo.getVideoTracks()[0]!;
      const sender = pcRef.current?.getSenders().find(x => x.track?.kind === "video");
      if (sender) await sender.replaceTrack(newTrack);
      const oldVideo = streamRef.current?.getVideoTracks()[0];
      try { oldVideo?.stop(); } catch {}
      if (streamRef.current) { streamRef.current.removeTrack(oldVideo!); streamRef.current.addTrack(newTrack); }
      if (videoRef.current && streamRef.current) { videoRef.current.srcObject = streamRef.current; await videoRef.current.play().catch(() => {}); }
      sendCameraStatus();
    } catch {}
  };

  const switchCamera = async () => {
    if (isDesktop && camList.length > 1) {
      const idx = camList.findIndex(c => c.deviceId === selCam);
      const next = camList[(idx + 1) % camList.length]!;
      await changeCameraDevice(next.deviceId);
      return;
    }
    const next = facing === "user" ? "environment" : "user";
    setFacing(next);
    facingRef.current = next;
    try {
      const newVideo = await navigator.mediaDevices.getUserMedia({ video: { facingMode: next, width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
      const newTrack = newVideo.getVideoTracks()[0]!;
      const sender = pcRef.current?.getSenders().find(x => x.track?.kind === "video");
      if (sender) await sender.replaceTrack(newTrack);
      const oldVideo = streamRef.current?.getVideoTracks()[0];
      try { oldVideo?.stop(); } catch {}
      if (streamRef.current) { streamRef.current.removeTrack(oldVideo!); streamRef.current.addTrack(newTrack); }
      if (videoRef.current && streamRef.current) { videoRef.current.srcObject = streamRef.current; await videoRef.current.play().catch(() => {}); }
      sendCameraStatus();
    } catch { alert("Camera badal nahi paya — dobara try karo"); }
  };

  const toggleMic = () => {
    const next = !micOn;
    setMicOn(next);
    streamRef.current?.getAudioTracks().forEach(t => t.enabled = next);
    sendCameraStatus();
  };

  const toggleVideo = () => {
    const next = !videoOn;
    setVideoOn(next);
    streamRef.current?.getVideoTracks().forEach(t => t.enabled = next);
    sendCameraStatus();
  };

  const takePhoto = () => {
    const v = videoRef.current;
    if (!v) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth || 640; c.height = v.videoHeight || 480;
    c.getContext("2d")?.drawImage(v, 0, 0, c.width, c.height);
    const data = c.toDataURL("image/jpeg", 0.9);
    setPhoto(data);
    void sendSignal({ type: "customer-photo", from: myId, to: "admin", photo: data });
    alert("Photo Admin ko bhej di ✅");
  };

  const sendDocument = (f: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const data = String(reader.result || "");
      void sendSignal({ type: "customer-photo", from: myId, to: "admin", photo: data, fileName: f.name });
      alert(`${f.name} — Admin ko bhej diya ✅`);
    };
    reader.readAsDataURL(f);
  };

  const endCall = () => {
    void sendSignal({ type: "customer-end", from: myId, to: "admin" });
    try { pcRef.current?.close(); } catch {}
    pcRef.current = null;
    try { streamRef.current?.getTracks().forEach(t => t.stop()); } catch {}
    streamRef.current = null;
    adminVideoStreamRef.current = null;
    adminAudioStreamRef.current = null;
    setStatus("form");
    setAdminJoined(false);
    setShowReconnect(false);
    setIsBusy(false);
    setIncomingCall(false);
  };

  if (status === "form") {
    return (
      <div className="grid min-h-dvh place-items-center bg-brand p-4">
        <div className="w-full max-w-sm rounded-2xl bg-card p-6">
          {incomingCall && (
            <div className="mb-4 animate-pulse rounded-xl bg-emerald-600 p-4 text-center text-white">
              <p className="text-xl font-bold">📞 Admin Call kar raha hai</p>
              <p className="mt-1 text-sm">Admin tumse baat karna chahta hai</p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <Button className="bg-white text-emerald-700" onClick={acceptIncomingCall}>✅ Accept</Button>
                <Button variant="outline" className="text-white" onClick={() => { setIncomingCall(false); void sendSignal({ type: "customer-call-rejected", from: myId, to: "admin", customerId }); }}>❌ Reject</Button>
              </div>
            </div>
          )}
          <h1 className="text-center font-display text-2xl font-bold">CUSTOMER LIVE</h1>
          <p className="mt-1 text-center text-sm text-muted-foreground">Naam + Mobile likho, Admin Allow karega</p>
          <p className="mt-2 rounded-md bg-[#eef4f3] px-2 py-1.5 text-center text-xs font-bold text-[#1f5a50]">🆔 Tumhari ID: {customerId}<br /><span className="font-normal">Dobara isi App se aoge to yahi ID rahegi — Admin tumhe pehchan lega</span></p>
          <Input className="mt-4" placeholder="Apna Naam *" value={name} onChange={e => setName(e.target.value)} />
          <Input className="mt-3" placeholder="Mobile No. — 10 digit *" inputMode="numeric" value={mobile} onChange={e => setMobile(e.target.value.replace(/\D/g, "").slice(0, 10))} />
          <p className="mt-1 text-xs text-muted-foreground">Mobile sirf Admin ko dikhega, taki Admin wapas call kar sake.</p>
          {isDesktop && (
            <div className="mt-3 space-y-2">
              <label className="text-xs font-bold">🎥 Camera — PC / Laptop</label>
              <select className="w-full rounded-md border p-2 text-sm" value={selCam} onChange={e => { setSelCam(e.target.value); selCamRef.current = e.target.value; }}>
                {camList.map((c, i) => <option key={c.deviceId} value={c.deviceId}>{c.label || `Camera ${i + 1}`}</option>)}
              </select>
              <label className="text-xs font-bold">🎤 Mic — PC / Laptop</label>
              <select className="w-full rounded-md border p-2 text-sm" value={selMic} onChange={e => { setSelMic(e.target.value); selMicRef.current = e.target.value; }}>
                {micList.map((m, i) => <option key={m.deviceId} value={m.deviceId}>{m.label || `Mic ${i + 1}`}</option>)}
              </select>
              <p className="text- text-muted-foreground">PC me 2 Camera hai to yahan se Laptop Camera / USB Webcam choose karo.</p>
            </div>
          )}
          <Button className="mt-3 w-full" size="lg" onClick={sendRequest}>REQUEST BHEJO</Button>
        </div>
      </div>
    );
  }

  if (status === "waiting") {
    return (
      <div className="grid min-h-dvh place-items-center bg-brand p-4 text-center text-white">
        <div className="w-full max-w-sm">
          <p className="text-2xl font-bold">⏳ Wait karo…</p>
          <p className="mt-2 opacity-80">Admin tumhari Request dekh raha hai — {name}</p>
          <p className="mt-1 text-sm opacity-70">🆔 {customerId} · 📱 {mobile}</p>
          <p className="mt-1 text-xs opacity-70">{connInfo}</p>
          {isBusy && (
            <div className="mt-4 rounded-xl bg-white/10 p-3 text-left">
              <p className="text-base font-bold">🙏 Admin aap se jald contact karega</p>
              <p className="mt-1 text-sm opacity-90">Admin abhi dusre Customer se baat kar raha hai.</p>
              <p className="mt-1 text-sm opacity-90">Kripya App band mat karo, Waiting me raho — aapki baari aate hi Admin aapko jod lega.</p>
            </div>
          )}
          {showReconnect && <Button className="mt-4 w-full bg-[#22c55e] text-white" size="lg" onClick={acceptReconnect}>✅ Accept — Admin se Dobara Judo</Button>}
          <Button className="mt-4 w-full" variant="outline" onClick={resendRequest}>Request Dobara Bhejo</Button>
          <Button className="mt-2 w-full" variant="outline" onClick={() => { setShowReconnect(false); setIsBusy(false); setStatus("form"); }}>Wapas Jao</Button>
        </div>
      </div>
    );
  }

  if (status === "rejected") {
    return (
      <div className="grid min-h-dvh place-items-center bg-brand p-4 text-center text-white">
        <div><p className="text-2xl font-bold">❌ Admin ne Reject kar diya</p><p className="mt-1 text-sm opacity-80">🆔 {customerId} — Dobara try karo, Admin ko wahi ID dikhegi</p><Button className="mt-4" onClick={() => setStatus("form")}>Dobara Request Bhejo</Button></div>
      </div>
    );
  }

  return (
    <div className="flex h-dvh flex-col bg-black">
      <div className="flex items-center justify-between px-3 py-2 text-white">
        <div>
          <p className="font-bold">🟢 LIVE — {name}</p>
          <p className="text-xs text-white/70">🆔 {customerId} · 📱 {mobile} {adminJoined ? "· ✅ Admin jud gaya" : "· ⏳ Admin jud raha…"}</p>
          <p className="text-xs text-amber-300">{connInfo}</p>
        </div>
        {isDesktop && camList.length > 1 && (
          <select className="rounded-md bg-zinc-800 p-1 text-xs text-white" value={selCam} onChange={e => void changeCameraDevice(e.target.value)}>
            {camList.map((c, i) => <option key={c.deviceId} value={c.deviceId}>{c.label || `Camera ${i + 1}`}</option>)}
          </select>
        )}
      </div>
      <div className="relative min-h-0 flex-1 bg-black">
        <video ref={adminVideoRef} autoPlay playsInline className="h-full w-full object-contain" />
        {!adminJoined && (
          <div className="absolute inset-0 grid place-items-center text-center text-white/70">
            <p>⏳ Admin ka Video aa raha hai…<br /><span className="text-xs">2-3 sec wait karo</span></p>
          </div>
        )}
        <div className="absolute bottom-2 right-2 h-36 w-28 overflow-hidden rounded-xl border-2 border-white/80 bg-zinc-900 shadow-lg">
          <video ref={videoRef} autoPlay playsInline muted className="h-full w-full object-contain" />
          <span className="absolute left-1 top-1 rounded bg-black/60 px-1 text- font-bold text-white">TUM</span>
        </div>
        <span className="absolute left-2 top-2 rounded bg-black/60 px-2 py-0.5 text-xs font-bold text-white">👨💼 ADMIN</span>
      </div>
      <audio ref={adminAudioRef} autoPlay playsInline controls className="w-full" />
      {adminJoined && <p className="px-3 py-1 text-center text-xs text-emerald-300">Agar awaaz na aaye to Audio ke Play ▶ dabao.</p>}
      <div className="grid grid-cols-2 gap-2 p-3">
        <Button onClick={toggleVideo}>{videoOn ? "📷 Video ON" : "📷 Video OFF"}</Button>
        <Button onClick={toggleMic}>{micOn ? "🎤 Mic ON" : "🎤 Mic OFF"}</Button>
      </div>
      <div className="grid grid-cols-3 gap-2 px-3 pb-3">
        <Button onClick={switchCamera}>🔄 Camera Badlo {isDesktop ? "(PC Camera)" : facing === "user" ? "(Front)" : "(Back)"}</Button>
        <Button onClick={takePhoto}>📸 Photo Khicho</Button>
        <Button onClick={() => fileRef.current?.click()}>📁 Document</Button>
      </div>
      <input ref={fileRef} type="file" accept="image/*,.pdf" className="hidden" onChange={e => {
        const f = e.target.files?.[0];
        if (f) sendDocument(f);
        if (e.target) e.target.value = "";
      }} />
      {photo && <img src={photo} className="mx-3 mb-3 w-[calc(100%-24px)] rounded-xl" alt="Customer photo" />}
      <div className="px-3 pb-4">
        <Button variant="destructive" className="w-full" onClick={endCall}>Call Kaato</Button>
      </div>
    </div>
  );
}