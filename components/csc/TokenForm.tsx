import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, CheckCircle2, ChevronDown, FileImage, Loader2, MessageCircle, RotateCcw, UserPlus, Volume2, VolumeX } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ADMIN_WHATSAPP, WORK_TYPES, adminAlertMessage, customerWa, waLink, type WorkType } from "@/lib/csc";
import {
  isValidMobile,
  normalizeMobile,
  parseMobileSpeech,
  parseSpokenDigits,
  spokenDigitCount,
  spokenToName,
  spokenToSentence,
  type SpeechLang,
} from "@/lib/speech";
import { isVoiceMuted, phrase, setVoiceMuted, speak } from "@/lib/voice";
import { MicButton } from "./MicButton";
import { DocCapture, type DocItem } from "./DocCapture";

const inputCls =
  "h-9 w-full min-w-0 rounded-md border border-input bg-card px-2.5 text-[15px] outline-none placeholder:text-muted-foreground/70 focus:border-ring focus:ring-2 focus:ring-ring/25";

function Row({ label, required, children }: { label: string; required?: boolean; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7.25rem_1fr] items-center gap-2">
      <label className="text-sm font-semibold leading-tight text-foreground/85">
        {label}
        {required && <span className="text-destructive"> *</span>}
      </label>
      <div className="flex min-w-0 items-center gap-1.5">{children}</div>
    </div>
  );
}

/** Voice-entered number waiting for the operator's "Haan Sahi" (typing replaces it). */
type VoiceCheck = { value: string; unknown: string[]; lowConf: boolean; confirmed: boolean };

const fullNumber = (t: string) => spokenDigitCount(t) >= 10;

