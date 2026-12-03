"use client";

import { useEffect, useState } from "react";
import { MAX_CAPTION, MAX_PHOTOS, MAX_SUMMARY, MAX_TITLE, PHOTO_STAGES, STATE_CHOICES, makeSlug, servicesFor, type PublishState } from "@/lib/proof-package/publish";
import { photoToStored } from "@/lib/proof-package/browser-files";
import { btnLine, btnMain, Card, input, small } from "./proof-package-fields";

// "Publish to website": pick photos (from the report, or add some here), say where and what, tick the homeowner's
// written OK, press the button. Only the photos listed here are sent; the server strips their location data and
// checks the wording again. Steps are in plain words on purpose.

export type SeedPhoto = { id: string; dataUrl: string; caption: string };
type Item = SeedPhoto & { stage: string; use: boolean };
type Listed = { slug: string; title: string; state: string; published: boolean };

const hex = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, "0")).join("");

// Re-draws the photo (no metadata survives a canvas) at most 1600 px wide, as a JPEG small enough for one request.
async function webJpeg(dataUrl: string): Promise<Blob> {
  const img = await new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("photo")); i.src = dataUrl; });
  const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.naturalWidth * scale));
  c.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("photo");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
  for (const q of [0.82, 0.7, 0.55]) {
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", q));
    if (blob && blob.size <= 3_800_000) return blob;
  }
  throw new Error("photo");
}

