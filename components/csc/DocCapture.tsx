import { useRef } from "react";
import { Camera, FileText, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MAX_DOCS } from "@/lib/csc";

export type DocItem = { id: string; blob: Blob; url: string; type: string; name: string };

export function DocCapture({
  docs,
  onChange,
  capture,
  cam2Live,
}: {
  docs: DocItem[];
  onChange: (docs: DocItem[]) => void;
  capture: () => Promise<Blob | null>;
  cam2Live: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const full = docs.length >= MAX_DOCS;

  const add = (items: DocItem[]) => onChange([...docs, ...items].slice(0, MAX_DOCS));

  const snap = async () => {
    const blob = await capture();
    if (!blob) return;
    add([{ id: crypto.randomUUID(), blob, url: URL.createObjectURL(blob), type: "image/jpeg", name: `photo-${docs.length + 1}.jpg` }]);
  };

  const onFiles = (files: FileList | null) => {
    if (!files) return;
    add(
      Array.from(files).map((f) => ({
        id: crypto.randomUUID(),
        blob: f,
        url: URL.createObjectURL(f),
        type: f.type || "application/octet-stream",
        name: f.name,
      })),
    );
    if (fileRef.current) fileRef.current.value = "";
  };

  const remove = (id: string) => {
    const d = docs.find((x) => x.id === id);
    if (d) URL.revokeObjectURL(d.url);
    onChange(docs.filter((x) => x.id !== id));
  };

  return (
    <div className="space-y-2 rounded-md border border-dashed border-primary/40 bg-secondary/40 p-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" onClick={snap} disabled={full || !cam2Live}>
          <Camera /> CAM 2 se Photo Lo
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => fileRef.current?.click()} disabled={full}>
          <Upload /> Upload
        </Button>
        <span className="ml-auto font-display text-sm font-semibold text-muted-foreground">
          {docs.length}/{MAX_DOCS}
        </span>
        <input
          ref={fileRef}
          type="file"
          accept="image/*,application/pdf"
          multiple
          hidden
          onChange={(e) => onFiles(e.target.files)}
        />
      </div>
      {!cam2Live && <p className="text-xs text-muted-foreground">CAM 2 abhi ON nahi hai — Upload se file lagao.</p>}
      {docs.length > 0 && (
        <div className="grid grid-cols-5 gap-1.5">
          {docs.map((d, i) => (
            <div key={d.id} className="group relative aspect-square overflow-hidden rounded border bg-card">
              {d.type.startsWith("image/") ? (
                <img src={d.url} alt={`Document ${i + 1}`} className="h-full w-full object-cover" />
              ) : (
                <div className="grid h-full place-items-center text-muted-foreground">
                  <FileText className="h-6 w-6" />
                </div>
              )}
              <span className="absolute bottom-0 left-0 rounded-tr bg-stage/70 px-1 text-[10px] text-stage-foreground">
                {i + 1}
              </span>
              <button
                type="button"
                onClick={() => remove(d.id)}
                aria-label={`Document ${i + 1} hatao`}
                className="absolute right-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-full bg-destructive text-destructive-foreground"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
