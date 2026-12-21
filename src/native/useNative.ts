/**
 * The two hooks that connect App and Workspace to the native app (see bridge.ts).
 * Each registers the actions its component owns and posts the state the native
 * controls draw from. Both do nothing in a normal browser.
 */
import { useEffect, useMemo, type Dispatch, type SetStateAction } from 'react';
import { flushSync } from 'react-dom';
import { isOthersFor, ownerOf, planAutofill, planFormFill } from '../engine/autofill';
import { openBlanks } from '../engine/blanks';
import { EMPTY_PROFILE, type Profile } from '../engine/profile';
import type { ImageItem } from '../engine/types';
import type { Content, EditorAction, EditorState, Tool } from '../state/editor';
import { isSigned, listDocs, type SavedDocMeta } from '../state/library';
import { clearSaved, type Saved, type SavedInk } from '../state/storage';
import { setTheme } from '../state/theme';
import type { OpenDocument } from '../ui/context';
import { displayName, type FillAgainMode } from '../ui/Landing';
import { fetchBlob, isNative, nativeProgress, post, run, useNativeActions, useNativePost } from './bridge';
import { shortcutLists, templateActions } from './shortcuts';

const TOOLS: Tool[] = ['text', 'date', 'check', 'signature', 'initials', 'strike', 'highlight', 'whiteout', 'redact', 'pen'];

/** Highest profile edit number from the app that has been applied; echoed back so the app can ignore stale echoes while typing. */
let profileSeq = 0;

interface AppHooks {
  docs: SavedDocMeta[];
  /** The library has been read once; until then `docs` is empty because nothing is known yet. */
  loaded: boolean;
  saved: Saved;
  busy: boolean;
  /** Scanned pages being read while busy ("Reading scan… 2/3"), or null. */
  progress: string | null;
  error: string | null;
  open: boolean;
  /** A page dialog (Batch, Verify a copy) is up over the library; the app uncovers the web view while it is. */
  modal: boolean;
  /** How many links sent for signature are listed; the app shows Sent when there are any. */
  sent: number;
  showSent: () => void;
  /** A protected PDF is waiting for its password (the app asks natively; the web prompt is hidden under native screens). */
  ask: { name: string; retry: boolean } | null;
  /** The typed password, or null to cancel the open. */
  answer: (password: string | null) => void;
  openFile: (file: File) => Promise<void>;
  openSaved: (id: string) => Promise<void>;
  output: (id: string, mode: 'download' | 'print') => Promise<void>;
  fillAgain: (id: string, mode: FillAgainMode) => Promise<void>;
  remove: (id: string) => Promise<void>;
  updateSaved: (patch: Partial<Saved>) => void;
  /** Opens Batch for a saved document with the CSV already read. */
  batch: (id: string, csv: File) => void;
  verify: (file: File) => Promise<void>;
}

