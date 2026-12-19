/**
 * The partner's page for a sign link (#/sign/<id>?k=<key>), in any browser, without an account.
 *
 * It downloads the sealed package, opens it with the key from the link, shows the document as the
 * sender exported it, and lets the partner fill only the blanks the sender listed: text, dates,
 * checks, signature and initials. Submit seals the entries with the same key and sends them back.
 *
 * main.tsx loads this instead of the app, so nothing of a library, profiles or saved ink in this
 * browser is read here. The document and everything typed stay in memory for this visit only; the
 * only thing written to storage is the light/dark choice.
 */
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { EMPTY_PROFILE, valueFor } from '../engine/profile';
import type { Item, PageInfo } from '../engine/types';
import type { EditorState } from '../state/editor';
import type { InkId, Saved, SavedInk } from '../state/storage';
import { Ctx, type WorkspaceContext } from '../ui/context';
import { hitPads } from '../ui/hitPads';
import { Icon } from '../ui/Icons';
import { itemFrame, ItemFace } from '../ui/ItemView';
import { JarvisMark } from '../ui/Jarvis';
import { SignatureDialog } from '../ui/SignatureDialog';
import { ThemeToggle } from '../ui/ThemeToggle';
import { baselineRatio, DOC_FONT, DOC_LINE_HEIGHT, rasterizeText } from '../ui/textMetrics';
import { defaultApi, SignApiError, submitEntries } from './api';
import { applyEntries } from './apply';
import { blankLabel } from './blanks';
import { openLink, sealEntries, signedName, type OpenedLink } from './flow';
import { parseLink } from './link';
import type { Entry, SendBlank } from './package';
import { LIMITS } from './validate';
import './sign.css';

export function mountSign(root: HTMLElement): void {
  createRoot(root).render(
    <StrictMode>
      <SignApp />
    </StrictMode>,
  );
}

type Role = 'signature' | 'initials';
type Failure = { title: string; text: string; retry?: boolean };
interface Ready extends OpenedLink {
  id: string;
  key: string;
  proxy: PDFDocumentProxy;
  pages: PageInfo[];
  blanks: SendBlank[];
}

const title = (name: string) => name.replace(/\.pdf$/i, '').replace(/_+/g, ' ').trim() || 'Document';
const isInk = (b: SendBlank): b is SendBlank & { kind: Role } => !b.widget && (b.kind === 'signature' || b.kind === 'initials');
const isCheck = (b: SendBlank) => (b.widget ? b.widgetType === 'checkbox' : b.kind === 'check');

/** Same canvas budget as the editor's pages (src/ui/PageView.tsx). */
const MAX_PIXELS = 9_000_000;
/** Phones and tablets: blanks get the editor's touch margins (src/ui/hitPads.ts) and text fields stay at 16px, below which iOS zooms the page on focus. */
const TOUCH = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
/** Longest side kept for ink: plenty for print, small enough that many initials fit the 5 MB reply. */
const INK_SIDE: Record<Role, number> = { signature: 1200, initials: 600 };

function failureOf(error: unknown): Failure {
  if (error instanceof SignApiError) {
    if (error.status === 0) return { title: 'Offline', text: 'Can’t reach the server.', retry: true };
    // Also what a partner sees after signing, once the sender's app has collected the entries and cleared the link,
    // and on any visit after the first to an expired link, which the relay deletes when it reports it.
    if (error.status === 404) return { title: 'Link closed', text: 'It was signed, revoked or expired. Ask the sender if you need a new one.' };
    if (error.status === 410 && error.code === 'signed') return { title: 'Already signed', text: 'This link has been used.' };
    if (error.status === 410) return { title: 'Link expired', text: 'Ask the sender for a new one.' };
    return { title: 'Server error', text: 'Try again in a moment.', retry: true };
  }
  return { title: 'Link damaged', text: 'This link doesn’t open. Ask the sender for a new one.' };
}

/** Scales ink down to `side` on its longest edge, as a PNG. */
async function shrink(ink: SavedInk, side: number): Promise<SavedInk> {
  const img = new Image();
  img.src = ink.src;
  await img.decode();
  const scale = side / Math.max(img.naturalWidth, img.naturalHeight);
  if (scale >= 1) return ink;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const c = canvas.getContext('2d')!;
  c.imageSmoothingQuality = 'high';
  c.drawImage(img, 0, 0, canvas.width, canvas.height);
  return { src: canvas.toDataURL('image/png'), aspect: canvas.width / canvas.height };
}

