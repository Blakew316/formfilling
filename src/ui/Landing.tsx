/**
 * Start screen: one centred composition, the reactor mark lit on the page, the wordmark
 * and Open PDF, with saved documents below (a preview gallery on wide screens, a list on phones).
 * Dropping a PDF anywhere on the page also opens it.
 *
 * The gallery can be filtered (signed / not signed), sorted (recent / name) and searched; each
 * document's More menu fills it again or renames it. The row under the gallery backs up and
 * restores the whole library and shows how much this browser holds. Verify a copy checks a signed
 * PDF against its signing record and this library.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { formatBytes } from '../state/backup';
import { isSigned, storageUsed, type SavedDocMeta } from '../state/library';
import { JarvisCore } from './Jarvis';
import { Icon } from './Icons';
import { RecordToggle } from './RecordToggle';
import { ThemeToggle } from './ThemeToggle';
import { TileMenu } from './TileMenu';

export type FillAgainMode = 'blank' | 'mine';

interface Props {
  busy: boolean;
  /** Replaces "Opening…" while scanned pages are read. */
  progress?: string | null;
  error: string | null;
  /** Result of the last restore or similar, shown under Open PDF. */
  notice?: string | null;
  docs: SavedDocMeta[];
  onFile: (file: File) => void;
  onOpen: (id: string) => void;
  onDownload: (id: string) => void;
  onPrint: (id: string) => void;
  onDelete: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onFillAgain: (id: string, mode: FillAgainMode) => void;
  /** Batch from a CSV: with a document's id when picked from its menu, the template list otherwise. */
  onBatch?: (id?: string) => void;
  onBackup: () => void;
  onRestore: (file: File) => void;
  /** Checks a PDF against its signing record. */
  onVerify: (file: File) => void;
  /** Links sent for signature (src/sign/SentList.tsx), shown above the documents. */
  sent?: ReactNode;
}

type Sort = 'recent' | 'name';
type Filter = 'all' | 'signed' | 'unsigned';
const GALLERY_KEY = 'suitup.gallery';

/** Sort and filter are remembered per browser; a convenience, so any storage problem just means defaults. */
function loadGallery(): { sort: Sort; filter: Filter } {
  try {
    const raw = JSON.parse(localStorage.getItem(GALLERY_KEY) ?? '{}') as { sort?: string; filter?: string };
    return {
      sort: raw.sort === 'name' ? 'name' : 'recent',
      filter: raw.filter === 'signed' || raw.filter === 'unsigned' ? raw.filter : 'all',
    };
  } catch {
    return { sort: 'recent', filter: 'all' };
  }
}

function storeGallery(v: { sort: Sort; filter: Filter }): void {
  try {
    localStorage.setItem(GALLERY_KEY, JSON.stringify(v));
  } catch {
    // Not remembered; the choice still holds for this visit.
  }
}

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'signed', label: 'Signed' },
  { id: 'unsigned', label: 'Not signed' },
];

/** The name typed in the rename box, kept as a .pdf file name when the original was one. */
function renamed(original: string, typed: string): string | null {
  const name = typed.trim().replace(/\s+/g, ' ');
  if (!name) return null;
  return /\.pdf$/i.test(original) && !/\.pdf$/i.test(name) ? `${name}.pdf` : name;
}

