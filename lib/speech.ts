/**
 * Voice helpers: spoken Hindi/English numbers -> digits, Devanagari -> Hinglish (Roman),
 * plus a tiny wrapper around the browser SpeechRecognition API.
 */

const DEVANAGARI_DIGITS: Record<string, string> = {
  "०": "0", "१": "1", "२": "2", "३": "3", "४": "4",
  "५": "5", "६": "6", "७": "7", "८": "8", "९": "9",
};

const NUMBER_WORDS: Record<string, string> = {
  // English
  zero: "0", oh: "0", o: "0", one: "1", two: "2", three: "3", four: "4",
  five: "5", six: "6", seven: "7", eight: "8", nine: "9",
  // Hindi (Roman)
  shunya: "0", shoonya: "0", sunya: "0", shuny: "0", sifar: "0", sifr: "0",
  ek: "1", do: "2", teen: "3", tin: "3", char: "4", chaar: "4", chār: "4",
  panch: "5", paanch: "5", pach: "5", paach: "5", panj: "5",
  chhe: "6", chhah: "6", chhai: "6", che: "6", cheh: "6", chah: "6", chhaa: "6",
  saat: "7", sat: "7", aath: "8", ath: "8", aat: "8", nau: "9", nao: "9", now: "9",
  // Hindi (Devanagari)
  "शून्य": "0", "शुन्य": "0", "सुन्य": "0", "सून्य": "0", "ज़ीरो": "0", "जीरो": "0", "सिफ़र": "0", "सिफर": "0",
  "एक": "1", "वन": "1", "दो": "2", "टू": "2", "तीन": "3", "थ्री": "3", "चार": "4", "फोर": "4",
  "पांच": "5", "पाँच": "5", "पाच": "5", "फाइव": "5",
  "छह": "6", "छः": "6", "छे": "6", "छै": "6", "छ": "6", "सिक्स": "6",
  "सात": "7", "सेवन": "7", "आठ": "8", "एट": "8", "नौ": "9", "नो": "9", "नाइन": "9",
};

/** Spoken groups ("ninety eight", "twenty") — Chrome usually returns digits, this covers the rest. */
const TEENS: Record<string, string> = {
  ten: "10", eleven: "11", twelve: "12", thirteen: "13", fourteen: "14", fifteen: "15",
  sixteen: "16", seventeen: "17", eighteen: "18", nineteen: "19", "दस": "10",
};
const TENS: Record<string, string> = {
  twenty: "2", thirty: "3", forty: "4", fifty: "5", sixty: "6", seventy: "7", eighty: "8", ninety: "9",
};
/** Common recognizer mishearings of English digits. */
const SOUNDALIKE: Record<string, string> = { to: "2", too: "2", for: "4", ate: "8", won: "1" };
/** Words people say around a number that carry no digit. */
const FILLER = new Set([
  "plus", "mera", "meri", "mere", "number", "nambar", "mobile", "phone", "hai", "he", "ka", "ki", "ke",
  "is", "my", "and", "aur", "ji", "the", "मेरा", "मेरी", "नंबर", "नम्बर", "मोबाइल", "फोन", "है", "का", "की", "के",
  "प्लस", "और", "जी",
]);

const REPEAT_WORDS: Record<string, number> = {
  double: 2, dubble: 2, "डबल": 2, triple: 3, tripple: 3, "ट्रिपल": 3,
};

/** Convert Devanagari digits (०-९) to ASCII digits. */
export function devanagariDigitsToAscii(text: string): string {
  return text.replace(/[०-९]/g, (d) => DEVANAGARI_DIGITS[d] ?? d);
}