/** A placed value, drawn as the editor draws it but not movable. */
function Mark({ item, zoom }: { item: Item; zoom: number }) {
  const frame = itemFrame(item);
  const style = {
    left: frame.x * zoom,
    top: frame.y * zoom,
    width: item.type === 'text' ? undefined : frame.w * zoom,
    height: frame.h * zoom,
    color: item.type === 'text' ? item.color : undefined,
  };
  const font = item.type === 'text' ? `${item.fontSize * zoom}px/${DOC_LINE_HEIGHT} ${DOC_FONT}` : undefined;
  return (
    <div className={`item item-${item.type} sign-mark`} style={style}>
      {item.type === 'text' &&
        (item.spans?.length ? (
          <div className="item-text" style={{ font, position: 'relative', width: frame.w * zoom, height: frame.h * zoom }}>
            {item.spans.map((s, i) => {
              const size = s.fontSize ?? item.fontSize;
              return (
                <span key={i} style={{ position: 'absolute', left: s.dx * zoom, top: (item.fontSize - size) * baselineRatio() * zoom, fontSize: size * zoom }}>
                  {s.text}
                </span>
              );
            })}
          </div>
        ) : (
          <div className="item-text" style={{ font }}>
            {item.text}
          </div>
        ))}
      <ItemFace item={item} frame={frame} />
    </div>
  );
}

/** The rendered page: drawn when it comes near the screen, freed when it is far away. */
function Sheet({ proxy, page, zoom }: { proxy: PDFDocumentProxy; page: PageInfo; zoom: number }) {
  const sheet = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(page.index < 2);
  const [far, setFar] = useState(false);

  useEffect(() => {
    const el = sheet.current!.parentElement!;
    const root = el.closest<HTMLElement>('.pages');
    const render = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { root, rootMargin: '100% 0px' });
    const keep = new IntersectionObserver(([e]) => setFar(!e.isIntersecting), { root, rootMargin: '200% 0px' });
    render.observe(el);
    keep.observe(el);
    return () => {
      render.disconnect();
      keep.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!far || !sheet.current) return;
    for (const c of sheet.current.querySelectorAll('canvas')) c.width = c.height = 0;
    sheet.current.replaceChildren();
  }, [far]);

  useEffect(() => {
    if (!near) return;
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<unknown> } | null = null;
    const timer = setTimeout(async () => {
      const p = await proxy.getPage(page.index + 1);
      if (cancelled) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 3);
      const viewport = p.getViewport({ scale: Math.min(zoom * ratio, Math.sqrt(MAX_PIXELS / (page.width * page.height))) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      task = p.render({ canvas, viewport });
      try {
        await task.promise;
        if (cancelled || !sheet.current) return;
        for (const c of sheet.current.querySelectorAll('canvas')) c.width = c.height = 0;
        sheet.current.replaceChildren(canvas);
      } catch {
        // Cancelled by a zoom change.
      }
    }, 60);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      task?.cancel();
    };
  }, [near, zoom, proxy, page]);

  return <div ref={sheet} className="page-sheet" />;
}

function Center({ children }: { children: ReactNode }) {
  return (
    <div className="sign-center">
      <div className="home-theme">
        <ThemeToggle />
      </div>
      <div className="sign-card glass">{children}</div>
    </div>
  );
}

