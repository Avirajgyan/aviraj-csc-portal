import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Check, FileText, MessageCircle, Phone, RotateCcw, Search } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { tokensQuery, type TokenRow } from "@/lib/admin-queries";
import { customerWa, timeHi, workLabel } from "@/lib/csc";
import { cn } from "@/lib/utils";

type Filter = "all" | "pending" | "done";

export function useSetTokenStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, status }: { id: string; status: "pending" | "done" }) => {
      const { error } = await supabase
        .from("customer_tokens")
        .update({ status, done_at: status === "done" ? new Date().toISOString() : null })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: tokensQuery.queryKey }),
    onError: (e) => toast.error(e.message),
  });
}

function StatusBadge({ status }: { status: string }) {
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 text-[11px] font-bold uppercase",
        status === "done" ? "bg-success/15 text-success" : "bg-saffron/20 text-accent-foreground",
      )}
    >
      {status === "done" ? "Done" : "Pending"}
    </span>
  );
}

export function TokenList() {
  const { data: tokens } = useSuspenseQuery(tokensQuery);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<TokenRow | null>(null);
  const setStatus = useSetTokenStatus();

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return tokens.filter(
      (t) =>
        (filter === "all" || t.status === filter) &&
        (!s ||
          t.customer_name.toLowerCase().includes(s) ||
          t.mobile.includes(s) ||
          (t.token_code ?? "").toLowerCase().includes(s)),
    );
  }, [tokens, q, filter]);

  const pending = tokens.filter((t) => t.status === "pending").length;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Naam / Mobile / Token khojo" className="pl-8" />
        </div>
        <div className="flex overflow-hidden rounded-md border text-sm font-semibold">
          {(["all", "pending", "done"] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={cn("px-2.5 py-1.5", filter === f ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}
            >
              {f === "all" ? "Sab" : f === "pending" ? `Pending (${pending})` : "Done"}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
        {list.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">Koi token nahi mila</p>}
        {list.map((t) => (
          <div
            key={t.id}
            role="button"
            tabIndex={0}
            onClick={() => setOpen(t)}
            onKeyDown={(e) => e.key === "Enter" && setOpen(t)}
            className={cn(
              "flex cursor-pointer items-center gap-2 rounded-lg border bg-card p-2 transition-colors hover:border-primary/50",
              t.status === "pending" && "border-l-4 border-l-saffron",
            )}
          >
            <div className="w-[4.6rem] shrink-0 font-display text-lg font-bold text-primary">{t.token_code}</div>
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold leading-tight">{t.customer_name}</p>
              <p className="truncate text-xs text-muted-foreground">
                {t.mobile} · {workLabel(t.work_type)} · {timeHi(t.created_at)}
                {t.documents.length > 0 && ` · 📎${t.documents.length}`}
              </p>
            </div>
            <StatusBadge status={t.status} />
            <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
              <Button
                size="icon-sm"
                variant={t.status === "done" ? "outline" : "success"}
                aria-label={t.status === "done" ? "Pending karo" : "Done karo"}
                onClick={() => setStatus.mutate({ id: t.id, status: t.status === "done" ? "pending" : "done" })}
              >
                {t.status === "done" ? <RotateCcw /> : <Check />}
              </Button>
              <Button size="icon-sm" variant="outline" asChild aria-label="Call karo">
                <a href={`tel:+91${t.mobile}`}>
                  <Phone />
                </a>
              </Button>
              <Button size="icon-sm" variant="whatsapp" asChild aria-label="WhatsApp karo">
                <a href={customerWa(t.mobile, `Namaste ${t.customer_name} ji, Aviraj Gyan Setu CSC se — token ${t.token_code}.`)} target="_blank" rel="noreferrer">
                  <MessageCircle />
                </a>
              </Button>
            </div>
          </div>
        ))}
      </div>
      <TokenDetail token={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function TokenDetail({ token, onClose }: { token: TokenRow | null; onClose: () => void }) {
  const setStatus = useSetTokenStatus();
  const { data: tokens } = useSuspenseQuery(tokensQuery);
  const t = token ? (tokens.find((x) => x.id === token.id) ?? token) : null;

  const docs = useQuery({
    queryKey: ["token-docs", t?.id],
    enabled: !!t && t.documents.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.storage.from("documents").createSignedUrls(t!.documents, 3600);
      if (error) throw error;
      return data;
    },
  });

  if (!t) return null;
  const rows: [string, string | null][] = [
    ["Token", t.token_code],
    ["Naam", t.customer_name],
    ["Mobile", t.mobile],
    ["Account No", t.account_no],
    ["Kaam", `${workLabel(t.work_type)} (${t.work_type})`],
    ["Detail", t.description],
    ["Referral Naam", t.referral_name],
    ["Referral Mobile", t.referral_mobile],
    ["Samay", timeHi(t.created_at)],
    ["Done Samay", t.done_at ? timeHi(t.done_at) : null],
  ];

  return (
    <Dialog open={!!token} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-display text-2xl">
            {t.token_code} <StatusBadge status={t.status} />
          </DialogTitle>
        </DialogHeader>
        <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1.5 text-sm">
          {rows
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="font-semibold text-muted-foreground">{k}</dt>
                <dd className="break-words">{v}</dd>
              </div>
            ))}
        </dl>
        {t.documents.length > 0 && (
          <div>
            <p className="mb-1.5 text-sm font-semibold">Documents ({t.documents.length})</p>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {docs.isLoading && <p className="col-span-full text-sm text-muted-foreground">Load ho raha hai…</p>}
              {docs.data?.map((d, i) =>
                d.signedUrl ? (
                  <a
                    key={d.path ?? i}
                    href={d.signedUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="aspect-square overflow-hidden rounded-md border bg-muted"
                  >
                    {d.path?.endsWith(".pdf") ? (
                      <div className="grid h-full place-items-center text-xs font-semibold">
                        <FileText className="h-6 w-6" /> PDF {i + 1}
                      </div>
                    ) : (
                      <img src={d.signedUrl} alt={`Document ${i + 1}`} className="h-full w-full object-cover" />
                    )}
                  </a>
                ) : null,
              )}
            </div>
          </div>
        )}
        <div className="grid grid-cols-3 gap-2 pt-1">
          <Button
            variant={t.status === "done" ? "outline" : "success"}
            onClick={() => setStatus.mutate({ id: t.id, status: t.status === "done" ? "pending" : "done" })}
          >
            {t.status === "done" ? <RotateCcw /> : <Check />} {t.status === "done" ? "Pending" : "Done"}
          </Button>
          <Button variant="outline" asChild>
            <a href={`tel:+91${t.mobile}`}>
              <Phone /> Call
            </a>
          </Button>
          <Button variant="whatsapp" asChild>
            <a href={customerWa(t.mobile, `Namaste ${t.customer_name} ji, Aviraj Gyan Setu CSC se — token ${t.token_code}.`)} target="_blank" rel="noreferrer">
              <MessageCircle /> WhatsApp
            </a>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