/** Digits heard in spoken text plus any words that were not understood (never guessed). */
export function parseSpokenDigitsDetailed(text: string): { digits: string; unknown: string[] } {
  const cleaned = devanagariDigitsToAscii(text).toLowerCase().replace(/[,.\-–_/()+]/g, " ");
  const words = cleaned
    .split(/\s+/)
    .map((w) => w.replace(/[।?!:;'"]/g, ""))
    .filter(Boolean);
  let out = "";
  let repeat = 1;
  const unknown: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i] ?? "";
    if (/^\d+$/.test(w)) {
      out += w.charAt(0).repeat(repeat - 1) + w;
      repeat = 1;
      continue;
    }
    if (REPEAT_WORDS[w]) {
      repeat = REPEAT_WORDS[w];
      continue;
    }
    const tens = TENS[w];
    if (tens) {
      const unit = NUMBER_WORDS[words[i + 1] ?? ""];
      if (unit && unit !== "0") {
        out += tens + unit;
        i++;
      } else out += tens + "0";
      repeat = 1;
      continue;
    }
    const digit = NUMBER_WORDS[w] ?? TEENS[w] ?? SOUNDALIKE[w];
    if (digit !== undefined) {
      out += digit.length === 1 ? digit.repeat(repeat) : digit;
      repeat = 1;
      continue;
    }
    // Mixed tokens like "98abc76" -> keep their digits
    const embedded = w.replace(/\D/g, "");
    if (embedded) out += embedded;
    else if (!FILLER.has(w)) unknown.push(w);
    repeat = 1;
  }
  return { digits: out, unknown };
}

/**
 * Turn spoken text like "saat aath nau", "seven eight nine", "सात आठ नौ", "७८९"
 * or "double five" into a plain digit string.
 */
export function parseSpokenDigits(text: string): string {
  return parseSpokenDigitsDetailed(text).digits;
}

export type MobileSpeech = {
  ok: boolean;
  /** The 10-digit number — empty unless ok. */
  mobile: string;
  /** Every digit that was heard (after dropping +91 / leading 0). */
  heard: string;
  unknown: string[];
  reason: string | null;
};

/**
 * Strict voice parser for mobile numbers: never truncates, pads or guesses.
 * Incomplete or extra digits are rejected so the operator repeats the number.
 */
export function parseMobileSpeech(text: string): MobileSpeech {
  const { digits, unknown } = parseSpokenDigitsDetailed(text);
  let d = digits;
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  let reason: string | null = null;
  if (d.length === 0) reason = "Number sunai nahi diya — dobara bolo";
  else if (d.length < 10) reason = `Sirf ${d.length} digit sunai diye — poora number dobara bolo`;
  else if (d.length > 10) reason = `${d.length} digit sunai diye — number dobara bolo`;
  else if (!isValidMobile(d)) reason = "Mobile number 6, 7, 8 ya 9 se shuru hota hai — dobara bolo";
  return { ok: !reason, mobile: reason ? "" : d, heard: d, unknown, reason };
}

/** Count digits heard so far (used to stop listening once a full number was spoken). */
export function spokenDigitCount(text: string): number {
  const d = parseSpokenDigits(text);
  return d.length >= 12 && d.startsWith("91") ? d.length - 2 : d.length;
}

/** Typed numbers: remove formatting, never truncate, pad or silently drop uncertain characters. */
export function normalizeMobile(text: string): string {
  let digits = devanagariDigitsToAscii(text).replace(/[\s()+-]/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  return digits;
}

/** Indian mobile: exactly 10 digits starting with 6, 7, 8 or 9. */
export function isValidMobile(mobile: string): boolean {
  return /^[6-9][0-9]{9}$/.test(mobile);
}

// ---------- Devanagari -> Roman (Hinglish) ----------

const CONSONANTS: Record<string, string> = {
  "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "n",
  "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "n",
  "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n",
  "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
  "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m",
  "य": "y", "र": "r", "ल": "l", "व": "v", "श": "sh", "ष": "sh",
  "स": "s", "ह": "h", "ळ": "l",
  "क़": "q", "ख़": "kh", "ग़": "gh", "ज़": "z", "ड़": "r", "ढ़": "rh", "फ़": "f",
};
const NUKTA_FORMS: Record<string, string> = { "क": "q", "ख": "kh", "ग": "gh", "ज": "z", "ड": "r", "ढ": "rh", "फ": "f" };
const VOWELS: Record<string, string> = {
  "अ": "a", "आ": "aa", "इ": "i", "ई": "ee", "उ": "u", "ऊ": "oo", "ऋ": "ri",
  "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "ऑ": "o", "ऍ": "e",
};
const MATRAS: Record<string, string> = {
  "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "ृ": "ri",
  "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॉ": "o", "ॅ": "e",
};
const HALANT = "्";
const NUKTA = "़";

/** Common name words whose usual English spelling differs from letter-by-letter output. */
const NAME_EXCEPTIONS: Record<string, string> = {
  "सिंह": "singh", "सिंग": "singh", "चौधरी": "chaudhary", "लाल": "lal", "राम": "ram",
  "देवी": "devi", "कुमारी": "kumari", "प्रसाद": "prasad", "मोहम्मद": "mohammad",
};

function transliterateWord(word: string): string {
  const exc = NAME_EXCEPTIONS[word];
  if (exc) return exc;
  const chars = Array.from(word);
  let out = "";
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i] ?? "";
    if (CONSONANTS[c] !== undefined) {
      let roman: string = CONSONANTS[c] ?? "";
      if (chars[i + 1] === NUKTA) {
        roman = NUKTA_FORMS[c] ?? roman;
        i++;
      }
      const next = chars[i + 1] ?? "";
      if (next === HALANT) {
        out += roman;
        i++;
      } else if (next && MATRAS[next] !== undefined) {
        out += roman + MATRAS[next];
        i++;
      } else {
        const isLast = i === chars.length - 1;
        // Final schwa is dropped ("रमेश" -> "ramesh"), except one-letter words and
        // conjunct endings ("नरेंद्र" -> "narendra", "मित्र" -> "mitra").
        const afterConjunct = chars[i - 1] === HALANT;
        out += roman + (isLast && chars.length > 1 && !afterConjunct ? "" : "a");
      }
    } else if (VOWELS[c] !== undefined) {
      out += VOWELS[c];
    } else if (c === "ं" || c === "ँ") {
      out += "n";
    } else if (c === "ः") {
      out += "h";
    } else if (DEVANAGARI_DIGITS[c]) {
      out += DEVANAGARI_DIGITS[c];
    } else if (c === "।") {
      out += ".";
    } else {
      out += c;
    }
  }
  return out;
}