export function SignApp() {
  const [attempt, setAttempt] = useState(0);
  const [doc, setDoc] = useState<Ready | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [values, setValues] = useState<Record<string, Entry>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [signer, setSigner] = useState('');
  const [inks, setInks] = useState<{ signature: SavedInk | null; initials: SavedInk | null; inkColor?: InkId }>({ signature: null, initials: null });
  const [dialog, setDialog] = useState<{ role: Role; blank: string } | null>(null);
  const [pulse, setPulse] = useState<string | null>(null);
  const [phase, setPhase] = useState<'fill' | 'confirm' | 'sending' | 'done'>('fill');
  const [sendError, setSendError] = useState<string | null>(null);
  const [nameMissing, setNameMissing] = useState(false);
  const [fit, setFit] = useState(1);
  const scroller = useRef<HTMLDivElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  /** The last sealed submission: a retry sends the same bytes, so a submit whose answer was lost is recognised. */
  const sealed = useRef<{ text: string; bytes: Uint8Array } | null>(null);

  // Open the link.
  useEffect(() => {
    const link = parseLink(location.hash);
    if (!link) {
      setFailure({ title: 'Link incomplete', text: 'Part of the link is missing. Open the whole link the sender gave you.' });
      return;
    }
    let cancelled = false;
    let proxy: PDFDocumentProxy | null = null;
    setFailure(null);
    (async () => {
      try {
        // The PDF engine loads beside the download; it is shared with the app, so it is a chunk of its own.
        const [opened, { openPdf }] = await Promise.all([openLink(defaultApi(), link.id, link.key), import('../pdf/pdfjs')]);
        const pdf = await openPdf(opened.pdf);
        proxy = pdf.proxy;
        if (cancelled) return;
        const blanks = (Array.isArray(opened.meta.blanks) ? opened.meta.blanks : []).filter((b) => b && b.page >= 0 && b.page < pdf.pages.length && b.field);
        setDoc({ ...opened, ...link, proxy: pdf.proxy, pages: pdf.pages, blanks });
      } catch (error) {
        if (!cancelled) setFailure(failureOf(error));
      }
    })();
    return () => {
      cancelled = true;
      void proxy?.loadingTask.destroy();
    };
  }, [attempt]);

  // Fit the widest page to the room beside the panel.
  const widest = useMemo(() => (doc ? Math.max(...doc.pages.map((p) => p.width)) : 612), [doc]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => {
      const style = getComputedStyle(el);
      const room = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      setFit(Math.min(1.25, Math.max(0.3, room / widest)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [widest, doc, phase]);

  const filled = Object.keys(values).length;
  useEffect(() => {
    if (!filled || phase === 'done') return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [filled, phase]);

  const color = inks.inkColor === 'blue' ? ('blue' as const) : undefined;
  const set = useCallback((id: string, entry: Entry | null) => {
    setPhase((p) => (p === 'confirm' ? 'fill' : p));
    setSendError(null);
    setValues((cur) => {
      const next = { ...cur };
      if (entry) next[id] = entry;
      else delete next[id];
      return next;
    });
  }, []);

  const placeInk = useCallback((b: SendBlank, role: Role, ink: SavedInk) => set(b.id, { blank: b.id, type: 'image', role, png: ink.src, aspect: ink.aspect, at: Date.now() }), [set]);

  const fill = (b: SendBlank) => {
    setPulse(null);
    if (isCheck(b)) {
      if (values[b.id]) return set(b.id, null);
      // Boxes sharing one form field name answer one question (Yes or No): ticking one clears the others.
      for (const o of doc?.blanks ?? []) if (b.widget && o.id !== b.id && o.widget === b.widget && values[o.id]) set(o.id, null);
      return set(b.id, { blank: b.id, type: 'check', ...(color && { color }) });
    }
    if (isInk(b)) {
      const ink = inks[b.kind];
      if (ink && !values[b.id]) return placeInk(b, b.kind, ink);
      return setDialog({ role: b.kind, blank: b.id });
    }
    setEditing(b.id);
  };

  const commit = (b: SendBlank, text: string) => {
    setEditing(null);
    const clean = text.replace(/\s+/g, ' ').trim().slice(0, LIMITS.text);
    set(b.id, clean ? { blank: b.id, type: 'text', text: clean, ...(color && { color }) } : null);
  };

  const preview = useMemo(() => {
    if (!doc) return [];
    return applyEntries({ items: [], formValues: {} }, doc.blanks, Object.values(values), { preview: true }).content.items;
  }, [doc, values]);

  /** A box of a Yes/No pair counts as answered once either box is ticked. */
  const answered = (b: SendBlank) => !!values[b.id] || (!!b.widget && isCheck(b) && !!doc?.blanks.some((o) => o.widget === b.widget && values[o.id]));
  const left = doc ? doc.blanks.filter((b) => !answered(b)) : [];
  /** Signatures and initials must be filled before submitting: the link takes one submission. */
  const unsigned = left.filter(isInk);

  const show = (target: SendBlank) => {
    setPulse(target.id);
    const el = scroller.current!;
    const page = el.querySelector<HTMLElement>(`[data-page="${target.page}"]`);
    if (page) el.scrollTo({ top: page.offsetTop + target.rect.y * fit - el.clientHeight / 3, behavior: 'smooth' });
  };

  const next = () => {
    if (!doc || !left.length) return;
    const at = left.findIndex((b) => b.id === pulse);
    show(left[(at + 1) % left.length]);
  };

  const submit = async () => {
    if (!doc) return;
    if (unsigned.length) {
      setSendError(`${unsigned.length} left to sign.`);
      return show(unsigned[0]);
    }
    if (!signer.trim()) {
      setNameMissing(true);
      nameInput.current?.focus();
      return;
    }
    if (left.length && phase !== 'confirm') return setPhase('confirm');
    setPhase('sending');
    setSendError(null);
    try {
      const name = signer.trim().slice(0, LIMITS.signer);
      const entries = Object.values(values);
      const text = JSON.stringify([name, entries]);
      if (sealed.current?.text !== text) sealed.current = { text, bytes: await sealEntries(doc.id, doc.key, { v: 1, signer: name, submittedAt: Date.now(), entries }) };
      await submitEntries(defaultApi(), doc.id, sealed.current.bytes);
      setPhase('done');
    } catch (error) {
      setPhase('fill');
      if (error instanceof SignApiError && error.status === 404) setFailure(failureOf(error));
      else if (error instanceof SignApiError && (error.status === 409 || error.status === 410)) setFailure(failureOf(new SignApiError(410, error.status === 409 ? 'signed' : error.code)));
      else if (error instanceof SignApiError && error.status === 0) setSendError('Not sent. Check the connection and try again.');
      else if (error instanceof SignApiError && error.status === 413) setSendError('Too large to send. Sign with a simpler signature.');
      else setSendError(error instanceof Error && !(error instanceof SignApiError) ? error.message : 'Not sent. Try again.');
    }
  };

  const download = async () => {
    if (!doc) return;
    const { exportPdf } = await import('../engine/exportPdf');
    const bytes = await exportPdf({
      bytes: doc.pdf,
      pages: doc.pages,
      items: preview,
      formValues: {},
      baselineRatio: baselineRatio(),
      rasterizeText: (item) => rasterizeText(item.text, item.fontSize, item.color),
      lineHeight: DOC_LINE_HEIGHT,
    });
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = signedName(doc.meta.name.toLowerCase().endsWith('.pdf') ? doc.meta.name : `${doc.meta.name}.pdf`);
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };

  // The signature dialog reads the pen colour and saved ink through the editor's context; here that is this visit's memory.
  const dialogCtx = useMemo(() => {
    const saved: Saved = { profile: { ...EMPTY_PROFILE, fullName: signer }, signature: inks.signature, initials: inks.initials, inkColor: inks.inkColor };
    const state = { present: { items: [], formValues: {} }, selectedId: null, editingId: null, tool: null, past: [], future: [] } as unknown as EditorState;
    return { saved, state, dispatch: () => undefined, updateSaved: (patch: Partial<Saved>) => setInks((cur) => ({ ...cur, ...patch })) } as unknown as WorkspaceContext;
  }, [signer, inks]);

  if (failure)
    return (
      <Center>
        <JarvisMark size={56} />
        <h1>{failure.title}</h1>
        <p>{failure.text}</p>
        {failure.retry && (
          <button className="button button-ink" onClick={() => setAttempt((n) => n + 1)}>
            Retry
          </button>
        )}
      </Center>
    );

  if (!doc)
    return (
      <Center>
        <JarvisMark size={56} />
        <p className="sign-loading">Opening…</p>
      </Center>
    );

  const from = [doc.meta.sender?.name, doc.meta.sender?.company].filter((s) => typeof s === 'string' && s.trim()).join(' · ');

  if (phase === 'done')
    return (
      <Center>
        <JarvisMark size={56} />
        <h1>Sent</h1>
        <p>{doc.meta.sender?.name?.trim() ? `${doc.meta.sender.name.trim()} has your entries.` : 'The sender has your entries.'}</p>
        <button className="button button-ink" onClick={download}>
          <Icon name="download" size={18} />
          Download copy
        </button>
      </Center>
    );

  const zoom = fit;
  const byPage = (i: number) => doc.blanks.filter((b) => b.page === i);
  /** Invisible margins that bring small blanks up to a fingertip, never past half the gap to the next one. */
  const pads = TOUCH ? doc.pages.map((p) => hitPads(byPage(p.index).map((b) => ({ x: b.rect.x * zoom, y: b.rect.y * zoom, w: b.rect.w * zoom, h: b.rect.h * zoom })), 36)) : null;

  return (
    <div className="sign">
      <div ref={scroller} className="pages sign-pages">
        {doc.pages.map((p) => (
          <div key={p.index} className="page" data-page={p.index} style={{ width: p.width * zoom, height: p.height * zoom }}>
            <Sheet proxy={doc.proxy} page={p} zoom={zoom} />
            {preview
              .filter((it) => it.page === p.index)
              .map((it, i) => (
                <Mark key={`${it.fieldId}-${i}`} item={it} zoom={zoom} />
              ))}
            {byPage(p.index).map((b, i) => {
              const style = { left: b.rect.x * zoom, top: b.rect.y * zoom, width: b.rect.w * zoom, height: b.rect.h * zoom };
              const pad = pads?.[p.index][i];
              const value = values[b.id];
              if (editing === b.id)
                return (
                  <input
                    key={b.id}
                    className="sign-input"
                    style={{ ...style, minWidth: 120, fontSize: Math.max(TOUCH ? 16 : 12, Math.min(b.field.fontSize, b.rect.h * 1.1) * zoom) }}
                    autoFocus
                    enterKeyHint="done"
                    aria-label={blankLabel(b)}
                    // A PDF form field keeps only as many characters as it takes; a comb field drops separators first.
                    maxLength={b.widget && b.maxLength && !b.comb ? Math.min(b.maxLength, LIMITS.text) : LIMITS.text}
                    defaultValue={value?.type === 'text' ? value.text : valueFor(b.kind, { ...EMPTY_PROFILE, fullName: signer }, new Date())}
                    onFocus={(e) => e.currentTarget.select()}
                    onBlur={(e) => commit(b, e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur();
                      if (e.key === 'Escape') setEditing(null);
                    }}
                  />
                );
              return (
                <button
                  key={b.id}
                  className={`slot sign-slot${isCheck(b) ? ' slot-check' : ''}${value ? ' is-filled' : ''}${pulse === b.id ? ' is-pulsing' : ''}`}
                  style={{
                    ...style,
                    fontSize: Math.min(11, Math.max(8, b.rect.h * zoom * 0.6)),
                    ...(pad && { '--hit-t': `${pad.t}px`, '--hit-r': `${pad.r}px`, '--hit-b': `${pad.b}px`, '--hit-l': `${pad.l}px` }),
                  }}
                  title={blankLabel(b)}
                  aria-label={`${blankLabel(b)}${value ? ', filled' : ''}`}
                  onClick={() => fill(b)}
                >
                  {!isCheck(b) && !value && <span>{blankLabel(b)}</span>}
                  {value && isInk(b) && (
                    <span
                      className="sign-clear"
                      role="button"
                      aria-label="Clear"
                      onClick={(e) => {
                        e.stopPropagation();
                        set(b.id, null);
                      }}
                    >
                      <Icon name="close" size={12} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </div>

      <aside className="sign-panel glass">
        <div className="sign-head">
          <JarvisMark size={30} />
          <div className="sign-file">
            <strong title={doc.meta.name}>{title(doc.meta.name)}</strong>
            {from && <span>From {from}</span>}
          </div>
          <ThemeToggle />
        </div>
        <div className="sign-progress">
          <span>
            {doc.blanks.length === 0 ? 'Nothing to fill' : left.length ? `${left.length} of ${doc.blanks.length} left` : 'All filled'}
          </span>
          <button className="button button-quiet button-small" disabled={!left.length} onClick={next}>
            Next
          </button>
        </div>
        <label className={`sign-name${nameMissing && !signer.trim() ? ' is-missing' : ''}`}>
          <span>Your name</span>
          <input
            ref={nameInput}
            className="input"
            value={signer}
            autoComplete="name"
            maxLength={LIMITS.signer}
            placeholder="Full name"
            onChange={(e) => setSigner(e.target.value)}
          />
        </label>
        {phase === 'confirm' && (
          <p className="sign-warn" role="status">
            {left.length} {left.length === 1 ? 'blank' : 'blanks'} empty. Submit anyway?
          </p>
        )}
        {sendError && (
          <p className="dialog-error" role="alert">
            {sendError}
          </p>
        )}
        <button className="button button-reactor button-wide" disabled={!filled || phase === 'sending'} onClick={submit}>
          {phase === 'sending' ? 'Sending…' : phase === 'confirm' ? 'Submit anyway' : 'Submit'}
        </button>
        <span className="sign-expiry">Expires {new Date(doc.expires).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
      </aside>

      {dialog && (
        <Ctx.Provider value={dialogCtx}>
          <SignatureDialog
            role={dialog.role}
            fullName={signer}
            onClose={() => setDialog(null)}
            onSave={async (ink) => {
              const { role, blank } = dialog;
              setDialog(null);
              const small = await shrink(ink, INK_SIDE[role]).catch(() => ink);
              setInks((cur) => ({ ...cur, [role]: small }));
              const b = doc.blanks.find((x) => x.id === blank);
              if (b) placeInk(b, role, small);
            }}
          />
        </Ctx.Provider>
      )}
    </div>
  );
}
