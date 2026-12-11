/**
 * Voice readout (browser Speech Synthesis — free, runs on the CSC laptop, nothing is sent to an AI service).
 * Numbers are spoken digit-by-digit with pauses; sensitive data (Aadhaar / documents) is never spoken.
 */
import type { SpeechLang } from "./speech";

const MUTE_KEY = "ags-voice-muted";
let last = { text: "", at: 0 };

export function isVoiceMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setVoiceMuted(muted: boolean) {
  try {
    localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
  } catch {
    /* ignore */
  }
  if (muted) stopSpeaking();
}

function pickVoice(lang: SpeechLang): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis.getVoices();
  const norm = (l: string) => l.replace("_", "-").toLowerCase();
  const exact = voices.filter((v) => norm(v.lang) === lang.toLowerCase());
  const prefix = lang.slice(0, 2);
  const family = voices.filter((v) => norm(v.lang).startsWith(prefix));
  // Google voices sound most natural in Chrome; then any exact match; then same language.
  return exact.find((v) => /google/i.test(v.name)) ?? exact[0] ?? family.find((v) => /google/i.test(v.name)) ?? family[0];
}

export function stopSpeaking() {
  if (typeof window !== "undefined") window.speechSynthesis?.cancel();
}

/** Speak once; the same sentence within 6 sec is not repeated (force = "Dobara suno"). */
export function speak(text: string, lang: SpeechLang, force = false) {
  if (typeof window === "undefined" || !window.speechSynthesis || isVoiceMuted() || !text) return;
  const now = Date.now();
  if (!force && last.text === text && now - last.at < 6000) return;
  last = { text, at: now };
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang;
  const v = pickVoice(lang);
  if (v) u.voice = v;
  u.rate = 0.92;
  // Chrome can drop an utterance queued in the same tick as cancel().
  setTimeout(() => synth.speak(u), 60);
}

/** "9876543210" -> "9, 8, 7, 6, 5, 4, 3, 2, 1, 0" (commas = natural pauses). */
export function spellDigits(digits: string): string {
  return digits.replace(/\D/g, "").split("").join(", ");
}

/** "AGS-001" -> "A G S, 0, 0, 1" so it is never read as "minus one". */
export function spellToken(code: string): string {
  const [letters = "", num = ""] = code.split("-");
  return `${letters.split("").join(" ")}, ${spellDigits(num)}`;
}

const hi = (lang: SpeechLang) => lang === "hi-IN";

export const phrase = {
  name: (lang: SpeechLang, name: string) => (hi(lang) ? `ग्राहक का नाम ${name} है।` : `Customer name is ${name}.`),
  mobileConfirm: (lang: SpeechLang, mobile: string, name?: string) =>
    hi(lang)
      ? `${name ? `ग्राहक का नाम ${name} है। ` : ""}मोबाइल नंबर ${spellDigits(mobile)} है। क्या जानकारी सही है?`
      : `${name ? `Customer name is ${name}. ` : ""}Mobile number ${spellDigits(mobile)}. Is this correct?`,
  refConfirm: (lang: SpeechLang, mobile: string) =>
    hi(lang) ? `रेफरल मोबाइल नंबर ${spellDigits(mobile)} है। क्या सही है?` : `Referral mobile number ${spellDigits(mobile)}. Is this correct?`,
  account: (lang: SpeechLang, acc: string) =>
    hi(lang) ? `खाता नंबर ${spellDigits(acc)} है।` : `Account number ${spellDigits(acc)}.`,
  work: (lang: SpeechLang, label: string) => (hi(lang) ? `काम: ${label}।` : `Work: ${label}.`),
  repeat: (lang: SpeechLang) =>
    hi(lang) ? "नंबर पूरा सुनाई नहीं दिया। कृपया दोबारा बोलें।" : "The number was not complete. Please say it again.",
  token: (lang: SpeechLang, code: string) =>
    hi(lang) ? `टोकन नंबर ${spellToken(code)} तैयार है। कृपया प्रतीक्षा करें।` : `Token number ${spellToken(code)} is ready. Please wait.`,
};
