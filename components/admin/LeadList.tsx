import { useMemo, useState } from "react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Check, MessageCircle, Phone, Search } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { leadsQuery } from "@/lib/admin-queries";
import { customerWa, timeHi, workLabel } from "@/lib/csc";
import { cn } from "@/lib/utils";

type Filter = "all" | "new" | "called" | "done" | "referral";

const STATUS_LABEL: Record<string, string> = { new: "Naya", called: "Call Hua", done: "Done" };

export function LeadList() {
  const qc = useQueryClient();
  const { data: leads } = useSuspenseQuery(leadsQuery);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  const setStatus = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: "new" | "called" | "done" }) => {
      const { error } = await supabase.from("leads").update({ status, updated_at: new Date().toISOString() }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: leadsQuery.queryKey }),
    onError: (e) => toast.error(e.message),
  });

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return leads.filter(
      (l) =>
        (filter === "all" || (filter === "referral" ? l.source === "referral" : l.status === filter)) &&
        (!s || l.name.toLowerCase().includes(s) || l.mobile.includes(s)),
    );
  }, [leads, q, filter]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Naam / Mobile khojo" className="pl-8" />
        </div>
        <div className="flex overflow-hidden rounded-md border text-sm font-semibold">
          {(
            [
              ["all", "Sab"],
              ["new", "Naya"],
              ["called", "Call Hua"],
              ["done", "Done"],
              ["referral", "Referral"],
            ] as const
          ).map(([f, label]) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={cn("px-2 py-1.5", filter === f ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">Kul leads: {leads.length}</p>
      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
        {list.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">Koi lead nahi mili</p>}
        {list.map((l) => (
          <div key={l.id} className="flex items-center gap-2 rounded-lg border bg-card p-2">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 truncate font-semibold leading-tight">
                {l.name}
                {l.source === "referral" && (
                  <span className="rounded bg-accent px-1.5 text-[10px] font-bold text-accent-foreground">REFERRAL</span>
                )}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {l.mobile}
                {l.last_work_type && ` · ${workLabel(l.last_work_type)}`}
                {l.token_count > 0 && ` · ${l.token_count} token`}
                {l.last_token_code && ` · ${l.last_token_code}`}
                {l.referred_by && ` · by ${l.referred_by}`}
                {` · ${timeHi(l.updated_at)}`}
              </p>
            </div>
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-[11px] font-bold",
                l.status === "done"
                  ? "bg-success/15 text-success"
                  : l.status === "called"
                    ? "bg-secondary text-secondary-foreground"
                    : "bg-saffron/20 text-accent-foreground",
              )}
            >
              {STATUS_LABEL[l.status] ?? l.status}
            </span>
            <div className="flex gap-1">
              <Button size="icon-sm" variant={l.status === "done" ? "outline" : "success"} aria-label="Done karo" onClick={() => setStatus.mutate({ id: l.id, status: l.status === "done" ? "new" : "done" })}>
                <Check />
              </Button>
              <Button size="icon-sm" variant="outline" asChild aria-label="Call karo">
                <a href={`tel:+91${l.mobile}`} onClick={() => l.status === "new" && setStatus.mutate({ id: l.id, status: "called" })}>
                  <Phone />
                </a>
              </Button>
              <Button size="icon-sm" variant="whatsapp" asChild aria-label="WhatsApp karo">
                <a href={customerWa(l.mobile, `Namaste ${l.name} ji 🙏 Aviraj Gyan Setu CSC se baat kar rahe hain.`)} target="_blank" rel="noreferrer">
                  <MessageCircle />
                </a>
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
