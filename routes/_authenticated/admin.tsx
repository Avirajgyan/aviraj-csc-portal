import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Suspense, useEffect, useRef, useState } from "react";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Activity, Bell, BellOff, LogOut, Mic, MicOff, PhoneOff, RefreshCw, ShieldAlert, Wifi, WifiOff, Lock, Unlock } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useEngine } from "@/hooks/use-engine";
import { AdminEngine, type AdminSnapshot, type ConnState } from "@/lib/admin-engine";
import { controlQuery, isAdminQuery, leadsQuery, tokensQuery } from "@/lib/admin-queries";
import { CamTile, type TileSize } from "@/components/admin/CamTile";
import { CscControlCard, MyControlCard } from "@/components/admin/ControlPanel";
import { TokenList } from "@/components/admin/TokenList";
import { LeadList } from "@/components/admin/LeadList";
import { DiagPanel } from "@/components/admin/DiagPanel";
import { CustomerLiveCard } from "@/components/CustomerLiveCard";
import { workLabel } from "@/lib/csc";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/admin")({
  head: () => ({
    meta: [
      { title: "Admin Control — Aviraj Gyan Setu CSC" },
      { name: "description", content: "CSC ko kahin se bhi dekho, suno aur control karo. Token aur lead list live." },
      { property: "og:title", content: "Admin Control — Aviraj Gyan Setu CSC" },
      { property: "og:description", content: "CSC ko kahin se bhi dekho, suno aur control karo. Token aur lead list live." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: async ({ context }) => {
    const isAdmin = await context.queryClient.ensureQueryData(isAdminQuery);
    if (isAdmin) {
      await Promise.all([
        context.queryClient.ensureQueryData(tokensQuery),
        context.queryClient.ensureQueryData(leadsQuery),
        context.queryClient.ensureQueryData(controlQuery),
      ]);
    }
    return { isAdmin };
  },
  component: AdminPage,
});

const CONN_LABEL: Record<ConnState, string> = {
  waiting: "CSC ka intezaar…",
  connecting: "Jud raha hai…",
  connected: "LIVE Juda Hai",
  reconnecting: "Dobara jud raha…",
  rejected: "Access nahi mila",
  offline: "Net nahi hai",
};

function beep() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    [0, 0.22].forEach((t) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.25, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.18);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + t);
      o.stop(ctx.currentTime + t + 0.2);
    });
    setTimeout(() => void ctx.close(), 800);
  } catch {
    /* ignore */
  }
}

