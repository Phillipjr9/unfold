"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { downloadFile, fileIcon, type NamedFile } from "@/lib/files";
import { cn, formatBytes, plural } from "@/lib/format";
import {
  canCopyPicture,
  copyPicture,
  MAX_SHARED_FILES,
  pdfToPictures,
  shareBlocker,
  shareFiles,
  type ShareBlocker,
} from "@/lib/share";

export type ToShare = { files: NamedFile[]; note?: string };

/** For browsers that can't hand over a file: these all take a pasted picture. */
const SITES = [
  ["WhatsApp", "brand-whatsapp.svg", "https://web.whatsapp.com/"],
  ["Facebook", "brand-facebook.svg", "https://www.facebook.com/"],
  ["X", "brand-x.svg", "https://x.com/compose/post"],
  ["LinkedIn", "brand-linkedin.svg", "https://www.linkedin.com/feed/?shareActive=true"],
  ["Telegram", "brand-telegram.svg", "https://web.telegram.org/"],
  ["Gmail", "brand-gmail.svg", "https://mail.google.com/mail/?view=cm&fs=1"],
] as const;

const isPicture = (file: NamedFile) => /\.(jpe?g|png)$/i.test(file.name);

const errorText = (error: unknown) => (error instanceof Error && error.message ? error.message : "Something went wrong.");

