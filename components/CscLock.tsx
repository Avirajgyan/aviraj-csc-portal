import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

// 🔒 CSC SCREEN LOCK — Customer CSC ko operate nahi kar payega
export function useCscLock() {
  const [locked, setLocked] = useState(true); // Shuru se LOCK — Admin kholega tabhi khulega

  useEffect(() => {
    const ch = supabase.channel("csc-lock-v1", { config: { broadcast: { self: false } } });
    ch.on("broadcast", { event: "signal" }, ({ payload }: { payload: any }) => {
      if (payload.type === "csc-lock") setLocked(payload.locked === true);
    });
    ch.subscribe();
    // Page khulte hi Admin se puchho — Lock hai ya Unlock?
    ch.send({ type: "broadcast", event: "signal", payload: { type: "csc-lock-query" } }).catch(() => {});
    return () => { supabase.removeChannel(ch); };
  }, []);

  return locked;
}

export function CscLockOverlay({ locked }: { locked: boolean }) {
  if (!locked) return null;
  return (
    <div className="fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-[#1f5a50] p-6 text-center text-white select-none"
      // ✅ Customer kuch dabaye to bhi kuch na ho — Click / Touch / Keyboard sab block
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onTouchStart={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => e.preventDefault()}>
      <p className="text-6xl">🔒</p>
      <h1 className="mt-4 font-display text-3xl font-bold">CSC SCREEN LOCK HAI</h1>
      <p className="mt-2 text-white/80">Kripya Screen ko haath na lagayein</p>
      <p className="mt-1 text-sm text-white/70">Staff / Admin ke Unlock karne ka intezaar karein…</p>
      <p className="mt-6 animate-pulse rounded-full bg-white/15 px-4 py-2 text-sm font-bold">⏳ Admin Unlock karega tabhi Screen khulegi</p>
      <p className="mt-4 text-xs text-white/50">AVIRAJ GYAN SETU — CSC Counter</p>
    </div>
  );
}

// ✅ Admin ke liye — CSC Lock / Unlock Button
export function CscLockButton() {
  const [locked, setLocked] = useState(true);
  const send = async (v: boolean) => {
    setLocked(v);
    const ch = supabase.channel("csc-lock-v1", { config: { broadcast: { self: false } } });
    await ch.subscribe();
    await ch.send({ type: "broadcast", event: "signal", payload: { type: "csc-lock", locked: v } });
    await supabase.removeChannel(ch);
    // Supabase Table me bhi save karo taaki Refresh par bhi Lock rahe
    try { await supabase.from("csc_control").update({ csc_locked: v }).eq("id", 1); } catch {}
  };
  return (
    <div className="flex gap-2">
      <button onClick={() => send(true)} className={`flex-1 rounded-md px-3 py-2 text-sm font-bold text-white ${locked ? "bg-red-600" : "bg-zinc-500"}`}>🔒 CSC Lock Karo</button>
      <button onClick={() => send(false)} className={`flex-1 rounded-md px-3 py-2 text-sm font-bold text-white ${!locked ? "bg-[#22c55e]" : "bg-zinc-500"}`}>🔓 CSC Unlock Karo</button>
    </div>
  );
}