export default function PublishToWebsite({ seed = [] }: { seed?: SeedPhoto[] }) {
  const [items, setItems] = useState<Item[]>([]);
  const [state, setState] = useState<PublishState>("MO");
  const [service, setService] = useState("Roof replacement");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [ok, setOk] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [done, setDone] = useState<string | null>(null);
  const [listed, setListed] = useState<Listed[]>([]);

  const refresh = () => { fetch("/api/dashboard/proof-package/publish", { cache: "no-store" }).then((r) => r.json()).then((b) => setListed(Array.isArray(b.projects) ? b.projects : [])).catch(() => setListed([])); };
  useEffect(refresh, []);

  const services = servicesFor(state);
  function pickState(s: PublishState) { setState(s); if (!servicesFor(s).includes(service)) setService(servicesFor(s)[0]); }
  const used = items.filter((i) => i.use);

  async function addFiles(list: FileList | null) {
    if (!list?.length) return;
    const made: Item[] = [];
    const bad: string[] = [];
    for (const f of Array.from(list).slice(0, MAX_PHOTOS)) {
      setBusy(`Reading ${f.name}…`);
      try { const s = await photoToStored(f); made.push({ id: s.id, dataUrl: s.dataUrl, caption: "", stage: "After", use: true }); } catch (e) { bad.push((e as Error).message); }
    }
    setBusy(null);
    setItems((cur) => [...cur, ...made].slice(0, MAX_PHOTOS));
    setErrors(bad);
  }
  function useReportPhotos() {
    setItems((cur) => [...cur, ...seed.filter((s) => !cur.some((c) => c.id === s.id)).map((s) => ({ ...s, caption: s.caption.slice(0, MAX_CAPTION), stage: "After", use: false }))].slice(0, MAX_PHOTOS));
  }
  const patch = (id: string, p: Partial<Item>) => setItems((cur) => cur.map((i) => (i.id === id ? { ...i, ...p } : i)));

  async function publish() {
    setErrors([]); setDone(null);
    if (used.length === 0) { setErrors(["Add at least one photo and tick \"Use\" under it."]); return; }
    const slug = makeSlug(title, state, () => hex(3));
    const uploaded: { path: string; caption: string; stage: string }[] = [];
    try {
      for (const [n, it] of used.entries()) {
        setBusy(`Sending photo ${n + 1} of ${used.length}…`);
        const blob = await webJpeg(it.dataUrl);
        const r = await fetch(`/api/dashboard/proof-package/publish/photo?slug=${encodeURIComponent(slug)}&n=${n + 1}`, { method: "POST", headers: { "Content-Type": "image/jpeg", "x-cockpit": "1" }, body: blob });
        const b = await r.json().catch(() => ({}));
        if (!r.ok || !b.path) { setErrors([typeof b.error === "string" ? b.error : "A photo could not be sent. Try again."]); setBusy(null); return; }
        uploaded.push({ path: b.path, caption: it.caption, stage: it.stage });
      }
      setBusy("Publishing…");
      const r = await fetch("/api/dashboard/proof-package/publish", { method: "POST", headers: { "Content-Type": "application/json", "x-cockpit": "1" }, body: JSON.stringify({ action: "publish", slug, title, state, service, summary, permission_confirmed: ok, permission_note: note, photos: uploaded }) });
      const b = await r.json().catch(() => ({}));
      if (r.ok && b.ok) { setDone(b.url); setItems([]); setTitle(""); setSummary(""); setOk(false); setNote(""); refresh(); }
      else setErrors(Array.isArray(b.errors) ? b.errors : ["Publishing did not work. Try again in a minute."]);
    } catch {
      setErrors(["A photo could not be read. Try a different photo."]);
    } finally {
      setBusy(null);
    }
  }

  async function takeDown(slug: string) {
    if (!window.confirm("Take this job off the website? The photos stay saved.")) return;
    await fetch("/api/dashboard/proof-package/publish", { method: "POST", headers: { "Content-Type": "application/json", "x-cockpit": "1" }, body: JSON.stringify({ action: "unpublish", slug }) }).catch(() => undefined);
    refresh();
  }

  return (
    <Card id="publish" title="Publish to website" hint="Put real photos of a finished job on the Our Work page. Only the photos you choose here are sent to the website. Their location data is removed. Nothing goes live unless you tick the homeowner's OK.">
      <div className="flex flex-wrap gap-2">
        <label className={`${btnMain} cursor-pointer`}>
          1. Add photos
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
        </label>
        {seed.length > 0 && <button type="button" className={btnLine} onClick={useReportPhotos}>Choose from this report&apos;s photos</button>}
      </div>
      {items.length > 0 && (
        <ul className="grid gap-3 sm:grid-cols-2">
          {items.map((it) => (
            <li key={it.id} className="space-y-2 rounded-xl border border-zinc-200 p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={it.dataUrl} alt="" className="h-40 w-full rounded-lg object-cover" />
              <label className="flex items-center gap-2 text-sm font-bold"><input type="checkbox" className="h-5 w-5" checked={it.use} onChange={(e) => patch(it.id, { use: e.target.checked })} /> Use this photo</label>
              <select aria-label="Before, during or after" className={input} value={it.stage} onChange={(e) => patch(it.id, { stage: e.target.value })}>{PHOTO_STAGES.map((s) => <option key={s}>{s}</option>)}</select>
              <input aria-label="Short caption" className={input} maxLength={MAX_CAPTION} placeholder="Short caption (no address or names)" value={it.caption} onChange={(e) => patch(it.id, { caption: e.target.value })} />
              <button type="button" className={small} onClick={() => setItems((cur) => cur.filter((c) => c.id !== it.id))}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-bold">2. Where was the job?
          <select className={input} value={state} onChange={(e) => pickState(e.target.value as PublishState)}>{STATE_CHOICES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>
          <span className="block text-xs font-normal text-zinc-600">{STATE_CHOICES.find((s) => s.id === state)?.help}</span>
        </label>
        <label className="block text-sm font-bold">3. What kind of work?
          <select className={input} value={service} onChange={(e) => setService(e.target.value)}>{services.map((s) => <option key={s}>{s}</option>)}</select>
        </label>
      </div>
      <label className="block text-sm font-bold">4. Title
        <input className={input} maxLength={MAX_TITLE} placeholder="Example: Siding and gutters on a two-story home" value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="block text-sm font-bold">Short description (optional)
        <span className="block text-xs font-normal text-zinc-600">What was wrong and what we did. No street address, names, prices or town.</span>
        <textarea className={`${input} py-2`} rows={3} maxLength={MAX_SUMMARY} value={summary} onChange={(e) => setSummary(e.target.value)} />
      </label>
      <div className="space-y-2 rounded-xl border border-brand/30 bg-brand-light p-3">
        <label className="flex items-start gap-2 text-sm font-bold"><input type="checkbox" className="mt-0.5 h-5 w-5" checked={ok} onChange={(e) => setOk(e.target.checked)} /> 5. The homeowner said yes, in writing, to showing these photos on our website.</label>
        <input aria-label="Where the written OK is kept" className={input} maxLength={300} placeholder="Where the OK is kept (optional, example: text message, Nov 30)" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <button type="button" className={btnMain} disabled={!!busy || !ok || used.length === 0 || !title.trim()} onClick={publish}>6. Publish to website</button>
      <div aria-live="polite" className="space-y-1 text-sm">
        {busy && <p className="font-bold text-zinc-700">{busy}</p>}
        {errors.length > 0 && <ul className="list-disc space-y-1 pl-5 font-bold text-red-700">{errors.map((e) => <li key={e}>{e}</li>)}</ul>}
        {done && <p className="font-bold text-green-800">Published. See it at <a className="underline" href={done} target="_blank" rel="noreferrer">{done}</a> (the Our Work page updates within 5 minutes).</p>}
      </div>
      {listed.length > 0 && (
        <div className="border-t border-zinc-100 pt-3">
          <h3 className="text-base font-black">Jobs sent from here</h3>
          <ul className="mt-2 space-y-2">
            {listed.map((l) => (
              <li key={l.slug} className="flex flex-wrap items-center gap-2 text-sm"><span className="font-bold">{l.title}</span> · {l.state} · {l.published ? "on the website" : "not published"}
                {l.published && <button type="button" className={small} onClick={() => takeDown(l.slug)}>Take down</button>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
