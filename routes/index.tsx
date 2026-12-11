import { createFileRoute, Link } from "@tanstack/react-router";
import { MonitorSmartphone, ShieldCheck, Video } from "lucide-react";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Aviraj Gyan Setu — 24 Hr Live CSC System" },
      { name: "description", content: "Aviraj Gyan Setu ka 24 ghante live CSC counter aur Admin control — token, lead aur live camera ek jagah." },
      { property: "og:title", content: "Aviraj Gyan Setu — 24 Hr Live CSC System" },
      { property: "og:description", content: "Aviraj Gyan Setu ka 24 ghante live CSC counter aur Admin control — token, lead aur live camera ek jagah." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Index,
});

function Index() {
  return (
    <div className="grid min-h-dvh place-items-center bg-brand p-6">
      <div className="w-full max-w-3xl text-center text-primary-foreground">
        <p className="text-sm font-semibold uppercase tracking-[0.3em] opacity-80">24 Hr Live</p>
        <h1 className="mt-2 font-display text-5xl font-bold tracking-wide sm:text-6xl">AVIRAJ GYAN SETU</h1>
        <p className="mt-3 text-lg opacity-90">CSC Seva Kendra — Token, Live Camera aur Admin Control</p>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Link
            to="/csc"
            className="group rounded-2xl bg-card p-6 text-left text-card-foreground shadow-panel transition-transform hover:-translate-y-1"
          >
            <MonitorSmartphone className="h-8 w-8 text-primary" />
            <p className="mt-3 font-display text-2xl font-bold">CSC Screen</p>
            <p className="text-sm text-muted-foreground">Counter wala PC — camera aur token yahan</p>
          </Link>
          <Link
            to="/admin"
            className="group rounded-2xl bg-card p-6 text-left text-card-foreground shadow-panel transition-transform hover:-translate-y-1"
          >
            <ShieldCheck className="h-8 w-8 text-saffron" />
            <p className="mt-3 font-display text-2xl font-bold">Admin Panel</p>
            <p className="text-sm text-muted-foreground">Mobile ya PC se — kahin se bhi control</p>
          </Link>
          <Link
            to="/customer-live"
            className="group rounded-2xl bg-card p-6 text-left text-card-foreground shadow-panel transition-transform hover:-translate-y-1 sm:col-span-2 lg:col-span-1"
          >
            <Video className="h-8 w-8 text-[#22c55e]" />
            <p className="mt-3 font-display text-2xl font-bold">Customer Live</p>
            <p className="text-sm text-muted-foreground">Customer apne Mobile se — video call, photo aur document bheje</p>
            <p className="mt-2 inline-block rounded-full bg-[#22c55e]/15 px-2 py-0.5 text-xs font-bold text-[#22c55e]">NEW • LIVE</p>
          </Link>
        </div>
      </div>
    </div>
  );
}