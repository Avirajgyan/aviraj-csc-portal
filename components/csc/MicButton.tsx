import { useEffect, useRef, useState } from "react";
import { Mic, MicOff } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { getRecognitionCtor, listenOnce, type SpeechLang } from "@/lib/speech";

const SPEECH_ERRORS: Record<string, string> = {
  "no-speech": "Kuch sunai nahi diya — mic ke paas dobara bolo",
  "not-allowed": "Mic ki permission do (browser me Allow dabao)",
  "service-not-allowed": "Mic ki permission do (browser me Allow dabao)",
  "audio-capture": "Mic nahi mila",
  network: "Voice ke liye internet chahiye — abhi type karke bharo",
};

export function MicButton({
  lang,
  onFinal,
  onInterim,
  label,
  continuous,
  stopWhen,
}: {
  lang: SpeechLang;
  onFinal: (text: string, confidence: number) => void;
  onInterim?: ((text: string) => void) | undefined;
  label: string;
  /** Keep listening through pauses (for numbers); stops on stopWhen or a second click. */
  continuous?: boolean | undefined;
  stopWhen?: ((finalText: string) => boolean) | undefined;
}) {
  const [listening, setListening] = useState(false);
  const [supported, setSupported] = useState(true);
  const stopRef = useRef<(() => void) | null>(null);

  useEffect(() => setSupported(!!getRecognitionCtor()), []);

  const toggle = () => {
    if (listening) {
      stopRef.current?.();
      return;
    }
    const stop = listenOnce({
      lang,
      onInterim,
      onFinal,
      continuous,
      stopWhen,
      onError: (err) => {
        const msg = SPEECH_ERRORS[err];
        if (msg) toast.error(msg);
      },
      onEnd: () => {
        setListening(false);
        stopRef.current = null;
      },
    });
    if (stop) {
      stopRef.current = stop;
      setListening(true);
    }
  };

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={!supported}
      aria-label={label}
      title={supported ? label : "Is browser me voice nahi chalta — Chrome use karein"}
      className={cn(
        "relative grid h-9 w-9 shrink-0 place-items-center rounded-md border transition-colors",
        listening
          ? "border-live bg-live text-live-foreground"
          : "border-input bg-secondary text-secondary-foreground hover:bg-secondary/70",
        !supported && "opacity-40",
      )}
    >
      {supported ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
      {listening && <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-live animate-live" />}
    </button>
  );
}