export function useNativeApp(p: AppHooks): void {
  const { fillTemplate } = templateActions({
    list: listDocs,
    close: () => run('back'),
    fillAgain: (id, mode) => p.fillAgain(id, mode),
    missing: () => post('toast', { text: 'Template not found.' }),
  });
  useNativeActions({
    openPdf: async (name, token) => {
      let bytes: Uint8Array;
      try {
        bytes = await fetchBlob(token);
      } catch {
        post('toast', { text: 'Open failed.' });
        return;
      }
      await run('back');
      await p.openFile(new File([bytes as BlobPart], name, { type: 'application/pdf' }));
    },
    openSaved: async (id) => {
      await run('back');
      await p.openSaved(id);
    },
    deleteDoc: (id) => p.remove(id),
    shareDoc: (id) => p.output(id, 'download'),
    printDoc: (id) => p.output(id, 'print'),
    fillTemplate,
    openBatch: async (id, name, token) => {
      const bytes = await fetchBlob(token).catch(() => null);
      if (!bytes) return post('toast', { text: 'Open failed.' });
      p.batch(id, new File([bytes as BlobPart], name || 'rows.csv', { type: 'text/csv' }));
    },
    showSent: () => p.showSent(),
    verifyFile: async (name, token) => {
      const bytes = await fetchBlob(token).catch(() => null);
      if (!bytes) return post('toast', { text: 'Open failed.' });
      await p.verify(new File([bytes as BlobPart], name || 'copy.pdf', { type: 'application/pdf' }));
    },
    setProfile: (json, seq) => {
      profileSeq = Math.max(profileSeq, Number(seq) || 0);
      // Details this build of the app does not list are kept (patchActive merges): it sends only the ones it knows.
      p.updateSaved({ profile: JSON.parse(json) as Profile });
    },
    setInk: (role, json) => {
      if (role !== 'signature' && role !== 'initials') return;
      // Commit now: native often calls autofill or tool right after, and those must see the new ink.
      flushSync(() => p.updateSaved({ [role]: json ? (JSON.parse(json) as SavedInk) : null }));
    },
    clearDetails: () => {
      clearSaved();
      p.updateSaved({ profile: EMPTY_PROFILE, signature: null, initials: null, answers: undefined });
    },
    setTheme: (theme) => setTheme(theme === 'light' ? 'light' : 'dark'),
    password: (value) => p.answer(value ? value : null),
  });

  useNativePost('app', { open: p.open, modal: p.modal, sent: p.sent, busy: p.busy, error: p.error, ask: p.ask });
  useEffect(() => {
    if (isNative()) nativeProgress(p.progress);
  }, [p.progress]);
  useNativePost('library', { docs: p.docs.map(librarySummary) });
  // Lists for Siri and Shortcuts, only once the library has been read: an empty list before then would wipe the app's copy.
  const shortcuts = JSON.stringify(shortcutLists(p.docs));
  useEffect(() => {
    if (p.loaded && isNative()) post('shortcuts', JSON.parse(shortcuts) as object);
  }, [p.loaded, shortcuts]);
  const saved = JSON.stringify(p.saved);
  useEffect(() => {
    if (isNative()) post('saved', { ...(JSON.parse(saved) as object), seq: profileSeq });
  }, [saved]);
  useEffect(() => {
    if (isNative()) post('ready');
  }, []);
}

/**
 * A document as the app's library card shows it (DocSummary in native/SuitUp/Canvas/BridgeTypes.swift): signed only
 * when a signature is placed and none of the person's blanks is left, and how many are left when counted.
 */
export function librarySummary(d: SavedDocMeta) {
  return {
    id: d.id,
    name: d.name,
    title: displayName(d.name),
    pages: d.pages,
    updatedAt: d.updatedAt,
    filled: d.filled,
    signed: isSigned(d),
    left: d.left ?? null,
    thumb: d.thumb ?? null,
  };
}

interface WorkspaceHooks {
  doc: OpenDocument;
  state: EditorState;
  dispatch: Dispatch<EditorAction>;
  saved: Saved;
  toast: string | null;
  saving: boolean;
  /** Auto-fill; `ink` places only the person's signatures, initials and the dates on their lines. */
  autofill: (only?: 'ink') => void;
  output: (mode: 'download' | 'print') => Promise<void>;
  close: () => Promise<void>;
  next: () => void;
  setFactor: Dispatch<SetStateAction<number>>;
  requestInk: (role: ImageItem['role'], then?: (ink: SavedInk) => void) => void;
  /** Page-aware undo and redo (src/ui/usePages.ts): crossing a page edit reopens the file it belongs to. */
  undo: () => void;
  redo: () => void;
  /** A page edit or an undo across one is in progress. */
  pageBusy: boolean;
  /** Step by step is up: the app puts its own bars away so the guide's sheet has the screen. */
  guide: boolean;
}