function Picture({ file, label }: { file: NamedFile; label: string }) {
  const show = useCallback(
    (node: HTMLImageElement | null) => {
      if (!node) return;
      const url = URL.createObjectURL(file.blob);
      node.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [file],
  );
  // eslint-disable-next-line @next/next/no-img-element
  return <img ref={show} alt={label} className="h-full w-full object-contain" />;
}

/**
 * Sends a finished file to other apps. `prepare` makes the file as the dialog
 * opens, so the tap that shares it has nothing to wait for.
 */
export function ShareDialog({ prepare, onClose }: { prepare: () => Promise<ToShare>; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const making = useRef<Promise<ToShare> | null>(null);
  const drawing = useRef<ReturnType<typeof pdfToPictures> | null>(null);
  const statusLine = useRef<HTMLParagraphElement>(null);
  const [made, setMade] = useState<ToShare | null>(null);
  const [asPictures, setAsPictures] = useState(false);
  const [drawn, setDrawn] = useState<Awaited<ReturnType<typeof pdfToPictures>> | null>(null);
  const [picked, setPicked] = useState(0);
  const [status, setStatus] = useState<{ error?: boolean; text: string } | null>(null);
  const [device] = useState(() => ({
    touch: window.matchMedia("(pointer: coarse)").matches,
    framed: window.self !== window.top,
    canCopy: canCopyPicture(),
  }));

  useEffect(() => {
    // Development runs this twice; an open dialog stays as it is.
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  useEffect(() => {
    let live = true;
    making.current ??= prepare();
    making.current.then(
      (result) => live && setMade(result),
      (error) => live && setStatus({ error: true, text: errorText(error) }),
    );
    return () => {
      live = false;
    };
    // The file is made once, as the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pdf = made?.files.length === 1 && /\.pdf$/i.test(made.files[0].name) ? made.files[0] : null;

  useEffect(() => {
    if (!pdf || !asPictures) return;
    let live = true;
    drawing.current ??= pdfToPictures(pdf);
    drawing.current.then(
      (result) => live && setDrawn(result),
      (error) => live && setStatus({ error: true, text: errorText(error) }),
    );
    return () => {
      live = false;
    };
  }, [pdf, asPictures]);

  // The message sits at the bottom, which a short screen may have scrolled away.
  useEffect(() => {
    statusLine.current?.scrollIntoView({ block: "nearest" });
  }, [status]);

  const files = useMemo(() => (pdf && asPictures ? (drawn?.files ?? []) : (made?.files ?? [])), [pdf, asPictures, drawn, made]);
  const sent = useMemo(() => files.slice(0, MAX_SHARED_FILES), [files]);
  const pictures = sent.length > 0 && sent.every(isPicture);
  const blocker = sent.length > 0 ? shareBlocker(sent) : null;
  const paste = pictures && device.canCopy && !(device.touch && !blocker);
  const current = sent[Math.min(picked, sent.length - 1)];
  const total = pdf && asPictures ? (drawn?.pages ?? 0) : files.length;

  const why = (reason: ShareBlocker) => {
    if (reason === "size") return "Browsers won’t share more than 50 MB at once. Download it instead.";
    if (reason === "browser" && device.framed && "share" in navigator) {
      return "Sharing is blocked while this app is shown inside another page. Open it in its own browser tab.";
    }
    if (reason === "kind") return "Chrome and Edge can’t pass this kind of file to another app. Download it and attach it instead.";
    if (pdf && !asPictures) return "This browser can’t pass a PDF to another app. Choose Pictures to post its pages, or share from your phone.";
    if (paste) return "This browser can’t pass a file to another app, but you can paste the picture.";
    return "This browser can’t pass a file to another app. Download it and attach it instead.";
  };

  const share = async () => {
    setStatus(null);
    try {
      await shareFiles(sent);
    } catch (error) {
      setStatus({ error: true, text: errorText(error) });
    }
  };

  const copy = () =>
    copyPicture(current.blob).then(
      () => setStatus({ text: "Picture copied. Paste it into your post with Ctrl+V (⌘V on a Mac)." }),
      () => setStatus({ error: true, text: "Couldn’t copy the picture here. Download it and attach it instead." }),
    );

  const choose = (next: boolean) => {
    setAsPictures(next);
    setPicked(0);
    setStatus(null);
  };

  const secondary =
    "inline-flex min-h-10 items-center justify-center gap-2 rounded-full border border-ink/15 bg-paper px-4 text-[13px] font-medium text-ink hover:border-ink/40";

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      // A click on the dimmed page around it closes it too.
      onClick={(event) => event.target === event.currentTarget && event.currentTarget.close()}
      aria-labelledby="share-title"
      className="m-auto max-h-[calc(100dvh-1.5rem)] w-[min(27rem,calc(100vw-1.5rem))] overflow-y-auto rounded-[26px] border border-ink/10 bg-paper-3 text-left text-ink shadow-2xl backdrop:bg-ink/45"
    >
      <div className="p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 id="share-title" className="font-serif text-2xl leading-tight">Share</h2>
          <button type="button" onClick={() => dialog.current?.close()} aria-label="Close" className="rounded-full p-2 text-soft hover:bg-paper-2 hover:text-ink">
            <Icon name="close.webp" size={18} />
          </button>
        </div>

        {pdf ? (
          <div role="group" aria-label="Share as" className="mt-3 grid grid-cols-2 gap-1 rounded-full bg-paper-2 p-1">
            {(["PDF file", "Pictures"] as const).map((label) => {
              const on = asPictures === (label === "Pictures");
              return (
                <button key={label} type="button" aria-pressed={on} onClick={() => choose(label === "Pictures")} className={cn("flex h-9 items-center justify-center gap-1.5 rounded-full text-[13px] font-semibold", on ? "bg-paper-3 text-ink shadow-sm" : "text-soft hover:text-ink")}>
                  <Icon name={label === "Pictures" ? "file-jpg.svg" : "file-pdf.svg"} size={20} />
                  {label}
                </button>
              );
            })}
          </div>
        ) : null}
        {pdf && !asPictures && !blocker ? <p className="mt-2 text-xs leading-5 text-soft">Posts on Instagram, Facebook and X don’t take PDFs. Choose Pictures for those.</p> : null}

        {sent.length === 0 ? (
          status?.error ? null : (
            <p role="status" className="mt-4 flex items-center gap-2 text-sm text-soft">
              <span className="spinner" aria-hidden="true" />
              {made ? "Turning the pages into pictures…" : "Preparing your file…"}
            </p>
          )
        ) : (
          <>
            {pictures ? (
              <ul className={cn("mt-3 gap-2", sent.length === 1 ? "flex justify-center" : "grid grid-cols-4")}>
                {sent.map((file, index) => (
                  <li key={file.name} className={sent.length === 1 ? "h-44 w-full" : "h-24"}>
                    <button
                      type="button"
                      onClick={() => setPicked(index)}
                      aria-pressed={sent.length > 1 ? file === current : undefined}
                      className={cn("h-full w-full rounded-xl border bg-white p-1", sent.length > 1 && file === current ? "border-2 border-flame" : "border-ink/10")}
                    >
                      <Picture file={file} label={sent.length === 1 ? "The picture to share" : `Picture ${index + 1}`} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="mt-4 flex justify-center">
                <Icon name={fileIcon(sent[0].name)} size={72} />
              </div>
            )}
            <p className={cn("mt-3 break-all text-xs text-soft", !pictures && "text-center")}>
              {sent.length === 1 ? sent[0].name : plural(sent.length, pictures ? "picture" : "file")} · {formatBytes(sent.reduce((sum, file) => sum + file.blob.size, 0))}
              {total > sent.length ? ` · the first ${sent.length} of ${total}` : ""}
            </p>
            {made?.note ? <p className="mt-2 text-xs leading-5 text-ink">{made.note}</p> : null}

            {!blocker ? (
              <>
                <button type="button" onClick={() => void share()} className="mt-4 inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-flame px-5 text-sm font-semibold text-white hover:bg-ink">
                  <Icon name="share.webp" size={24} />
                  Share to apps
                </button>
                <p className="mt-2 text-center text-xs leading-5 text-soft">
                  Your device lists the apps that can take it. Nothing is saved to your device or uploaded by this site.
                </p>
              </>
            ) : (
              <p className="mt-4 rounded-xl border border-ink/10 bg-paper px-3 py-2 text-[13px] leading-6 text-ink">{why(blocker)}</p>
            )}

            {paste ? (
              <div className="mt-4 border-t border-ink/10 pt-4">
                <p className="text-[13px] font-semibold text-ink">{blocker ? "Paste it into a post" : "Or paste it into a website"}</p>
                <p className="mt-1 text-xs leading-5 text-soft">
                  Each button copies {sent.length > 1 ? "the chosen picture" : "the picture"} and opens the site. Paste it there with Ctrl+V (⌘V on a Mac).
                </p>
                <div className="mt-3 grid grid-cols-3 gap-1">
                  {SITES.map(([name, icon, url]) => (
                    <a key={name} href={url} target="_blank" rel="noopener noreferrer" onClick={() => void copy()} className="flex flex-col items-center gap-1.5 rounded-2xl py-2.5 text-[12px] font-medium text-ink hover:bg-paper-2">
                      <Icon name={icon} size={40} />
                      {name}
                    </a>
                  ))}
                </div>
                <button type="button" onClick={() => void copy()} className={cn(secondary, "mt-2 w-full")}>
                  <Icon name="clipboard.webp" size={20} />
                  Copy picture
                </button>
              </div>
            ) : null}

            {sent.length === 1 || pictures ? (
              <button type="button" onClick={() => downloadFile(current)} className={cn(secondary, "mt-4 w-full")}>
                <Icon name="download.webp" size={20} />
                Download{sent.length > 1 ? ` picture ${sent.indexOf(current) + 1}` : ""}
              </button>
            ) : null}
          </>
        )}

        {status ? (
          <p ref={statusLine} role={status.error ? "alert" : "status"} className={cn("mt-3 rounded-xl border px-3 py-2 text-[13px] leading-6 text-ink", status.error ? "border-flame/30 bg-flame/[0.06]" : "border-moss/30 bg-moss/[0.06]")}>
            {status.text}
          </p>
        ) : null}
      </div>
    </dialog>
  );
}
