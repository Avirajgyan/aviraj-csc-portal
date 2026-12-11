import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";

type Req = { from: string; name: string; mobile: string; customerId: string; at: number; queued?: boolean };
type Contact = { customer_id: string; name: string; mobile: string; last_call_at: string; total_calls: number };

const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "turn:openrelay.metered.ca:80", username: "openrelayproject", credential: "openrelayproject" },
  { urls: "turn:openrelay.metered.ca:443", username: "openrelayproject", credential: "openrelayproject" },
  { urls: "turn:openrelay.metered.ca:443?transport=tcp", username: "openrelayproject", credential: "openrelayproject" },
];

export function CustomerLiveCard() {
  const [reqs, setReqs] = useState<Req[]>([]);
  const [liveWith, setLiveWith] = useState<Req | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [connInfo, setConnInfo] = useState("—");
  const [adminMicMuted, setAdminMicMuted] = useState(false);
  const [fullVideo, setFullVideo] = useState(false);
  const [disconnected, setDisconnected] = useState(false);

  // 📷 Customer Camera Status — Admin ko pata chalega ON hai ya OFF
  const [custCamOn, setCustCamOn] = useState<boolean | null>(null);
  const [custFacing, setCustFacing] = useState("");

  // 📒 Contact List — History, Duplicate nahi hoga
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [search, setSearch] = useState("");
  const [callingId, setCallingId] = useState<string | null>(null);
  const [showContacts, setShowContacts] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const chRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const chReadyRef = useRef(false);
  const liveWithRef = useRef<Req | null>(null);
  liveWithRef.current = liveWith;
  const remoteVideoStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioStreamRef = useRef<MediaStream | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const remoteSetRef = useRef(false);
  const adminMicMutedRef = useRef(false);
  adminMicMutedRef.current = adminMicMuted;
  const allowingRef = useRef(false);
  const [adminSession] = useState(() => {
    try {
      let v = sessionStorage.getItem("aviraj_admin_session");
      if (!v) { v = `admin-${Math.random().toString(36).slice(2, 8)}`; sessionStorage.setItem("aviraj_admin_session", v); }
      return v;
    } catch { return `admin-${Math.random().toString(36).slice(2, 8)}`; }
  });
  const lastReqRef = useRef<Req | null>(null);

  const sendSignal = async (payload: any) => {
    let n = 0;
    while (!chReadyRef.current && n < 20) { await new Promise(r => setTimeout(r, 100)); n++; }
    try { await chRef.current?.send({ type: "broadcast", event: "signal", payload }); } catch {}
  };

  // 📒 Contact List Load + Live Update
  const loadContacts = async () => {
    const { data } = await supabase.from("customer_contacts").select("*").order("last_call_at", { ascending: false });
    if (data) setContacts(data as Contact[]);
  };

  useEffect(() => {
    void loadContacts();
    const ch = supabase.channel("customer-contacts-v1")
      .on("postgres_changes", { event: "*", schema: "public", table: "customer_contacts" }, () => void loadContacts())
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, []);

  // 📒 Contact Save — Mobile UNIQUE hai, isliye Duplicate nahi hoga, sirf Count badhega
  const saveContact = async (r: { name: string; mobile: string; customerId: string }) => {
    if (!r.mobile) return;
    try {
      const { data: old } = await supabase.from("customer_contacts").select("total_calls").eq("mobile", r.mobile).maybeSingle();
      if (old) {
        await supabase.from("customer_contacts").update({
          name: r.name, customer_id: r.customerId,
          total_calls: (old.total_calls || 1) + 1, last_call_at: new Date().toISOString(),
        }).eq("mobile", r.mobile);
      } else {
        await supabase.from("customer_contacts").insert({
          customer_id: r.customerId, name: r.name, mobile: r.mobile,
          total_calls: 1, last_call_at: new Date().toISOString(),
        });
      }
    } catch {}
    void loadContacts();
  };

  // 📞 Admin se Customer ko App par Call — Customer ke App par Ring jayegi
  const callCustomer = async (c: Contact) => {
    setCallingId(c.customer_id);
    try {
      const ch = supabase.channel("customer-incoming-call-v1", { config: { broadcast: { self: false } } });
      await ch.subscribe();
      await ch.send({ type: "broadcast", event: "signal", payload: { type: "admin-call-customer", customerId: c.customer_id, mobile: c.mobile, name: c.name } });
      await supabase.removeChannel(ch);
      setConnInfo(`📞 ${c.name} ko Call ja rahi hai — Customer ke App par Ring bajegi…`);
      setTimeout(() => setCallingId(null), 15000);
    } catch {
      setCallingId(null);
      setConnInfo("❌ Call nahi gayi — dobara try karo");
    }
  };

  useEffect(() => {
    const ch = supabase.channel("customer-live-v1", { config: { broadcast: { self: false } } });
    chRef.current = ch;
    ch.on("broadcast", { event: "signal" }, async ({ payload }: { payload: any }) => {
      // ✅ KISI AUR SYSTEM NE CALL UTHA LI — Is System par Ring turant band, Request list se hatao
      if (payload.type === "customer-accepted" && payload.owner !== adminSession) {
        setReqs(p => p.filter(r => r.from !== payload.from));
        window.dispatchEvent(new CustomEvent("customer-live-request", { detail: { count: 0 } }));
        document.getElementById("customer-ring-box")?.classList.add("hidden");
        return;
      }
      // 📷 Customer ne Call ke dauran Camera ON/OFF ya Front/Back badla — Admin ko dikhao
      if (payload.type === "customer-camera-status" && payload.customerId === liveWithRef.current?.customerId) {
        setCustCamOn(typeof payload.camOn === "boolean" ? payload.camOn : null);
        setCustFacing(payload.facing === "environment" ? "Back Camera" : payload.facing === "user" ? "Front Camera" : "");
        return;
      }
      if (payload.type === "customer-request") {
        // 📒 Request aate hi Contact List me Save — History ban jayegi, Duplicate nahi hoga
        void saveContact({ name: payload.name || "Customer", mobile: payload.mobile || "", customerId: payload.customerId || "—" });
        // ✅ Admin pehle se kisi se baat kar raha hai — Naye Customer ko Busy bhejo, Queue me rakho, Ring mat bajao
        if (liveWithRef.current) {
          void sendSignal({ type: "customer-busy", from: "admin", to: payload.from, customerId: payload.customerId });
          setReqs(p => p.find(r => r.from === payload.from) ? p : [...p, {
            from: payload.from, name: payload.name || "Customer",
            mobile: payload.mobile || "", customerId: payload.customerId || "—", at: payload.at || Date.now(), queued: true,
          }]);
          return;
        }
        setReqs(p => p.find(r => r.from === payload.from) ? p : [...p, {
          from: payload.from, name: payload.name || "Customer",
          mobile: payload.mobile || "", customerId: payload.customerId || "—", at: payload.at || Date.now(),
        }]);
      }
      if (payload.type === "customer-answer" && payload.from === liveWithRef.current?.from) {
        try {
          await pcRef.current?.setRemoteDescription(new RTCSessionDescription(payload.sdp));
          remoteSetRef.current = true;
          for (const c of pendingIceRef.current) { await pcRef.current?.addIceCandidate(new RTCIceCandidate(c)).catch(() => {}); }
          pendingIceRef.current = [];
          setDisconnected(false);
          setConnInfo("✅ Answer mil gaya — Jud raha hai…");
        } catch { setConnInfo("❌ Answer lagane me dikkat — Dobara Jodo dabao"); }
      }
      if (payload.type === "customer-ice" && payload.from === liveWithRef.current?.from) {
        if (!remoteSetRef.current) pendingIceRef.current.push(payload.candidate);
        else await pcRef.current?.addIceCandidate(new RTCIceCandidate(payload.candidate)).catch(() => {});
      }
      if (payload.type === "customer-photo" && payload.from === liveWithRef.current?.from) setPhoto(payload.photo);
      if (payload.type === "customer-end" && payload.from === liveWithRef.current?.from) endCallSilent();
      if (payload.type === "customer-reconnect-ok" && payload.from === liveWithRef.current?.from) {
        setDisconnected(false);
        setConnInfo("✅ Customer ne Reconnect Accept kiya — Nayi PC se jud raha hai…");
        const r = liveWithRef.current || lastReqRef.current;
        if (r) void startCall(r, true);
      }
    });
    ch.subscribe((s) => { if (s === "SUBSCRIBED") chReadyRef.current = true; });
    return () => { chReadyRef.current = false; void supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // ✅ Queue wale Customer par Ring mat bajao — sirf pehli Request par Ring
    const pending = reqs.filter(r => r.from !== liveWith?.from && !r.queued);
    window.dispatchEvent(new CustomEvent("customer-live-request", { detail: { count: pending.length } }));
    const box = document.getElementById("customer-ring-box");
    if (pending.length > 0) box?.classList.remove("hidden");
    else box?.classList.add("hidden");
  }, [reqs, liveWith]);

  const setCscMuteForThisSystem = (mute: boolean) => {
    window.dispatchEvent(new CustomEvent("customer-live-active", { detail: { active: mute, owner: adminSession } }));
  };

  const endCallSilent = () => {
    try { pcRef.current?.close(); } catch {}
    pcRef.current = null;
    try { localStreamRef.current?.getTracks().forEach(t => t.stop()); } catch {}
    localStreamRef.current = null;
    remoteVideoStreamRef.current = null;
    remoteAudioStreamRef.current = null;
    remoteSetRef.current = false;
    pendingIceRef.current = [];
    allowingRef.current = false;
    setLiveWith(null);
    setPhoto(null);
    setConnInfo("—");
    setFullVideo(false);
    setDisconnected(false);
    setCustCamOn(null);
    setCustFacing("");
    if (videoRef.current) videoRef.current.srcObject = null;
    if (audioRef.current) audioRef.current.srcObject = null;
    setCscMuteForThisSystem(false);
    window.dispatchEvent(new CustomEvent("customer-live-request", { detail: { count: 0 } }));
    // ✅ Pehli Call khatam — Queue wale ko ab Ring bajega, Admin use utha sakta hai
    setReqs(p => p.map(r => ({ ...r, queued: false })));
  };

  const startCall = async (r: Req, isReconnect = false) => {
    if (allowingRef.current && !isReconnect) return;
    allowingRef.current = true;
    lastReqRef.current = r;
    setDisconnected(false);
    setConnInfo(isReconnect ? "🔄 Reconnect — Nayi PC se jud raha hai…" : "Jud raha hai… Offer bhej raha hu…");
    setLiveWith(r);
    setCustCamOn(true);
    setCustFacing("");
    setReqs(p => p.filter(x => x.from !== r.from));
    window.dispatchEvent(new CustomEvent("customer-live-request", { detail: { count: 0 } }));
    setCscMuteForThisSystem(true);
    // ✅ DUSRE SYSTEM KO BATAO — Maine Call utha li, tumhara Ring band karo
    if (!isReconnect) void sendSignal({ type: "customer-accepted", from: r.from, customerId: r.customerId, owner: adminSession });

    try { pcRef.current?.close(); } catch {}
    pcRef.current = null;
    try { localStreamRef.current?.getTracks().forEach(t => t.stop()); } catch {}
    localStreamRef.current = null;
    pendingIceRef.current = [];
    remoteSetRef.current = false;
    remoteVideoStreamRef.current = new MediaStream();
    remoteAudioStreamRef.current = new MediaStream();
    if (videoRef.current) videoRef.current.srcObject = remoteVideoStreamRef.current;
    if (audioRef.current) { audioRef.current.srcObject = remoteAudioStreamRef.current; audioRef.current.volume = 1; audioRef.current.muted = false; }

    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    pcRef.current = pc;
    pc.ontrack = (e) => {
      const track = e.track;
      if (track.kind === "video") {
        remoteVideoStreamRef.current?.addTrack(track);
        if (videoRef.current) { videoRef.current.srcObject = remoteVideoStreamRef.current; videoRef.current.play().catch(() => {}); }
        setCustCamOn(true);
        setConnInfo("✅ Video aa gayi — Awaaz ka intezaar…");
      }
      if (track.kind === "audio") {
        remoteAudioStreamRef.current?.addTrack(track);
        if (audioRef.current) { audioRef.current.srcObject = remoteAudioStreamRef.current; audioRef.current.play().catch(() => {}); }
        setConnInfo("✅ Awaaz aa gayi — Baat karo");
      }
    };
    pc.onconnectionstatechange = () => {
      setConnInfo(`Connection: ${pc.connectionState}`);
      if (pc.connectionState === "connected") { setDisconnected(false); setConnInfo("✅ Jud gaya — Baat karo"); }
      if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
        setDisconnected(true);
        setConnInfo("❌ Net se Call kat gaya — Reconnect dabao");
      }
    };
    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === "failed") { setDisconnected(true); setConnInfo("❌ Net / TURN FAIL — Reconnect dabao"); }
      if (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") { setDisconnected(false); setConnInfo("✅ Jud gaya — Baat karo"); }
    };
    pc.onicecandidate = (e) => {
      if (e.candidate) void sendSignal({ type: "customer-ice", from: "admin", to: r.from, candidate: e.candidate.toJSON() });
    };

    let s: MediaStream | null = null;
    try { s = await navigator.mediaDevices.getUserMedia({ video: true, audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch { try { s = await navigator.mediaDevices.getUserMedia({ video: false, audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); } catch { s = null; } }
    if (s) {
      localStreamRef.current = s;
      s.getTracks().forEach(t => { if (t.kind === "audio") t.enabled = !adminMicMutedRef.current; pc.addTrack(t, s!); });
    } else {
      try { pc.addTransceiver("video", { direction: "recvonly" }); } catch {}
      try { pc.addTransceiver("audio", { direction: "recvonly" }); } catch {}
    }
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await sendSignal({ type: "customer-offer", from: "admin", to: r.from, sdp: pc.localDescription?.toJSON(), owner: adminSession });
      setTimeout(() => { if (pcRef.current === pc && !remoteSetRef.current) void sendSignal({ type: "customer-offer", from: "admin", to: r.from, sdp: pc.localDescription?.toJSON(), owner: adminSession }); }, 2000);
    } catch { setConnInfo("❌ Offer bhejne me dikkat — Dobara Jodo dabao"); }
    allowingRef.current = false;
  };

  const allow = (r: Req) => void startCall(r, false);

  const reconnect = async () => {
    const r = liveWithRef.current || lastReqRef.current;
    if (!r) return;
    setDisconnected(false);
    setConnInfo("🔄 Reconnect bhej raha hu — Customer ke App par Accept aayega…");
    await sendSignal({ type: "customer-reconnect", from: "admin", to: r.from, name: r.name, customerId: r.customerId, owner: adminSession });
  };

  const toggleAdminMicForCustomer = async () => {
    const next = !adminMicMuted;
    setAdminMicMuted(next);
    if (localStreamRef.current) { localStreamRef.current.getAudioTracks().forEach(t => { t.enabled = !next; }); return; }
    if (!next) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: false, audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        localStreamRef.current = s;
        s.getAudioTracks().forEach(t => { try { pcRef.current?.addTrack(t, s); } catch {} });
      } catch { setAdminMicMuted(true); }
    }
  };

  const reject = (r: Req) => {
    void sendSignal({ type: "customer-reject", from: "admin", to: r.from });
    setReqs(p => p.filter(x => x.from !== r.from));
  };

  const endCall = () => {
    if (liveWith) void sendSignal({ type: "customer-end", from: "admin", to: liveWith.from });
    endCallSilent();
  };

  const retryOffer = async () => {
    if (!liveWith) return;
    void startCall(liveWith, true);
  };

  const filteredContacts = contacts.filter(c =>
    c.name.toLowerCase().includes(search.toLowerCase()) || c.mobile.includes(search)
  );

  return (
    <section className="rounded-2xl bg-white p-3 shadow-lg ring-1 ring-black/5">
      <div className="flex items-center justify-between">
        <h3 className="font-display text-lg font-bold text-[#1f5a50]">CUSTOMER LIVE 🟢</h3>
        <button onClick={() => setShowContacts(!showContacts)} className="rounded-full bg-[#1f5a50] px-3 py-1.5 text-xs font-bold text-white">
          📒 Contacts ({contacts.length}) {showContacts ? "▲" : "▼"}
        </button>
      </div>

      {/* 📒 CONTACT LIST — History + App Call */}
      {showContacts && (
        <div className="mt-2 rounded-xl bg-[#eef4f3] p-2.5">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Naam ya Mobile se dhoondo…"
            className="w-full rounded-lg border bg-white px-3 py-2 text-sm outline-none"
          />
          <div className="mt-2 max-h- space-y-2 overflow-y-auto">
            {filteredContacts.length === 0 && <p className="py-3 text-center text-sm text-muted-foreground">Abhi koi Customer Register nahi hua</p>}
            {filteredContacts.map((c) => (
              <div key={c.mobile} className="flex items-center gap-2 rounded-xl bg-white p-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{c.name}</p>
                  <p className="text-xs text-muted-foreground">{c.mobile} · {c.customer_id}</p>
                  <p className="text- text-muted-foreground">
                    {c.total_calls} baar baat hui · Aakhri: {new Date(c.last_call_at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                  </p>
                </div>
                <button
                  disabled={callingId === c.customer_id}
                  onClick={() => void callCustomer(c)}
                  className={`shrink-0 rounded-full px-3 py-2 text-xs font-bold text-white ${callingId === c.customer_id ? "bg-zinc-400" : "bg-green-600"}`}
                >
                  {callingId === c.customer_id ? "📞 Ja rahi…" : "📞 App Call"}
                </button>
              </div>
            ))}
          </div>
          <p className="mt-1 text- text-muted-foreground">Same Mobile dubara nahi aayega · Call Customer ke isi App par jayegi, Mobile Number par nahi</p>
        </div>
      )}

      {reqs.length === 0 && !liveWith && <p className="mt-1 text-sm text-muted-foreground">Koi Customer Request nahi hai…</p>}
      {reqs.map(r => (
        <div key={r.from} className="mt-2 rounded-md bg-secondary/50 p-2">
          <p className="font-bold">{r.name} {r.queued && <span className="rounded bg-amber-200 px-1 text-xs">⏳ Waiting me</span>}</p>
          <p className="text-xs">🆔 ID: <b>{r.customerId}</b></p>
          <p className="text-xs">📱 Mobile: <b>{r.mobile || "—"}</b></p>
          {r.queued && <p className="text-xs text-amber-700">Pehli Call chal rahi hai — ye Customer Waiting me hai</p>}
          <div className="mt-2 flex flex-wrap gap-2">
            {!r.queued && <Button size="sm" className="bg-[#22c55e] text-white" onClick={() => allow(r)}>Allow ✅</Button>}
            <Button size="sm" variant="destructive" onClick={() => reject(r)}>Reject ❌</Button>
            {r.mobile && <a href={`tel:${r.mobile}`} className="inline-flex items-center rounded-md bg-[#1f5a50] px-3 py-1.5 text-xs font-bold text-white">📞 Call Karo</a>}
            {r.mobile && <a href={`https://wa.me/91${r.mobile}`} target="_blank" rel="noreferrer" className="inline-flex items-center rounded-md bg-[#25D366] px-3 py-1.5 text-xs font-bold text-white">WhatsApp</a>}
          </div>
        </div>
      ))}
      {liveWith && (
        <div className="mt-2">
          <p className="text-sm font-bold text-[#22c55e]">🟢 LIVE — {liveWith.name} se baat ho rahi hai</p>
          <p className="text-xs">🆔 ID: <b>{liveWith.customerId}</b> · 📱 <b>{liveWith.mobile || "—"}</b></p>
          <p className="text-xs font-bold">Status: {connInfo}</p>

          {/* 📷 Customer Camera Status — Admin ko turant pata chalega */}
          <div className={`mt-1.5 flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-bold text-white ${custCamOn ? "bg-green-600" : custCamOn === false ? "bg-red-600" : "bg-zinc-600"}`}>
            <span>{custCamOn === null ? "📷 Camera: Pata nahi — Customer se poochho" : custCamOn ? "📷 Customer Camera ON hai" : "📷❌ Customer Camera OFF hai — Customer ne Band kiya"}</span>
            {custCamOn && custFacing && <span>· {custFacing}</span>}
          </div>

          <p className="mt-1 text-xs text-muted-foreground">🔇 CSC Mute — sirf is System par. Dusre PC par CSC ki awaaz ON rahegi.</p>
          <div className={fullVideo ? "fixed inset-0 z-[9999] flex flex-col bg-black p-2" : "relative mt-2"}>
            <video ref={videoRef} autoPlay playsInline className={fullVideo ? "h-full w-full flex-1 object-contain" : "aspect-video w-full rounded-md bg-black object-contain"} />
            {!custCamOn && custCamOn !== null && (
              <div className="absolute inset-0 grid place-items-center bg-black/70 text-center text-white">
                <p className="font-bold">📷❌ Customer ne Camera Band kiya hai<br /><span className="text-xs font-normal">Customer ke Camera ON karne ka intezaar…</span></p>
              </div>
            )}
            <Button size="sm" variant="outline" className="absolute right-2 top-2" onClick={() => setFullVideo(!fullVideo)}>{fullVideo ? "✖ Chhota Karo" : "⛶ Full Screen"}</Button>
          </div>
          <audio ref={audioRef} autoPlay playsInline controls className="mt-1 w-full" />
          {disconnected && (
            <div className="mt-2 rounded-md bg-amber-100 p-2 text-center">
              <p className="text-sm font-bold text-amber-800">⚠ Net se Call kat gaya</p>
              <Button className="mt-2 w-full bg-[#22c55e] text-white" onClick={reconnect}>🔄 Reconnect — Usi Customer ko Jodo</Button>
            </div>
          )}
          {photo && <><p className="mt-2 text-sm font-bold">Customer ne Photo / Document bheja:</p><img src={photo} className="mt-1 w-full rounded-md" alt="Customer photo" /><a href={photo} download={`customer-${liveWith.customerId}-photo.jpg`} className="mt-1 inline-block text-sm text-primary underline">Download Photo / Document</a></>}
          <div className="mt-2 flex gap-2">
            <Button variant="outline" className="flex-1" onClick={retryOffer}>🔄 Dobara Jodo</Button>
            <Button variant={adminMicMuted ? "destructive" : "outline"} className="flex-1" onClick={toggleAdminMicForCustomer}>{adminMicMuted ? "🔇 Mera Mic OFF" : "🎙 Mera Mic ON"}</Button>
          </div>
          <Button variant="destructive" className="mt-2 w-full" onClick={endCall}>Call Kaato</Button>
        </div>
      )}
    </section>
  );
}