export function useNativeWorkspace(p: WorkspaceHooks): void {
  useNativeActions({
    back: () => p.close(),
    autofill: () => p.autofill(),
    sign: () => p.autofill('ink'),
    tool: (name) => {
      const tool = TOOLS.find((t) => t === name) ?? null;
      if ((tool === 'signature' || tool === 'initials') && !p.saved[tool]) {
        p.requestInk(tool, () => p.dispatch({ type: 'tool', tool }));
        return;
      }
      p.dispatch({ type: 'tool', tool });
    },
    exportPdf: () => p.output('download'),
    print: () => p.output('print'),
    // The Mac's Edit › Undo (⌘Z) lands here whenever the web view has focus. While a box on the page takes typing,
    // undo the typing there, as a browser does, rather than step the document back behind it.
    undo: () => (typingIn(document.activeElement) ? void document.execCommand('undo') : p.undo()),
    redo: () => (typingIn(document.activeElement) ? void document.execCommand('redo') : p.redo()),
    next: () => p.next(),
    zoom: (step) => p.setFactor((f) => (step === 'in' ? Math.min(3, f + 0.25) : step === 'out' ? Math.max(0.5, f - 0.25) : 1)),
  });

  const { doc, state, saved } = p;
  const mine = doc.fields.filter((f) => f.kind !== 'check' && ownerOf(f, doc.blocks, saved.profile) !== 'other');
  // Only the app shows it; a browser does not measure every answer on every keystroke for nothing.
  const ready = useMemo(() => (isNative() ? readyCount(doc, state.present, saved) : 0), [doc, state.present, saved]);
  // Auto-fill stops to ask for a signature first; the app draws its own pad when this is true.
  const needsSignature =
    !saved.signature && doc.fields.some((f) => f.kind === 'signature' && f.confidence === 'auto' && ownerOf(f, doc.blocks, saved.profile) === 'me');
  const open = openBlanks({ fields: doc.fields, items: state.present.items, skipped: state.present.skipped, isOthers: isOthersFor(doc.blocks, saved.profile) });
  const inked = new Set(doc.fields.filter((f) => f.kind === 'signature' || f.kind === 'initials').map((f) => f.id));
  useNativePost('doc', {
    doc: {
      id: doc.id,
      title: displayName(doc.name),
      left: open.length,
      // Of those, signatures and initials: the app's main button signs once only these are left.
      unsigned: open.filter((b) => inked.has(b.id)).length,
      total: mine.length,
      ready,
      needsSignature,
      canUndo: state.past.length > 0 && !p.pageBusy,
      canRedo: state.future.length > 0 && !p.pageBusy,
      tool: state.tool,
      saving: p.saving,
      sealed: doc.sealed,
      guide: p.guide,
    },
  });
  useEffect(() => () => post('doc', { doc: null }), []);

  useEffect(() => {
    if (!p.toast || !isNative()) return;
    post('toast', { text: p.toast });
    if (/^(?:Filled|Signed) /.test(p.toast)) post('haptic', { style: 'success' });
  }, [p.toast]);
}

/** Input types that take typed text. Checkboxes, radios and buttons do not: undo for those is the document's. */
const TEXT_INPUTS = new Set(['text', 'search', 'email', 'tel', 'url', 'password', 'number', '']);

/** The element takes typed text: a text box on the page, a form field, a dialog's input. */
export function typingIn(el: Element | null): boolean {
  if (!el) return false;
  if ((el as HTMLElement).isContentEditable || el.tagName === 'TEXTAREA') return true;
  return el.tagName === 'INPUT' && TEXT_INPUTS.has(((el as HTMLInputElement).type ?? '').toLowerCase());
}

/** How many blanks Auto-fill would fill right now. Mirrors the filters in Workspace's autofill. */
export function readyCount(doc: OpenDocument, present: Content, saved: Saved): number {
  const today = new Date();
  const plan = planAutofill({
    fields: doc.fields,
    blocks: doc.blocks,
    profile: saved.profile,
    today,
    filled: new Set(present.items.flatMap((it) => (it.fieldId ? [it.fieldId] : []))),
    hasSignature: !!saved.signature,
    hasInitials: !!saved.initials,
    answers: saved.answers,
  });
  // An answer too long for its blank is written too, flagged (src/ui/fit.ts), so every planned blank counts.
  return plan.length + Object.keys(planFormFill(doc.widgets, present.formValues, saved.profile, today)).length;
}