export function hasDevanagari(text: string): boolean {
  return /[\u0900-\u097F]/.test(text);
}

/** "रमेश कुमार" -> "ramesh kumar" (Roman). Non-Devanagari text is left as is. */
export function toHinglish(text: string): string {
  if (!hasDevanagari(text)) return text;
  return text
    .split(/(\s+)/)
    .map((part) => (hasDevanagari(part) ? transliterateWord(part) : part))
    .join("");
}

/** Title-case every word: "ramesh kumar" -> "Ramesh Kumar". */
export function titleCase(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/(^|\s)(\p{L})/gu, (_m, sp: string, ch: string) => sp + ch.toUpperCase());
}

/** Spoken name -> clean Hinglish name like "Ramesh Kumar". */
export function spokenToName(text: string): string {
  return titleCase(toHinglish(text).replace(/[^\p{L}\s.']/gu, " "));
}

/** Spoken sentence -> Hinglish sentence (first letter capitalised). */
export function spokenToSentence(text: string): string {
  const t = toHinglish(text).replace(/\s+/g, " ").trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : t;
}

// ---------- SpeechRecognition wrapper ----------

export type SpeechLang = "hi-IN" | "en-IN";

type RecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult:
    | ((e: {
        resultIndex: number;
        results: ArrayLike<ArrayLike<{ transcript: string; confidence: number }> & { isFinal: boolean }>;
      }) => void)
    | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};

export function getRecognitionCtor(): (new () => RecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => RecognitionLike; webkitSpeechRecognition?: new () => RecognitionLike };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

let active: RecognitionLike | null = null;

export type VoiceLogEntry = { t: string; kind: "start" | "interim" | "final" | "error" | "end"; lang: string; text: string };
const voiceLog: VoiceLogEntry[] = [];
/** Developer diagnostics: last 50 recognition events (window.agsVoiceLog in the console). */
function logVoice(kind: VoiceLogEntry["kind"], lang: string, text: string) {
  voiceLog.push({ t: new Date().toISOString().slice(11, 19), kind, lang, text });
  if (voiceLog.length > 50) voiceLog.shift();
  if (typeof window !== "undefined") (window as unknown as { agsVoiceLog: VoiceLogEntry[] }).agsVoiceLog = voiceLog;
  if (kind !== "interim") console.debug(`[voice] ${kind} ${lang}: ${text}`);
}

export function listenOnce(opts: {
  lang: SpeechLang;
  onInterim?: ((text: string) => void) | undefined;
  /** confidence = lowest confidence of the final segments (0 when the browser doesn't report it). */
  onFinal: (text: string, confidence: number) => void;
  onEnd: () => void;
  onError?: ((error: string) => void) | undefined;
  /** Keep listening through pauses (numbers spoken in groups) until stopWhen or the user stops. */
  continuous?: boolean | undefined;
  stopWhen?: ((finalText: string) => boolean) | undefined;
}): (() => void) | null {
  const Ctor = getRecognitionCtor();
  if (!Ctor) return null;
  active?.abort();
  // Don't let our own voice readout be recognised as the customer's speech.
  if (typeof window !== "undefined") window.speechSynthesis?.cancel();
  const rec = new Ctor();
  active = rec;
  rec.lang = opts.lang;
  rec.continuous = !!opts.continuous;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  let finalText = "";
  let minConf = 1;
  let sawConf = false;
  // Safety: never keep the mic open forever.
  const limit = setTimeout(() => rec.stop(), opts.continuous ? 20_000 : 12_000);
  rec.onresult = (e) => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      const alt = r?.[0];
      const text = alt?.transcript ?? "";
      if (r?.isFinal) {
        finalText += text + " ";
        if (alt && alt.confidence > 0) {
          sawConf = true;
          minConf = Math.min(minConf, alt.confidence);
        }
        logVoice("final", opts.lang, `${text} (${alt?.confidence?.toFixed(2) ?? "?"})`);
      } else interim += text;
    }
    if (interim) {
      logVoice("interim", opts.lang, interim);
      opts.onInterim?.(finalText + interim);
    }
    if (opts.stopWhen?.(finalText)) rec.stop();
  };
  rec.onerror = (e) => {
    logVoice("error", opts.lang, e.error);
    opts.onError?.(e.error);
  };
  rec.onend = () => {
    clearTimeout(limit);
    logVoice("end", opts.lang, finalText.trim());
    if (active === rec) active = null;
    if (finalText.trim()) opts.onFinal(finalText.trim(), sawConf ? minConf : 0);
    opts.onEnd();
  };
  try {
    rec.start();
    logVoice("start", opts.lang, opts.continuous ? "continuous" : "single");
  } catch {
    clearTimeout(limit);
    return null;
  }
  return () => rec.stop();
}