function useTokenAlerts() {
  const qc = useQueryClient();
  const { data: tokens } = useSuspenseQuery(tokensQuery);
  const seen = useRef<Set<string> | null>(null);

  useEffect(() => {
    const ch = supabase
      .channel(`admin-data-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "customer_tokens" }, () =>
        qc.invalidateQueries({ queryKey: tokensQuery.queryKey }),
      )
      .on("postgres_changes", { event: "*", schema: "public", table: "leads" }, () =>
        qc.invalidateQueries({ queryKey: leadsQuery.queryKey }),
      )
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "csc_control" }, (p) =>
        qc.setQueryData(controlQuery.queryKey, p.new as never),
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(ch);
    };
  }, [qc]);

  useEffect(() => {
    if (!seen.current) {
      seen.current = new Set(tokens.map((t) => t.id));
      return;
    }
    const fresh = tokens.filter((t) => !seen.current!.has(t.id));
    fresh.forEach((t) => {
      seen.current!.add(t.id);
      toast.success(`🔔 Naya Token ${t.token_code}`, {
        description: `${t.customer_name} · ${t.mobile} · ${workLabel(t.work_type)}`,
        duration: 15_000,
      });
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        try {
          new Notification(`Naya Token ${t.token_code}`, {
            body: `${t.customer_name} · ${t.mobile} · ${workLabel(t.work_type)}`,
            tag: t.id,
          });
        } catch {
          /* ignore */
        }
      }
    });
    if (fresh.length) beep();
  }, [tokens]);
}

function useCustomerLiveRing() {
  const ringTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioCtx = useRef<AudioContext | null>(null);

  const playRingOnce = () => {
    try {
      if (!audioCtx.current) {
        const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        audioCtx.current = new Ctx();
      }
      const ctx = audioCtx.current;
      void ctx.resume();
      [0, 0.35, 0.7].forEach((t, i) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = "sine";
        o.frequency.value = i === 2 ? 1100 : 880;
        g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
        g.gain.exponentialRampToValueAtTime(0.35, ctx.currentTime + t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.3);
        o.connect(g).connect(ctx.destination);
        o.start(ctx.currentTime + t);
        o.stop(ctx.currentTime + t + 0.32);
      });
      try { navigator.vibrate?.([200, 100, 200, 100, 400]); } catch { /* ignore */ }
    } catch { /* ignore */ }
  };

  const startRing = () => {
    if (ringTimer.current) return;
    playRingOnce();
    ringTimer.current = setInterval(playRingOnce, 2000);
  };

  const stopRing = () => {
    if (ringTimer.current) { clearInterval(ringTimer.current); ringTimer.current = null; }
    try { navigator.vibrate?.(0); } catch { /* ignore */ }
    document.getElementById("customer-ring-box")?.classList.add("hidden");
  };

  useEffect(() => {
    const onRequest = (e: Event) => {
      const count = (e as CustomEvent<{ count: number }>).detail?.count ?? 0;
      if (count > 0) startRing();
      else stopRing();
    };
    const onActive = (e: Event) => {
      if ((e as CustomEvent<{ active: boolean }>).detail?.active) stopRing();
    };
    window.addEventListener("customer-live-request", onRequest as EventListener);
    window.addEventListener("customer-live-active", onActive as EventListener);

    // ✅ FIX — Kisi bhi System ne Call utha li to is System ka Ring turant band
    const ch = supabase.channel("customer-live-ring-stop-v1", { config: { broadcast: { self: false } } });
    ch.on("broadcast", { event: "signal" }, ({ payload }: { payload: any }) => {
      if (payload.type === "customer-accepted") stopRing();
      if (payload.type === "customer-busy") stopRing();
      if (payload.type === "customer-end" || payload.type === "customer-reject") stopRing();
    });
    ch.subscribe();

    return () => {
      window.removeEventListener("customer-live-request", onRequest as EventListener);
      window.removeEventListener("customer-live-active", onActive as EventListener);
      void supabase.removeChannel(ch);
      stopRing();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

function AdminPage() {
  const { isAdmin } = Route.useLoaderData();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const signOut = async () => {
    await qc.cancelQueries();
    qc.clear();
    await supabase.auth.signOut();
    await navigate({ to: "/auth", replace: true });
  };

  if (!isAdmin) {
    return (
      <div className="grid min-h-dvh place-items-center bg-[#f2f7f6] p-6 text-center">
        <div className="max-w-sm space-y-3 rounded-2xl bg-white p-6 shadow-xl ring-1 ring-black/5">
          <ShieldAlert className="mx-auto h-10 w-10 text-destructive" />
          <h1 className="font-display text-2xl font-bold">Admin access nahi hai</h1>
          <p className="text-sm text-muted-foreground">Yeh account admin nahi hai. Sahi admin account se login karein.</p>
          <Button onClick={signOut}>
            <LogOut /> Logout
          </Button>
        </div>
      </div>
    );
  }

  return <AdminDashboard onSignOut={signOut} />;
}

function AdminDashboard({ onSignOut }: { onSignOut: () => void }) {
  const [engine, snap] = useEngine<AdminSnapshot, AdminEngine>(() => new AdminEngine());
  const [size1, setSize1] = useState<TileSize>("md");
  const [size2, setSize2] = useState<TileSize>("md");
  const [notif, setNotif] = useState<NotificationPermission | "unsupported">("default");
  const [showDiag, setShowDiag] = useState(false);
  const [micOn, setMicOn] = useState(true);
  const [callOn, setCallOn] = useState(true);
  useTokenAlerts();
  useCustomerLiveRing();
  const { data: tokens } = useSuspenseQuery(tokensQuery);
  const pending = tokens.filter((t) => t.status === "pending").length;

  const [customerLiveOn, setCustomerLiveOn] = useState(false);
  const [cscMutedInAdmin, setCscMutedInAdmin] = useState(false);
  const savedSpeaker = useRef<boolean | null>(null);

  const [cscLocked, setCscLocked] = useState(true);
  const [cscLockBusy, setCscLockBusy] = useState(false);

  // 🔑 CSC Unlock Password — Sirf Admin badal sakta hai — Default Radha@5566
  const [cscPass, setCscPass] = useState("Radha@5566");
  const [cscPassBusy, setCscPassBusy] = useState(false);

  useEffect(() => {
    supabase.from("csc_control").select("csc_locked, csc_unlock_password").eq("id", 1).maybeSingle().then(({ data }) => {
      if (data && typeof (data as any).csc_locked === "boolean") setCscLocked((data as any).csc_locked);
      if ((data as any)?.csc_unlock_password) setCscPass(String((data as any).csc_unlock_password));
    }).catch(() => {});
  }, []);

  const saveCscPassword = async () => {
    if (!cscPass.trim()) { toast.error("Password khali nahi ho sakta"); return; }
    setCscPassBusy(true);
    try {
      await supabase.from("csc_control").update({ csc_unlock_password: cscPass.trim() }).eq("id", 1);
      toast.success("✅ CSC Password badal gaya — Ab CSC par yahi Password chalega");
    } catch {
      toast.error("Password save nahi hua — dobara try karo");
    }
    setCscPassBusy(false);
  };

  const setCscLock = async (locked: boolean) => {
    setCscLockBusy(true);
    setCscLocked(locked);
    try { await supabase.from("csc_control").update({ csc_locked: locked }).eq("id", 1); } catch {}
    try {
      const ch = supabase.channel("csc-lock-v1", { config: { broadcast: { self: false } } });
      await ch.subscribe();
      await ch.send({ type: "broadcast", event: "signal", payload: { type: "csc-lock", locked } });
      await supabase.removeChannel(ch);
    } catch {}
    toast.success(locked ? "🔒 CSC Screen Lock kar di — Customer ab CSC nahi chala payega" : "🔓 CSC Screen Unlock kar di — Staff kaam kar sakta hai");
    setCscLockBusy(false);
  };

  useEffect(() => {
    setNotif(typeof Notification === "undefined" ? "unsupported" : Notification.permission);
  }, []);

  useEffect(() => {
    const onCustomerLive = (e: Event) => {
      const active = (e as CustomEvent<{ active: boolean }>).detail?.active ?? false;
      setCustomerLiveOn(active);
      const eng = engine as unknown as Record<string, unknown>;

      if (active) {
        if (savedSpeaker.current === null) savedSpeaker.current = snap?.speakerOn ?? true;
        setCscMutedInAdmin(true);
        try {
          if (typeof eng.setCscMuted === "function") (eng.setCscMuted as (v: boolean) => void)(true);
          else if (typeof eng.setCscAudioMuted === "function") (eng.setCscAudioMuted as (v: boolean) => void)(true);
          else if (typeof eng.muteCscAudio === "function") (eng.muteCscAudio as () => void)();
          else if (typeof eng.setSpeaker === "function") (eng.setSpeaker as (v: boolean) => void)(false);
        } catch { /* ignore */ }
        toast.success("🔇 Admin me CSC ki awaaz Mute — Ab sirf Customer sunai dega");
      } else {
        setCscMutedInAdmin(false);
        try {
          if (typeof eng.setCscMuted === "function") (eng.setCscMuted as (v: boolean) => void)(false);
          else if (typeof eng.setCscAudioMuted === "function") (eng.setCscAudioMuted as (v: boolean) => void)(false);
          else if (typeof eng.unmuteCscAudio === "function") (eng.unmuteCscAudio as () => void)();
          else if (typeof eng.setSpeaker === "function" && savedSpeaker.current) (eng.setSpeaker as (v: boolean) => void)(true);
        } catch { /* ignore */ }
        savedSpeaker.current = null;
      }
    };
    window.addEventListener("customer-live-active", onCustomerLive as EventListener);
    return () => window.removeEventListener("customer-live-active", onCustomerLive as EventListener);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine]);

  const toggleCscSoundInAdmin = () => {
    const next = !cscMutedInAdmin;
    setCscMutedInAdmin(next);
    const eng = engine as unknown as Record<string, unknown>;
    try {
      if (typeof eng.setCscMuted === "function") (eng.setCscMuted as (v: boolean) => void)(next);
      else if (typeof eng.setCscAudioMuted === "function") (eng.setCscAudioMuted as (v: boolean) => void)(next);
      else if (typeof eng.setSpeaker === "function") (eng.setSpeaker as (v: boolean) => void)(!next);
    } catch { /* ignore */ }
  };

  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    let stopped = false;
    const acquire = async () => {
      try {
        const nav = navigator as unknown as { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } };
        if (nav.wakeLock && !stopped && callOn) {
          lock = await nav.wakeLock.request("screen");
        }
      } catch {
        /* ignore */
      }
    };
    acquire();
    const onVisible = () => {
      if (document.visibilityState === "visible") void acquire();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release().catch(() => {});
    };
  }, [callOn]);

  useEffect(() => {
    let keepAlive: ReturnType<typeof setInterval> | null = null;
    const keepAudioAlive = async () => {
      try {
        const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new Ctx();
        await ctx.resume();
        setTimeout(() => void ctx.close(), 500);
      } catch {}
    };
    const onVisible = () => {
      if (document.visibilityState === "visible" && callOn) {
        void keepAudioAlive();
        try {
          engine?.unlockAudio?.();
          engine?.retry?.();
        } catch {}
      }
    };
    const onHide = () => {
      void keepAudioAlive();
      if (keepAlive) clearInterval(keepAlive);
      keepAlive = setInterval(() => {
        void keepAudioAlive();
        if (callOn) {
          try {
            engine?.retry?.();
          } catch {}
        }
      }, 10_000);
    };
    document.addEventListener("visibilitychange", onVisible);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") onHide();
      else if (keepAlive) clearInterval(keepAlive);
    });
    window.addEventListener("pagehide", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pagehide", onHide);
      if (keepAlive) clearInterval(keepAlive);
    };
  }, [engine, callOn]);

  const askNotif = async () => {
    if (typeof Notification === "undefined") return;
    setNotif(await Notification.requestPermission());
  };

  const toggleMic = async () => {
    const next = !micOn;
    setMicOn(next);
    const e = engine as unknown as Record<string, unknown>;
    try {
      if (typeof e.setMic === "function") await (e.setMic as (v: boolean) => Promise<void>)(next);
      else if (typeof e.toggleMic === "function") await (e.toggleMic as () => Promise<void>)();
      else if (typeof e.setMyMic === "function") await (e.setMyMic as (v: boolean) => Promise<void>)(next);
      else if (typeof e.unlockAudio === "function" && next) await (e.unlockAudio as () => Promise<void>)();
    } catch {
      /* ignore */
    }
  };

  const stopCall = async () => {
    setCallOn(false);
    const e = engine as unknown as Record<string, unknown>;
    try {
      if (typeof e.hangup === "function") await (e.hangup as () => Promise<void>)();
      else if (typeof e.endCall === "function") await (e.endCall as () => Promise<void>)();
      else if (typeof e.disconnect === "function") await (e.disconnect as () => Promise<void>)();
      else if (typeof e.retry === "function") await (e.retry as () => Promise<void>)();
    } catch {
      /* ignore */
    }
    toast.success("Call band kar diya");
  };

  const connected = snap?.conn === "connected";

  return (
    <div className="min-h-dvh bg-[#eef4f3] pb-24">
      <header className="sticky top-0 z-40 flex flex-wrap items-center gap-2 bg-gradient-to-r from-[#1f5a50] via-[#21685d] to-[#2a7a6e] px-3 py-2.5 text-white shadow-lg shadow-[#1f5a50]/20">
        <div className="mr-auto">
          <p className="font-display text-base font-bold leading-none tracking-wide">AVIRAJ GYAN SETU</p>
          <p className="mt-0.5 text-xs font-medium text-white/80">Admin Control · 24 Hr Live</p>
        </div>
        {snap && (
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold shadow-sm ring-1 ring-white/30",
              connected ? "bg-[#22c55e] text-white" : "bg-white/15 text-white",
            )}
          >
            {snap.online ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
            {snap.cscOnline ? CONN_LABEL[snap.conn] : "CSC Offline"}
          </span>
        )}
        <Button
          variant="stage"
          size="sm"
          disabled={cscLockBusy}
          onClick={() => setCscLock(!cscLocked)}
          title={cscLocked ? "CSC Unlock karo" : "CSC Lock karo"}
          className={cn("rounded-full px-3 font-bold", cscLocked ? "bg-red-600 text-white hover:bg-red-700" : "bg-[#22c55e] text-white hover:bg-[#1da34e]")}
        >
          {cscLocked ? <><Lock /> LOCK HAI</> : <><Unlock /> UNLOCK HAI</>}
        </Button>
        <Button variant="stage" size="icon-sm" aria-label="Dobara jodo" onClick={() => engine?.retry()} className="rounded-full bg-white/10 ring-1 ring-white/20 hover:bg-white/20">
          <RefreshCw />
        </Button>
        <Button
          variant="stage"
          size="icon-sm"
          aria-label="Connection diagnostics"
          title="Connection jaanch (diagnostics)"
          onClick={() => setShowDiag((v) => !v)}
          className="rounded-full bg-white/10 ring-1 ring-white/20 hover:bg-white/20"
        >
          <Activity />
        </Button>
        {notif !== "unsupported" && (
          <Button variant="stage" size="icon-sm" aria-label="Alert notification" onClick={askNotif} title={notif === "granted" ? "Alert ON hai" : "Alert ON karo"} className="rounded-full bg-white/10 ring-1 ring-white/20 hover:bg-white/20">
            {notif === "granted" ? <Bell /> : <BellOff />}
          </Button>
        )}
        <Button variant="stage" size="sm" onClick={onSignOut} className="rounded-full bg-white px-3 font-bold text-[#1f5a50] hover:bg-white/90">
          <LogOut /> Logout
        </Button>
      </header>

      {customerLiveOn && (
        <div className="flex items-center justify-between gap-2 bg-black/85 px-3 py-2 text-sm font-bold text-white">
          <span>🔇 CSC ki awaaz Admin me Mute hai — Sirf Customer sunai dega</span>
          <button onClick={toggleCscSoundInAdmin} className="shrink-0 rounded-full bg-white px-3 py-1 text-xs font-bold text-black">
            {cscMutedInAdmin ? "CSC Awaaz ON Karo" : "CSC Awaaz Mute Karo"}
          </button>
        </div>
      )}

      {snap && !customerLiveOn && (
        <Button
          variant="saffron"
          onClick={() => engine?.unlockAudio()}
          className="w-full rounded-none bg-saffron px-3 py-2.5 text-sm font-bold text-saffron-foreground shadow-md"
        >
          🔊 CSC ki awaaz sunne ke liye yahan dabao
        </Button>
      )}

      {showDiag && snap && <div className="mx-3 mt-3 overflow-hidden rounded-2xl"><DiagPanel diag={snap.diag} conn={snap.conn} /></div>}
      {snap && <div className="flex flex-wrap gap-2 px-3 pt-3 text-xs font-medium text-muted-foreground">
        <span className="rounded-full bg-white px-2.5 py-1 shadow-sm ring-1 ring-black/5">Call: {connected ? `${Math.floor(snap.duration / 60)}:${String(snap.duration % 60).padStart(2, "0")}` : "—"}</span>
        <span className="rounded-full bg-white px-2.5 py-1 shadow-sm ring-1 ring-black/5">Aakhri connection: {snap.lastConnectedAt ? new Date(snap.lastConnectedAt).toLocaleTimeString("en-IN") : "—"}</span>
        <span className="rounded-full bg-white px-2.5 py-1 shadow-sm ring-1 ring-black/5">Audio: {snap.flow.mic ? "aa raha" : "unconfirmed / silent"}</span>
        {cscMutedInAdmin && <span className="rounded-full bg-black px-2.5 py-1 font-bold text-white">🔇 CSC Awaaz — Sirf Admin me Mute</span>}
        <span className={cn("rounded-full px-2.5 py-1 font-bold", cscLocked ? "bg-red-100 text-red-800" : "bg-green-100 text-green-800")}>{cscLocked ? "🔒 CSC Screen LOCK hai" : "🔓 CSC Screen UNLOCK hai"}</span>
        {snap.cscStatus?.lowPower && <span className="rounded-full bg-amber-100 px-2.5 py-1 font-semibold text-amber-800">CSC Mobile — LOW POWER / CAMERA OFF</span>}
        {showDiag && snap.history.map((event, i) => <span key={`${event.at}-${i}`} className="rounded-full bg-white px-2.5 py-1 shadow-sm ring-1 ring-black/5">{new Date(event.at).toLocaleTimeString("en-IN")} · {event.reason}</span>)}
      </div>}

      <main className="grid grid-cols-1 gap-3 p-3 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className={cn("overflow-hidden rounded-2xl bg-white p-1.5 shadow-md ring-1 ring-black/5", size1 === "lg" && "sm:col-span-2")}>
              <CamTile title="CSC CAM 1" stream={snap?.cam1 ?? null} state={snap?.cscStatus?.cam1} connected={connected} flowing={!!snap?.flow.cam1} stat={snap?.diag.cam1} size={size1} onSize={setSize1} />
            </div>
            <div className={cn("overflow-hidden rounded-2xl bg-white p-1.5 shadow-md ring-1 ring-black/5", size2 === "lg" && "sm:col-span-2")}>
              <CamTile title="CSC CAM 2" stream={snap?.cam2 ?? null} state={snap?.cscStatus?.cam2} connected={connected} flowing={!!snap?.flow.cam2} stat={snap?.diag.cam2} size={size2} onSize={setSize2} />
            </div>
          </div>
          {snap && engine && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Suspense fallback={null}>
                <CscControlCard snap={snap} />
              </Suspense>
              <MyControlCard engine={engine} snap={snap} />
            </div>
          )}

          <div className="rounded-2xl bg-white p-3 shadow-lg ring-1 ring-black/5">
            <p className="text-sm font-bold text-[#1f5a50]">🔒 CSC SCREEN LOCK — Customer CSC na chala sake</p>
            <p className="mt-0.5 text-xs text-muted-foreground">Lock = CSC Screen par sirf LOCK dikhega, Customer kuch nahi dabayega · Camera / Mic Admin ko milta rahega</p>
            <div className="mt-2 flex gap-2">
              <button
                disabled={cscLockBusy}
                onClick={() => setCscLock(true)}
                className={cn("flex-1 rounded-md px-3 py-2.5 text-sm font-bold text-white", cscLocked ? "bg-red-600" : "bg-zinc-400")}
              >🔒 CSC Lock Karo</button>
              <button
                disabled={cscLockBusy}
                onClick={() => setCscLock(false)}
                className={cn("flex-1 rounded-md px-3 py-2.5 text-sm font-bold text-white", !cscLocked ? "bg-[#22c55e]" : "bg-zinc-400")}
              >🔓 CSC Unlock Karo</button>
            </div>
            <p className="mt-1.5 text-center text-xs font-bold">{cscLocked ? "🔒 Abhi CSC LOCK hai" : "🔓 Abhi CSC UNLOCK hai — Staff kaam kar sakta hai"}</p>

            {/* 🔑 CSC Unlock Password — Sirf Admin badal sakta hai */}
            <div className="mt-3 rounded-xl bg-[#eef4f3] p-2.5">
              <p className="text-xs font-bold text-[#1f5a50]">🔑 CSC Unlock Password — Sirf Admin badal sakta hai</p>
              <div className="mt-1.5 flex gap-2">
                <input
                  value={cscPass}
                  onChange={(e) => setCscPass(e.target.value)}
                  placeholder="Naya Password"
                  className="flex-1 rounded-lg border bg-white px-3 py-2 text-sm font-bold outline-none"
                />
                <button
                  disabled={cscPassBusy}
                  onClick={() => void saveCscPassword()}
                  className="rounded-lg bg-[#1f5a50] px-4 py-2 text-sm font-bold text-white"
                >
                  {cscPassBusy ? "Save…" : "Save"}
                </button>
              </div>
              <p className="mt-1 text- text-muted-foreground">CSC Staff isi Password se apne PC par Unlock karega. Abhi: Radha@5566</p>
            </div>
          </div>

          <div id="customer-ring-box" className="hidden animate-pulse rounded-2xl bg-red-600 p-3 text-center text-lg font-bold text-white shadow-xl">
            🔔🔔 CUSTOMER AAYA HAI — ALLOW KARO 🔔🔔
          </div>
          <CustomerLiveCard />
        </div>

        <section className="flex min-h-0 flex-col rounded-2xl bg-white p-3 shadow-lg ring-1 ring-black/5 lg:sticky lg:top-16 lg:h-[calc(100dvh-5.5rem)]">
          <Tabs defaultValue="tokens" className="flex min-h-0 flex-1 flex-col">
            <TabsList className="grid w-full grid-cols-2 rounded-full bg-[#eef4f3] p-1">
              <TabsTrigger value="tokens" className="rounded-full data-[state=active]:bg-[#1f5a50] data-[state=active]:text-white">
                Tokens {pending > 0 && <span className="ml-1.5 rounded-full bg-saffron px-1.5 text-xs text-saffron-foreground">{pending}</span>}
              </TabsTrigger>
              <TabsTrigger value="leads" className="rounded-full data-[state=active]:bg-[#1f5a50] data-[state=active]:text-white">Leads</TabsTrigger>
            </TabsList>
            <TabsContent value="tokens" className="flex min-h-0 flex-1 flex-col">
              <TokenList />
            </TabsContent>
            <TabsContent value="leads" className="flex min-h-0 flex-1 flex-col">
              <LeadList />
            </TabsContent>
          </Tabs>
          <p className="pt-2 text-center text-xs text-muted-foreground">Har 30 sec me apne aap refresh · naya token turant aata hai</p>
        </section>
      </main>

      <div className="fixed inset-x-0 bottom-0 z-50 flex items-end justify-center gap-3 bg-gradient-to-t from-black/40 to-transparent px-4 pb-4 pt-10">
        <div className="flex items-center gap-3 rounded-full bg-white px-3 py-2 shadow-2xl ring-1 ring-black/10">
          <button
            onClick={toggleMic}
            aria-label={micOn ? "Mic band karo" : "Mic chalu karo"}
            className={cn(
              "flex h-14 w-14 flex-col items-center justify-center rounded-full text-white shadow-lg",
              micOn ? "bg-[#22c55e]" : "bg-red-500",
            )}
          >
            {micOn ? <Mic className="h-6 w-6" /> : <MicOff className="h-6 w-6" />}
            <span className="text- font-bold">{micOn ? "MIC ON" : "MIC OFF"}</span>
          </button>
          <div className="leading-tight">
            <p className="text-xs font-bold text-[#1f5a50]">{customerLiveOn ? "CUSTOMER se baat ho rahi hai" : callOn ? (connected ? "LIVE — CSC se jude ho" : "Jud raha hai…") : "Call band hai"}</p>
            <p className="text- text-muted-foreground">{customerLiveOn ? (cscMutedInAdmin ? "CSC ki awaaz Mute hai — Sirf Customer sunai dega" : "CSC ki awaaz ON hai") : micOn ? "CSC Staff aapko sun raha hai" : "CSC Staff ko awaaz nahi jayegi"}</p>
          </div>
          <button
            onClick={stopCall}
            aria-label="Call band karo"
            className="flex h-14 w-14 flex-col items-center justify-center rounded-full bg-red-600 text-white shadow-lg"
          >
            <PhoneOff className="h-6 w-6" />
            <span className="text- font-bold">STOP</span>
          </button>
        </div>
      </div>
    </div>
  );
}