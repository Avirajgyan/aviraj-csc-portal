import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Loader2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Search = { redirect?: string | undefined };

export const Route = createFileRoute("/auth")({
  ssr: false,
  validateSearch: (s: Record<string, unknown>): Search => ({
    redirect: typeof s["redirect"] === "string" ? s["redirect"] : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Admin Login — Aviraj Gyan Setu" },
      { name: "description", content: "Aviraj Gyan Setu CSC Admin panel me login karein." },
      { property: "og:title", content: "Admin Login — Aviraj Gyan Setu" },
      { property: "og:description", content: "Aviraj Gyan Setu CSC Admin panel me login karein." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

function safePath(p?: string) {
  if (!p) return "/admin";
  try {
    const u = new URL(p, window.location.origin);
    if (u.origin !== window.location.origin) return "/admin";
    return u.pathname + u.search + u.hash;
  } catch {
    return "/admin";
  }
}

function AuthPage() {
  const { redirect } = Route.useSearch();
  const navigate = useNavigate();
  const [adminExists, setAdminExists] = useState<boolean | null>(null);
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    void supabase.auth.getUser().then(({ data }) => {
      if (data.user) void navigate({ to: safePath(redirect), replace: true });
    });
    void supabase.rpc("admin_exists").then(({ data }) => {
      setAdminExists(!!data);
      if (data === false) setMode("signup");
    });
  }, [navigate, redirect]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (mode === "login") {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        await navigate({ to: safePath(redirect), replace: true });
      } else {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: `${window.location.origin}/admin` },
        });
        if (error) throw error;
        if (data.session) await navigate({ to: "/admin", replace: true });
        else setSent(true);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Kuch galat hua";
      toast.error(msg.includes("Invalid login") ? "Email ya password galat hai" : msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-dvh place-items-center bg-brand p-4">
      <div className="w-full max-w-sm rounded-2xl bg-card p-6 shadow-panel">
        <div className="mb-5 text-center">
          <ShieldCheck className="mx-auto h-10 w-10 text-primary" />
          <h1 className="mt-2 font-display text-2xl font-bold tracking-wide">ADMIN LOGIN</h1>
          <p className="text-sm text-muted-foreground">Aviraj Gyan Setu — CSC Control</p>
        </div>
        {sent ? (
          <div className="space-y-2 text-center">
            <p className="font-semibold">Email check karein ✉️</p>
            <p className="text-sm text-muted-foreground">
              {email} par confirm link bheja hai. Link dabane ke baad yahan login karein.
            </p>
            <Button variant="outline" className="w-full" onClick={() => { setSent(false); setMode("login"); }}>
              Login par jao
            </Button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            {mode === "signup" && (
              <p className="rounded-md bg-accent px-3 py-2 text-sm text-accent-foreground">
                Pehli baar? Apna Admin account banao — yahi akela admin hoga.
              </p>
            )}
            <Input type="email" required placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
            <Input
              type="password"
              required
              minLength={6}
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
            />
            <Button type="submit" className="w-full" size="lg" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />}
              {mode === "login" ? "LOGIN KARO" : "ADMIN ACCOUNT BANAO"}
            </Button>
            {adminExists === false && (
              <button
                type="button"
                className="w-full text-sm text-primary underline-offset-4 hover:underline"
                onClick={() => setMode(mode === "login" ? "signup" : "login")}
              >
                {mode === "login" ? "Naya admin account banao" : "Account hai? Login karo"}
              </button>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