function edited(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return `Edited ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  return `Edited ${d.toLocaleDateString([], { month: 'short', day: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })}`;
}

/** True on phone-width screens, where the hero mark is drawn smaller. */
function useNarrow(): boolean {
  const query = '(max-width: 900px)';
  const [narrow, setNarrow] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query);
    const on = () => setNarrow(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return narrow;
}

/** Readable title from a file name: no extension, separators as spaces. The file itself keeps its name. */
export function displayName(file: string): string {
  return file.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').replace(/(?<=\S)-(?=\d{4}\b)/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

/** A finger held on a library tile this long (ms) shows its whole name instead of opening it. */
const HOLD_MS = 450;

/** Two-digit instrument readout. */
const pad = (n: number) => String(n).padStart(2, '0');

/**
 * What a tile says: the blanks still empty while there are any, then Signed only when a signature is placed or the
 * PDF arrived signed. A document the editor has not counted yet (saved before counts were kept) says what it did before.
 */
export function tileStatus(d: Pick<SavedDocMeta, 'filled' | 'signed' | 'left' | 'sealed'>): { kind: 'signed' | 'filled' | 'new'; label: string } {
  if (d.left) return { kind: d.filled ? 'filled' : 'new', label: `${d.left} left` };
  if (d.signed || d.sealed) return { kind: 'signed', label: 'Signed' };
  if (!d.filled) return { kind: 'new', label: 'Not started' };
  return { kind: 'filled', label: d.left === 0 ? 'Filled' : 'In progress' };
}

export function Landing({ busy, progress, error, notice, docs, onFile, onOpen, onDownload, onPrint, onDelete, onRename, onFillAgain, onBatch, onBackup, onRestore, onVerify, sent }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const restoreInput = useRef<HTMLInputElement>(null);
  const verifyInput = useRef<HTMLInputElement>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [dragging, setDragging] = useState(false);
  const [gallery, setGallery] = useState(loadGallery);
  const [menu, setMenu] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; value: string; initial: string } | null>(null);
  const [usage, setUsage] = useState<number | null>(null);
  const [pending, setPending] = useState<'backup' | 'restore' | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  // A tile name is one line. A finger held on a tile shows the whole name there (a title tooltip needs a mouse), and
  // letting go then opens nothing; the next touch anywhere puts it back to one line.
  const [fullName, setFullName] = useState<string | null>(null);
  const hold = useRef<{ timer: number; shown: boolean } | null>(null);
  const endHold = () => hold.current && window.clearTimeout(hold.current.timer);
  const pressTile = (id: string, pointer: string) => {
    endHold();
    hold.current = null;
    if (pointer === 'mouse') return;
    const h = { shown: false, timer: window.setTimeout(() => ((h.shown = true), setFullName(id)), HOLD_MS) };
    hold.current = h;
  };
  useEffect(() => {
    if (!fullName) return;
    const hide = () => setFullName(null);
    document.addEventListener('pointerdown', hide);
    return () => document.removeEventListener('pointerdown', hide);
  }, [fullName]);

  const updateGallery = (patch: Partial<typeof gallery>) =>
    setGallery((g) => {
      const next = { ...g, ...patch };
      storeGallery(next);
      return next;
    });

  useEffect(() => {
    storageUsed().then(setUsage);
  }, [docs]);
  useEffect(() => {
    if (!busy) setPending(null);
  }, [busy]);

  useEffect(() => {
    let depth = 0;
    const enter = (e: DragEvent) => e.dataTransfer?.types.includes('Files') && (depth++, setDragging(true));
    const leave = () => --depth <= 0 && ((depth = 0), setDragging(false));
    const drop = () => ((depth = 0), setDragging(false));
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, []);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = docs.filter(
      (d) => (!q || d.name.toLowerCase().includes(q)) && (gallery.filter === 'all' || (gallery.filter === 'signed') === isSigned(d)),
    );
    if (gallery.sort === 'name') {
      const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
      return list.sort((a, b) => collator.compare(displayName(a.name), displayName(b.name)) || b.updatedAt - a.updatedAt);
    }
    return list.sort((a, b) => b.updatedAt - a.updatedAt);
  }, [docs, query, gallery]);

  const choose = () => input.current?.click();
  const signed = docs.filter(isSigned).length;
  const inProgress = docs.filter((d) => !isSigned(d) && d.filled).length;
  const compact = useNarrow();
  const counts: Record<Filter, number> = { all: docs.length, signed, unsigned: docs.length - signed };
  const menuDoc = menu && docs.find((d) => d.id === menu.id);
  const finishRename = () => {
    if (!renaming) return;
    const doc = docs.find((d) => d.id === renaming.id);
    const name = doc && renaming.value !== renaming.initial && renamed(doc.name, renaming.value);
    setRenaming(null);
    if (doc && name && name !== doc.name) onRename(doc.id, name);
  };

  return (
    <div className={`home${dragging ? ' is-dragging' : ''}${docs.length ? '' : ' is-empty'}`}>
      <div className="home-theme">
        <ThemeToggle />
      </div>

      <header className="hero">
        <h1 className="sr-only">Suit Up</h1>
        <div className="jv-stage">
          <JarvisCore size={compact ? 300 : 380} title="SUIT UP" />
        </div>
        <dl className="datastrip">
          <div>
            <dt>Documents</dt>
            <dd>{pad(docs.length)}</dd>
          </div>
          <div>
            <dt>Signed</dt>
            <dd>{pad(signed)}</dd>
          </div>
          <div>
            <dt>In progress</dt>
            <dd>{pad(inProgress)}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>{busy ? 'LOADING' : 'ONLINE'}</dd>
          </div>
        </dl>
        <p className="hero-line">Agreements, filled and signed.</p>
        <button className="button button-hud button-hero" disabled={busy} onClick={choose}>
          <Icon name="upload" size={20} />
          {busy && !pending ? progress || 'Opening…' : 'Open PDF'}
        </button>
        <div className="hero-links">
          {docs.length === 0 && (
            <button className="link hero-restore" disabled={busy} onClick={() => restoreInput.current?.click()}>
              {pending === 'restore' ? 'Restoring…' : 'Restore backup'}
            </button>
          )}
          <button className="link hero-restore" disabled={busy} title="Check a signed PDF against its signing record" onClick={() => verifyInput.current?.click()}>
            Verify a copy
          </button>
        </div>
        {error && (
          <p className="hero-error" role="alert">
            {error}
          </p>
        )}
        {notice && !error && (
          <p className="hero-note" role="status">
            {notice}
          </p>
        )}
        <input
          ref={restoreInput}
          type="file"
          accept=".zip,application/zip"
          hidden
          aria-label="Backup file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              setPending('restore');
              onRestore(file);
            }
            e.target.value = '';
          }}
        />
        <input
          ref={verifyInput}
          type="file"
          accept="application/pdf,.pdf"
          hidden
          aria-label="PDF to verify"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onVerify(file);
            e.target.value = '';
          }}
        />
        <input
          ref={input}
          type="file"
          accept="application/pdf,.pdf"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onFile(file);
            e.target.value = '';
          }}
        />
      </header>

      {sent}
      {docs.length > 0 && (
        <main className="shelf">
          <div className="shelf-head">
            <h2>Documents</h2>
            <span className="shelf-count">{docs.length}</span>
            {docs.length > 1 && (
              <div className="shelf-tools">
                <div className="chips" role="radiogroup" aria-label="Show">
                  {FILTERS.map((f) => (
                    <button
                      key={f.id}
                      role="radio"
                      aria-checked={gallery.filter === f.id}
                      className={`chip${gallery.filter === f.id ? ' is-on' : ''}`}
                      onClick={() => updateGallery({ filter: f.id })}
                    >
                      {f.label}
                      <span className="chip-count">{counts[f.id]}</span>
                    </button>
                  ))}
                </div>
                <label className="sort">
                  <span className="sr-only">Sort</span>
                  <select className="input" aria-label="Sort" value={gallery.sort} onChange={(e) => updateGallery({ sort: e.target.value as Sort })}>
                    <option value="recent">Recent</option>
                    <option value="name">Name</option>
                  </select>
                </label>
              </div>
            )}
            {docs.length > 4 && (
              <label className="search">
                <input type="search" placeholder="Search" aria-label="Search documents" value={query} onChange={(e) => setQuery(e.target.value)} />
              </label>
            )}
          </div>
          {shown.length === 0 && (
            <p className="shelf-none">
              {query.trim() ? `No documents match “${query}”.` : gallery.filter === 'signed' ? 'No signed documents.' : 'Every document is signed.'}
            </p>
          )}
          <ul className="grid">
            {shown.map((d) => {
              const status = tileStatus(d);
              return (
                <li key={d.id} className="tile">
                  <button
                    className="tile-open"
                    disabled={busy}
                    onPointerDown={(e) => pressTile(d.id, e.pointerType)}
                    onPointerUp={endHold}
                    onPointerCancel={endHold}
                    onContextMenu={(e) => hold.current?.shown && e.preventDefault()}
                    onClick={(e) => {
                      // A key press (detail 0) always opens; a finger lifted after the hold does not.
                      const held = e.detail > 0 && hold.current?.shown;
                      hold.current = null;
                      if (!held) onOpen(d.id);
                    }}
                    aria-label={`Open ${displayName(d.name)}`}
                  >
                    <span className="tile-sheet">{d.thumb ? <img src={d.thumb} alt="" /> : <span className="tile-blank" />}</span>
                    <span className="tile-body">
                      <strong title={d.name} className={fullName === d.id ? 'is-full' : undefined}>
                        {displayName(d.name)}
                      </strong>
                      <span className={`status status-${status.kind}`}>{status.label}</span>
                      <span className="tile-meta">
                        {d.locked && (
                          <span className="tile-lock" title="Password-protected">
                            <Icon name="lock" size={12} />
                            <span className="sr-only">Password-protected, </span>
                          </span>
                        )}
                        {edited(d.updatedAt)}, {d.pages} {d.pages === 1 ? 'page' : 'pages'}
                      </span>
                    </span>
                  </button>
                  {confirm === d.id ? (
                    <div className="tile-actions is-confirm">
                      <button className="button button-danger" onClick={() => (onDelete(d.id), setConfirm(null))}>
                        Delete
                      </button>
                      <button className="button button-quiet" onClick={() => setConfirm(null)}>
                        Keep
                      </button>
                    </div>
                  ) : renaming?.id === d.id ? (
                    <form
                      className="tile-actions is-rename"
                      onSubmit={(e) => {
                        e.preventDefault();
                        finishRename();
                      }}
                    >
                      <input
                        className="input"
                        aria-label="Document name"
                        autoFocus
                        value={renaming.value}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => setRenaming({ ...renaming, value: e.target.value })}
                        onKeyDown={(e) => e.key === 'Escape' && setRenaming(null)}
                        onBlur={finishRename}
                      />
                    </form>
                  ) : (
                    <div className="tile-actions">
                      <button className="icon-button" aria-label="Download" title="Download" disabled={busy} onClick={() => onDownload(d.id)}>
                        <Icon name="download" />
                      </button>
                      <button className="icon-button" aria-label="Print" title="Print" disabled={busy} onClick={() => onPrint(d.id)}>
                        <Icon name="print" />
                      </button>
                      <button
                        className={`icon-button${menu?.id === d.id ? ' is-on' : ''}`}
                        aria-label="More"
                        title="More"
                        aria-haspopup="menu"
                        aria-expanded={menu?.id === d.id}
                        disabled={busy}
                        onClick={(e) => {
                          const anchor = e.currentTarget;
                          setMenu((m) => (m?.id === d.id ? null : { id: d.id, anchor }));
                        }}
                      >
                        <Icon name="more" />
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <footer className="vault">
            <div className="vault-actions">
              <button
                className="button button-quiet button-small"
                disabled={busy}
                onClick={() => {
                  setPending('backup');
                  onBackup();
                }}
              >
                <Icon name="backup" size={16} />
                {pending === 'backup' ? 'Backing up…' : 'Back up'}
              </button>
              <button className="button button-quiet button-small" disabled={busy} onClick={() => restoreInput.current?.click()}>
                <Icon name="restore" size={16} />
                {pending === 'restore' ? 'Restoring…' : 'Restore'}
              </button>
              {onBatch && (
                <button className="button button-quiet button-small" disabled={busy} onClick={() => onBatch()}>
                  <Icon name="copy" size={16} />
                  Batch
                </button>
              )}
            </div>
            <RecordToggle />
            <span className="vault-usage" title="Saved documents stay in this browser. Back up to move them to another one.">
              {usage !== null ? `${formatBytes(usage)} in this browser` : 'Saved in this browser'}
            </span>
          </footer>
        </main>
      )}

      {menu && menuDoc && (
        <TileMenu
          anchor={menu.anchor}
          label={displayName(menuDoc.name)}
          onClose={closeMenu}
          sections={[
            {
              title: 'Fill again',
              entries: [
                { label: 'Blank', onSelect: () => onFillAgain(menuDoc.id, 'blank') },
                { label: 'Keep my details', onSelect: () => onFillAgain(menuDoc.id, 'mine') },
                ...(onBatch ? [{ label: 'From CSV', onSelect: () => onBatch(menuDoc.id) }] : []),
              ],
            },
            {
              entries: [
                { label: 'Rename', onSelect: () => setRenaming({ id: menuDoc.id, value: displayName(menuDoc.name), initial: displayName(menuDoc.name) }) },
                { label: 'Delete', danger: true, onSelect: () => setConfirm(menuDoc.id) },
              ],
            },
          ]}
        />
      )}

      <div className="drop-veil" aria-hidden="true">
        <span>Drop to open</span>
      </div>
    </div>
  );
}