function ConfirmBar({
  check,
  onYes,
  onListen,
  onRetry,
}: {
  check: VoiceCheck;
  onYes: () => void;
  onListen: () => void;
  onRetry: () => void;
}) {
  if (check.confirmed) {
    return <p className="pl-[7.75rem] text-xs font-semibold text-success">✓ Number confirm ho gaya</p>;
  }
  return (
    <div className="ml-[7.75rem] space-y-1 rounded-md border border-warning bg-warning/15 px-2 py-1.5">
      <p className="font-display text-base font-bold tracking-[0.25em]">{check.value.split("").join(" ")}</p>
      {(check.unknown.length > 0 || check.lowConf) && (
        <p className="text-xs font-semibold text-destructive">
          ⚠ Awaaz saaf nahi thi{check.unknown.length ? ` ("${check.unknown.join(" ")}" samajh nahi aaya)` : ""} — dhyan se milao
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs font-semibold">Sahi hai?</span>
        <Button type="button" size="sm" variant="saffron" className="h-7" onClick={onYes}>
          <Check /> Haan Sahi
        </Button>
        <Button type="button" size="sm" variant="outline" className="h-7" onClick={onListen}>
          <Volume2 /> Suno
        </Button>
        <Button type="button" size="sm" variant="outline" className="h-7" onClick={onRetry}>
          <RotateCcw /> Galat
        </Button>
      </div>
    </div>
  );
}

type Result = {
  token_code: string;
  name: string;
  mobile: string;
  message: string;
};

export function TokenForm({ capture, cam2Live }: { capture: () => Promise<Blob | null>; cam2Live: boolean }) {
  const [lang, setLang] = useState<SpeechLang>("hi-IN");
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [account, setAccount] = useState("");
  const [work, setWork] = useState<WorkType | "">("");
  const [desc, setDesc] = useState("");
  const [refOpen, setRefOpen] = useState(false);
  const [refMobile, setRefMobile] = useState("");
  const [refName, setRefName] = useState("");
  const [docsOpen, setDocsOpen] = useState(false);
  const [docs, setDocs] = useState<DocItem[]>([]);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [result, setResult] = useState<Result | null>(null);
  const [heard, setHeard] = useState("");
  const [nameRaw, setNameRaw] = useState<{ roman: string; raw: string } | null>(null);
  const [mobileCheck, setMobileCheck] = useState<VoiceCheck | null>(null);
  const [refCheck, setRefCheck] = useState<VoiceCheck | null>(null);
  const [muted, setMuted] = useState(false);

  useEffect(() => setMuted(isVoiceMuted()), []);

  /** Name as it should be spoken: the original Hindi words when the name came from Hindi voice. */
  const spokenName = (n = name) => (nameRaw && nameRaw.roman === n ? nameRaw.raw : n.trim());

  const onVoiceMobile = (text: string, conf: number, isRef: boolean) => {
    setHeard("");
    const r = parseMobileSpeech(text);
    if (!r.ok) {
      // Never save an incomplete / guessed number — ask to repeat.
      toast.error(r.reason ?? "Number dobara bolo", { description: r.heard ? `Suna: ${r.heard}` : undefined });
      speak(phrase.repeat(lang), lang, true);
      return;
    }
    const check: VoiceCheck = { value: r.mobile, unknown: r.unknown, lowConf: conf > 0 && conf < 0.6, confirmed: false };
    if (isRef) {
      setRefMobile(r.mobile);
      setRefCheck(check);
      speak(phrase.refConfirm(lang, r.mobile), lang, true);
    } else {
      setMobile(r.mobile);
      setMobileCheck(check);
      speak(phrase.mobileConfirm(lang, r.mobile, spokenName() || undefined), lang, true);
    }
  };

  const reset = () => {
    docs.forEach((d) => URL.revokeObjectURL(d.url));
    setName("");
    setMobile("");
    setAccount("");
    setWork("");
    setDesc("");
    setRefOpen(false);
    setRefMobile("");
    setRefName("");
    setDocsOpen(false);
    setDocs([]);
    setResult(null);
    setHeard("");
    setNameRaw(null);
    setMobileCheck(null);
    setRefCheck(null);
  };

  // Success screen clears itself after 45 sec for the next customer.
  useEffect(() => {
    if (!result) return undefined;
    const t = setTimeout(reset, 45_000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  // Announce each new token once.
  useEffect(() => {
    if (result) speak(phrase.token(lang, result.token_code), lang);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result?.token_code]);

  const submit = async () => {
    if (submitting.current || result) return;
    const problem = !name.trim()
      ? "Customer ka naam likho"
      : !isValidMobile(mobile)
        ? "Mobile number 10 digit ka ho aur 6, 7, 8 ya 9 se shuru ho"
        : !work
          ? "Kaam ka type chuno"
          : mobileCheck && mobileCheck.value === mobile && !mobileCheck.confirmed
            ? "Bola gaya mobile number pehle confirm karo (Haan Sahi dabao)"
            : refMobile && !isValidMobile(refMobile)
              ? "Referral mobile 10 digit ka ho (6-9 se shuru)"
              : refCheck && refCheck.value === refMobile && !refCheck.confirmed
                ? "Referral mobile pehle confirm karo (Haan Sahi dabao)"
                : null;
    if (problem) {
      toast.error(problem);
      return;
    }

    submitting.current = true;
    setBusy(true);
    try {
      const folder = `uploads/${crypto.randomUUID()}`;
      const paths: string[] = [];
      for (let i = 0; i < docs.length; i++) {
        const d = docs[i];
        if (!d) continue;
        const ext = d.type === "application/pdf" ? "pdf" : d.type === "image/png" ? "png" : "jpg";
        const path = `${folder}/${i + 1}.${ext}`;
        const { error } = await supabase.storage.from("documents").upload(path, d.blob, { contentType: d.type });
        if (error) throw new Error(`Document ${i + 1} upload nahi hua: ${error.message}`);
        paths.push(path);
      }
      const { data, error } = await supabase.rpc("create_token", {
        p_name: name.trim(),
        p_mobile: mobile,
        p_account: account,
        p_work: work,
        p_desc: desc,
        p_ref_mobile: refMobile,
        p_ref_name: refName,
        p_docs: paths,
      });
      if (error) throw new Error(error.message);
      const r = data as { token_code: string };
      setResult({
        token_code: r.token_code,
        name: name.trim(),
        mobile,
        message: adminAlertMessage({
          token_code: r.token_code,
          customer_name: name.trim(),
          mobile,
          work_type: work,
          account_no: account || null,
          description: desc || null,
          referral_name: refName || null,
          referral_mobile: refMobile || null,
          docs: paths.length,
        }),
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Token nahi bana, dobara koshish karo");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  if (result) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 p-4 text-center">
        <CheckCircle2 className="h-10 w-10 text-success" />
        <p className="text-sm font-semibold uppercase tracking-widest text-muted-foreground">Aapka Token</p>
        <div className="animate-token-pop rounded-xl bg-brand px-8 py-4 font-display text-6xl font-bold tracking-wider text-primary-foreground shadow-token">
          {result.token_code}
        </div>
        <p className="text-lg font-semibold">{result.name}</p>
        <p className="text-sm text-success">✓ Admin ko alert chala gaya — Admin page par dikh raha hai</p>
        <div className="grid w-full gap-2">
          <Button asChild variant="whatsapp" size="lg">
            <a href={waLink(ADMIN_WHATSAPP, result.message)} target="_blank" rel="noreferrer">
              <MessageCircle /> Admin ko WhatsApp Bhejo
            </a>
          </Button>
          <Button asChild variant="outline" size="lg">
            <a
              href={customerWa(
                result.mobile,
                `Namaste ${result.name} ji 🙏\nAapka token ${result.token_code} ban gaya hai.\n— Aviraj Gyan Setu CSC`,
              )}
              target="_blank"
              rel="noreferrer"
            >
              <MessageCircle /> Customer ko Token WhatsApp Karo
            </a>
          </Button>
          <Button variant="saffron" size="xl" onClick={reset}>
            NAYA TOKEN BANAO
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="flex items-center justify-between px-3 pb-1 pt-2">
        <h2 className="font-display text-xl font-bold tracking-wide text-primary">TOKEN SYSTEM</h2>
        <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            setVoiceMuted(!muted);
            setMuted(!muted);
          }}
          aria-label={muted ? "Awaaz chalu karo" : "Awaaz band karo"}
          title={muted ? "Computer ki awaaz band hai" : "Computer bolkar batayega"}
          className="grid h-7 w-7 place-items-center rounded-md border text-muted-foreground hover:bg-muted"
        >
          {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
        </button>
        <div className="flex overflow-hidden rounded-md border text-xs font-semibold" role="group" aria-label="Bolne ki bhasha">
          {(["hi-IN", "en-IN"] as const).map((l) => (
            <button
              key={l}
              type="button"
              onClick={() => setLang(l)}
              className={cn(
                "px-2 py-1 transition-colors",
                lang === l ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:bg-muted",
              )}
            >
              {l === "hi-IN" ? "🎤 हिंदी" : "🎤 English"}
            </button>
          ))}
        </div>
        </div>
      </div>
      {heard && (
        <p className="mx-3 mb-1 truncate rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground" aria-live="polite">
          🎤 Sun raha hai: <span className="font-semibold text-foreground">{heard}</span>
        </p>
      )}

      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 pb-2">
        <Row label="Customer Naam" required>
          <input
            className={inputCls}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ramesh Kumar"
            maxLength={100}
            autoComplete="off"
          />
          <MicButton
            lang={lang}
            label="Naam bolo"
            onInterim={setHeard}
            onFinal={(t) => {
              setHeard("");
              const n = spokenToName(t);
              setName(n);
              setNameRaw({ roman: n, raw: t });
              speak(phrase.name(lang, t), lang, true);
            }}
          />
        </Row>
        <Row label="Mobile No" required>
          <input
            className={cn(inputCls, "font-display text-lg tracking-wider")}
            value={mobile}
            onChange={(e) => {
              setMobile(normalizeMobile(e.target.value));
              setMobileCheck(null);
            }}
            placeholder="10 digit"
            inputMode="numeric"
            autoComplete="off"
          />
          <MicButton
            lang={lang}
            label="Mobile number bolo"
            continuous
            stopWhen={fullNumber}
            onInterim={setHeard}
            onFinal={(t, c) => onVoiceMobile(t, c, false)}
          />
        </Row>
        {mobileCheck && mobileCheck.value === mobile && (
          <ConfirmBar
            check={mobileCheck}
            onYes={() => setMobileCheck({ ...mobileCheck, confirmed: true })}
            onListen={() => speak(phrase.mobileConfirm(lang, mobile, spokenName() || undefined), lang, true)}
            onRetry={() => {
              setMobile("");
              setMobileCheck(null);
            }}
          />
        )}
        <Row label="Account No">
          <input
            className={cn(inputCls, "font-display text-lg tracking-wider")}
            value={account}
            onChange={(e) => setAccount(e.target.value.replace(/[^0-9A-Za-z]/g, "").slice(0, 30))}
            placeholder="(Optional)"
            inputMode="numeric"
            autoComplete="off"
          />
          <MicButton
            lang={lang}
            label="Account number bolo"
            continuous
            onInterim={setHeard}
            onFinal={(t) => {
              setHeard("");
              const acc = parseSpokenDigits(t).slice(0, 30);
              setAccount(acc);
              if (acc) speak(phrase.account(lang, acc), lang, true);
            }}
          />
        </Row>
        <Row label="Kaam" required>
          <div className="grid w-full grid-cols-2 gap-1.5">
            {WORK_TYPES.map((w) => (
              <button
                key={w.value}
                type="button"
                onClick={() => {
                  setWork(w.value);
                  speak(phrase.work(lang, w.label), lang);
                }}
                className={cn(
                  "h-9 rounded-md border px-2 text-left text-sm font-semibold leading-tight transition-colors",
                  work === w.value
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-input bg-card hover:bg-secondary",
                )}
              >
                {w.label}
                <span className={cn("block text-[10px] font-normal", work === w.value ? "opacity-80" : "text-muted-foreground")}>
                  {w.value}
                </span>
              </button>
            ))}
          </div>
        </Row>
        <Row label="Detail">
          <input
            className={inputCls}
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            placeholder="(Optional) kaam ki jankari"
            maxLength={1000}
          />
          <MicButton
            lang={lang}
            label="Detail bolo"
            onInterim={setHeard}
            onFinal={(t) => {
              setHeard("");
              setDesc((d) => (d ? d + " " : "") + spokenToSentence(t));
            }}
          />
        </Row>

        <button
          type="button"
          onClick={() => setRefOpen((v) => !v)}
          className="flex items-center gap-2 rounded-md px-1 py-1 text-sm font-semibold text-primary hover:bg-secondary"
        >
          <UserPlus className="h-4 w-4" /> Referral Jodo
          <ChevronDown className={cn("ml-auto h-4 w-4 transition-transform", refOpen && "rotate-180")} />
        </button>
        {refOpen && (
          <div className="space-y-2 rounded-md bg-secondary/40 p-2">
            <Row label="Referral Mobile">
              <input
                className={cn(inputCls, "font-display tracking-wider")}
                value={refMobile}
                onChange={(e) => {
                  setRefMobile(normalizeMobile(e.target.value));
                  setRefCheck(null);
                }}
                placeholder="10 digit"
                inputMode="numeric"
              />
              <MicButton
                lang={lang}
                label="Referral mobile bolo"
                continuous
                stopWhen={fullNumber}
                onInterim={setHeard}
                onFinal={(t, c) => onVoiceMobile(t, c, true)}
              />
            </Row>
            {refCheck && refCheck.value === refMobile && (
              <ConfirmBar
                check={refCheck}
                onYes={() => setRefCheck({ ...refCheck, confirmed: true })}
                onListen={() => speak(phrase.refConfirm(lang, refMobile), lang, true)}
                onRetry={() => {
                  setRefMobile("");
                  setRefCheck(null);
                }}
              />
            )}
            <Row label="Referral Naam">
              <input
                className={inputCls}
                value={refName}
                onChange={(e) => setRefName(e.target.value)}
                placeholder="Naam"
                maxLength={100}
              />
              <MicButton
                lang={lang}
                label="Referral naam bolo"
                onInterim={setHeard}
                onFinal={(t) => {
                  setHeard("");
                  setRefName(spokenToName(t));
                }}
              />
            </Row>
          </div>
        )}

        <button
          type="button"
          onClick={() => setDocsOpen((v) => !v)}
          className="flex items-center gap-2 rounded-md px-1 py-1 text-sm font-semibold text-primary hover:bg-secondary"
        >
          <FileImage className="h-4 w-4" /> Document / Aadhaar Photo
          {docs.length > 0 && (
            <span className="rounded-full bg-saffron px-2 text-xs text-saffron-foreground">{docs.length}</span>
          )}
          <ChevronDown className={cn("ml-auto h-4 w-4 transition-transform", docsOpen && "rotate-180")} />
        </button>
        {docsOpen && <DocCapture docs={docs} onChange={setDocs} capture={capture} cam2Live={cam2Live} />}
      </div>

      <div className="border-t bg-card px-3 py-2.5">
        <Button type="submit" variant="saffron" size="xl" className="w-full text-2xl" disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : null}
          {busy ? "BAN RAHA HAI…" : "TOKEN BANAO"}
        </Button>
      </div>
    </form>
  );
}
