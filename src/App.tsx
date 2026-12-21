/**
 * Top of the app: saved signer profiles, the saved-documents list, and switching between
 * the start screen and the editor. Every opened PDF is stored (src/state/library.ts)
 * so it can be reopened, downloaded or printed later. Download and Print from the library
 * list blanks still empty first (as the editor does); Verify a copy checks a signed PDF.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isOthersFor } from './engine/autofill';
import { openBlanks, widgetCounts, type OpenBlank } from './engine/blanks';
import { detectFields } from './engine/detect';
import { withTurns } from './engine/pages';
import { sha256Hex } from './engine/hash';
import type { LibraryMatch, Verdict } from './engine/verify';
import { carryOver, copyName } from './engine/reuse';
import { buildBackup, backupFileName, parseBackup, planDocMerge, type DocKey } from './state/backup';
import type { Content } from './state/editor';
import { withPlaces } from './state/places';
import { relayout } from './ui/relayout';
import { allDocs, checkSeals, createDoc, deleteDoc, fingerprint, listDocs, loadDoc, needsSealCheck, renameDoc, requestPersistence, restoreDocs, setThumb, untouchedCopy, type SavedDoc, type SavedDocMeta } from './state/library';
import { forgetScan } from './state/scanCache';
import { activeEntry, activeSaved, addProfile, loadProfiles, mergeProfiles, patchActive, removeProfile, setActive, storeProfiles, type ProfileStore } from './state/profiles';
import type { Saved } from './state/storage';
import type { OpenDocument } from './ui/context';
import { Batch } from './ui/Batch';
import { Landing, type FillAgainMode } from './ui/Landing';
import { isNative, post } from './native/bridge';
import { useNativeApp } from './native/useNative';
import { useCloudSync } from './native/useSync';
import { loadIssued } from './state/issued';
import { BlankCheck } from './ui/BlankCheck';
import { longAnswers } from './ui/fit';
import { deliver, downloadBlob, type Delivery } from './ui/output';
import { PasswordDialog } from './ui/PasswordDialog';
import { ProfilesCtx, type ProfilesApi } from './ui/ProfileSwitch';
import type { OpenedPdf } from './pdf/pdfjs';
import { openDocument } from './ui/openDocument';
import { VerifyDialog } from './ui/VerifyDialog';
import { Workspace } from './ui/Workspace';
import { SentDialog } from './sign/SentDialog';
import { SentList } from './sign/SentList';
import { useSends } from './sign/useSends';

const MAX_BYTES = 80 * 1024 * 1024;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function App() {
  const [store, setStore] = useState<ProfileStore>(loadProfiles);
  /** `focus`: a blank to go to once open (picked in the check before a library download). */
  const [doc, setDoc] = useState<{ open: OpenDocument; content?: Content; focus?: string } | null>(null);
  const [docs, setDocs] = useState<SavedDocMeta[]>([]);
  /** The library has been read at least once. */
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Scanned pages being read while busy, e.g. "Reading scan… 2/3". */
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ name: string; retry: boolean; answer: (password: string | null) => void } | null>(null);
  /** Passwords typed this visit, by document id, so a protected file is asked for once. Never stored. */
  const passwords = useRef(new Map<string, string>());
  /** A library download or print waiting on the check for blanks still empty. */
  const [check, setCheck] = useState<{ id: string; mode: 'download' | 'print'; blanks: OpenBlank[]; long: OpenBlank[]; delivery: Delivery } | null>(null);
  const [verified, setVerified] = useState<{ file: string; verdict: Verdict; matches: LibraryMatch[] } | null>(null);

  const editing = useRef(false);
  editing.current = !!doc;
  const openNow = useRef<string | undefined>(undefined);
  openNow.current = doc?.open.id;
  /** Said briefly when the browser refused to store a profile, signature or ink change. */
  const [unsaved, setUnsaved] = useState<string | null>(null);
  useEffect(() => {
    if (!unsaved) return;
    const timer = setTimeout(() => setUnsaved(null), 6000);
    return () => clearTimeout(timer);
  }, [unsaved]);

  // Profiles: the editor sees the active one as `saved`; every change is written straight to storage.
  const storeRef = useRef(store);
  const changeStore = useCallback((change: (current: ProfileStore) => ProfileStore) => {
    const next = change(storeRef.current);
    storeRef.current = next;
    // Kept for this visit either way; said out loud when it will not be there after a reload.
    if (!storeProfiles(next)) {
      const text = 'Not saved: storage full';
      setUnsaved(text);
      // The editor passes its toasts to the native app itself.
      if (isNative() && !editing.current) post('toast', { text });
    }
    setStore(next);
  }, []);
  const saved = useMemo(() => activeSaved(store), [store]);
  const profilesApi = useMemo<ProfilesApi>(
    () => ({
      store,
      select: (id) => changeStore((s) => setActive(s, id)),
      add: () => changeStore((s) => addProfile(s)),
      remove: (id) => changeStore((s) => removeProfile(s, id)),
    }),
    [store, changeStore],
  );

  const refresh = useCallback(async () => {
    const list = await listDocs();
    setDocs(list);
    setLoaded(true);
    // Documents saved before seals were read from the file's signatures are checked once, so a PDF that arrived
    // signed says Signed and a blank IRS form (Adobe usage rights, no signature) does not.
    const unchecked = list.filter(needsSealCheck).map((d) => d.id);
    if (unchecked.length)
      void checkSeals(unchecked)
        .then((found) => setDocs((cur) => cur.map((x) => (x.id in found ? { ...x, ...found[x.id] } : x))))
        .catch(() => undefined);
    // Documents saved before previews existed get one in the background. Protected ones would need their password.
    const missing = list.filter((d) => !d.thumb && !d.locked);
    if (!missing.length) return;
    const { openPdf, renderThumb } = await import('./pdf/pdfjs');
    for (const d of missing) {
      try {
        const record = await loadDoc(d.id);
        if (!record) continue;
        const pdf = await openPdf(record.bytes);
        const thumb = await renderThumb(pdf.proxy, undefined, 1, pdf.pages[0]?.turn);
        pdf.proxy.loadingTask.destroy();
        await setThumb(d.id, thumb);
        setDocs((cur) => cur.map((x) => (x.id === d.id ? { ...x, thumb } : x)));
      } catch {
        // A document that cannot be previewed still opens; it just shows no picture.
      }
    }
  }, []);
  useEffect(() => {
    // Then, once per device, the places of the blanks saved documents name, before a detection change arrives.
    void refresh()
      .then(() => import('./ui/storePlaces'))
      .then(({ storePlaces }) => storePlaces(() => openNow.current))
      .catch(() => undefined);
  }, [refresh]);
  // Another tab saved, renamed or deleted a document (src/state/library.ts says which): list it afresh.
  // Changes made here arrive too and saves come in bursts, so a burst refreshes once, and not while a
  // document is open: the list is not on screen then, and closing lists it afresh anyway.
  useEffect(() => {
    if (typeof BroadcastChannel !== 'function') return;
    let channel: BroadcastChannel;
    try {
      channel = new BroadcastChannel('suitup-library');
    } catch {
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    channel.onmessage = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void (editing.current || refresh()), 300);
    };
    return () => {
      clearTimeout(timer);
      channel.close();
    };
  }, [refresh]);

  const updateSaved = useCallback((patch: Partial<Saved>) => changeStore((s) => patchActive(s, patch)), [changeStore]);

  /** Runs a step that needs the PDF engine, showing its error message on the start screen. A closed password prompt is not an error. */
  const guarded = useCallback(async (step: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await step();
    } catch (cause) {
      if ((cause as Error)?.name !== 'OpenCancelled') setError(cause instanceof Error ? cause.message : 'Something went wrong.');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }, []);

  /**
   * Opens PDF bytes, asking for the password when the file is protected (once per document per visit).
   * `fresh` marks a file just brought in: its scanned pages shown turned come back upright (`pdf.bytes`).
   */
  const open = useCallback(async (bytes: Uint8Array, name: string, id?: string, fresh = false) => {
    const { openPdf } = await import('./pdf/pdfjs');
    const pdf = await openPdf(bytes, {
      password: id ? passwords.current.get(id) : undefined,
      askPassword: (retry) => new Promise((answer) => setAsk({ name, retry, answer })),
      scan: { onProgress: (done, total) => setProgress(`Reading scan… ${Math.min(done + 1, total)}/${total}`), upright: fresh },
    });
    if (id && pdf.password) passwords.current.set(id, pdf.password);
    return pdf;
  }, []);

  const openBytes = useCallback(
    async (id: string, name: string, bytes: Uint8Array, content?: Content, opened?: OpenedPdf, focus?: string) => {
      // A new file arrives already parsed; a saved one is opened here, asking for its password if it has one.
      const doc = await openDocument(id, name, bytes, opened ?? (await open(bytes, name, id)));
      setDoc({ open: doc, content: content && relayout(content, doc.fields, doc.pages), focus });
    },
    [open],
  );

  const openFile = useCallback(
    (file: File) =>
      guarded(async () => {
        if (file.size > MAX_BYTES) throw new Error('File is over 80 MB.');
        const given = new Uint8Array(await file.arrayBuffer());
        const { renderThumb } = await import('./pdf/pdfjs');
        // Parsed once: the same result makes the preview, the saved entry and the editor.
        const pdf = await open(given, file.name, undefined, true);
        // Scanned pages shown sideways or upside down were turned upright in a rewritten file, kept instead.
        const bytes = pdf.bytes ?? given;
        try {
          // The same PDF opened again while its copy here is still untouched: that copy opens, not a second identical one.
          const twin = await untouchedCopy(bytes, pdf.pages.length);
          if (twin) {
            if (pdf.password) passwords.current.set(twin.id, pdf.password);
            await openBytes(twin.id, twin.name, twin.bytes, twin.content, pdf);
            return;
          }
          const thumb = await renderThumb(pdf.proxy, undefined, 1, pdf.pages[0]?.turn).catch(() => undefined);
          requestPersistence();
          const id = await createDoc(file.name, bytes, pdf.pages.length, thumb, { locked: !!pdf.password, sealed: pdf.hasDigitalSignature, fields: widgetCounts(pdf.widgets, {}) });
          if (pdf.password) passwords.current.set(id, pdf.password);
          await openBytes(id, file.name, bytes, undefined, pdf);
        } catch (cause) {
          pdf.proxy.loadingTask.destroy();
          throw cause;
        }
      }),
    [guarded, open, openBytes],
  );

  const openSaved = useCallback(
    (id: string, focus?: string) =>
      guarded(async () => {
        const record = await loadDoc(id);
        if (!record) throw new Error('That document is no longer saved.');
        await openBytes(id, record.name, record.bytes, record.content, undefined, focus);
      }),
    [guarded, openBytes],
  );

  const output = useCallback(
    (id: string, mode: 'download' | 'print') =>
      guarded(async () => {
        const record = await loadDoc(id);
        if (!record) throw new Error('That document is no longer saved.');
        const pdf = await open(record.bytes, record.name, id);
        pdf.proxy.loadingTask.destroy();
        const { fields, blocks } = detectFields(pdf.texts);
        const content = relayout(record.content, fields, pdf.pages);
        const delivery: Delivery = { id, bytes: record.bytes, pages: pdf.pages, content, name: record.name, sealed: pdf.hasDigitalSignature, password: pdf.password, widgets: pdf.widgets, fields };
        // The app's own library has no place for this sheet, so there the copy goes straight out.
        const blanks = isNative() ? [] : openBlanks({ fields, items: content.items, skipped: content.skipped, isOthers: isOthersFor(blocks, activeEntry(storeRef.current).profile) });
        const long = isNative() ? [] : longAnswers(fields, content.items, (page) => pdf.pages[page]?.width ?? Infinity);
        if (blanks.length || long.length) setCheck({ id, mode, blanks, long, delivery });
        else await deliver(mode, delivery);
      }),
    [guarded, open],
  );

  /** Checks a PDF against its signing record, then against this library's documents and the copies made here. */
  const verify = useCallback(
    (file: File) =>
      guarded(async () => {
        if (file.size > MAX_BYTES) throw new Error('File is over 80 MB.');
        const bytes = new Uint8Array(await file.arrayBuffer());
        const { verifyCopy, matchLibrary } = await import('./engine/verify');
        const verdict = await verifyCopy(bytes);
        const whole = verdict.status === 'none' ? verdict.sha : await sha256Hex(bytes);
        const known = verdict.status === 'unreadable' || verdict.status === 'locked' ? [] : matchLibrary(verdict, whole, await listDocs(), loadIssued());
        setVerified({ file: file.name, verdict, matches: known });
      }),
    [guarded],
  );

  /** A new library copy of a saved document, blank or keeping only the active profile's own details, opened for filling. */
  const fillAgain = useCallback(
    (id: string, mode: FillAgainMode) =>
      guarded(async () => {
        const record = await loadDoc(id);
        if (!record) throw new Error('That document is no longer saved.');
        let content: Content = { items: [], formValues: {} };
        const pdf = await open(record.bytes, record.name, id);
        pdf.proxy.loadingTask.destroy();
        if (mode === 'mine') {
          const { fields, blocks } = detectFields(pdf.texts);
          // Stored, and opened, with the places of the blanks it was carried onto (src/state/places.ts).
          content = withPlaces(carryOver(relayout(record.content, fields, pdf.pages), fields, blocks, pdf.widgets, activeEntry(storeRef.current).profile), fields);
        }
        // Kept on the pages as shown, so the copy reopens with its answers where they are now.
        content = withTurns(content, pdf.pages);
        const name = copyName(record.name, (await listDocs()).map((d) => d.name));
        const copy = await createDoc(name, record.bytes, record.pages, record.thumb, { locked: record.locked, content, sealed: pdf.hasDigitalSignature, fields: widgetCounts(pdf.widgets, content.formValues) });
        if (pdf.password) passwords.current.set(copy, pdf.password);
        await openBytes(copy, name, record.bytes, content);
      }),
    [guarded, open, openBytes],
  );

  /** Batch: open with a template's id (its More menu) or with none (the template list); null is closed. */
  const [batch, setBatch] = useState<{ templateId?: string; csv?: File } | null>(null);
  const openForBatch = useCallback((bytes: Uint8Array, name: string, id: string) => open(bytes, name, id).finally(() => setProgress(null)), [open]);
  const batchCreated = useCallback(
    (ids: string[], templateId: string) => {
      // Copies of a protected template open with the password already typed, as Fill again's copy does.
      const password = passwords.current.get(templateId);
      if (password !== undefined) for (const id of ids) passwords.current.set(id, password);
      refresh();
    },
    [refresh],
  );

  const rename = useCallback((id: string, name: string) => guarded(() => renameDoc(id, name).then(refresh)), [guarded, refresh]);
  const remove = useCallback(
    (id: string) => {
      passwords.current.delete(id);
      // What its scanned pages read as goes with it.
      return loadDoc(id)
        .then((record) => record && forgetScan(record.bytes))
        .catch(() => undefined)
        .then(() => deleteDoc(id))
        .then(refresh);
    },
    [refresh],
  );

  /** Saves the whole library (documents, fill-ins, profiles and signatures) as one .zip. */
  const backup = useCallback(
    () =>
      guarded(async () => {
        const all = await allDocs();
        downloadBlob(buildBackup(all, storeRef.current), backupFileName());
        const profiles = storeRef.current.profiles.length;
        setNotice(`Backed up ${plural(all.length, 'document')} and ${plural(profiles, 'profile')}.`);
      }),
    [guarded],
  );

  /** Merges a backup into this browser: nothing is added twice, and the most recently changed copy wins. */
  const restore = useCallback(
    (file: File) =>
      guarded(async () => {
        const parsed = await parseBackup(new Uint8Array(await file.arrayBuffer()));
        // One entry per id, newest first, in case the backup lists a document twice.
        const incoming = new Map<string, SavedDoc>();
        for (const d of [...parsed.docs].sort((a, b) => b.updatedAt - a.updatedAt)) if (!incoming.has(d.id)) incoming.set(d.id, d);
        const names = new Set([...incoming.values()].map((d) => d.name));
        const localKeys: DocKey[] = [];
        for (const d of await listDocs()) {
          const key: DocKey = { id: d.id, name: d.name, updatedAt: d.updatedAt };
          // Only a document with a matching name can be a twin, so only those are read and fingerprinted.
          if (names.has(d.name) && !incoming.has(d.id)) {
            const full = await loadDoc(d.id);
            if (full) {
              key.sha = d.sha ?? (await fingerprint(full.bytes));
              key.contentKey = JSON.stringify(full.content);
            }
          }
          localKeys.push(key);
        }
        const incomingKeys: DocKey[] = [];
        for (const d of incoming.values()) {
          d.sha ??= await fingerprint(d.bytes);
          incomingKeys.push({ id: d.id, name: d.name, updatedAt: d.updatedAt, sha: d.sha, contentKey: JSON.stringify(d.content) });
        }
        const plan = planDocMerge(localKeys, incomingKeys);
        const writes = [...incoming.values()].filter((d) => plan.get(d.id) === 'add' || plan.get(d.id) === 'replace');
        // A batch's documents keep sharing one stored PDF, as the backup holds it once.
        await restoreDocs(writes);
        const restored = writes.length;
        let profiles = 0;
        if (parsed.profiles) {
          const merged = mergeProfiles(storeRef.current, parsed.profiles);
          profiles = merged.added + merged.updated;
          if (profiles) changeStore(() => merged.store);
        }
        requestPersistence();
        await refresh();
        const here = incoming.size - restored;
        setNotice(
          restored || profiles
            ? `Restored ${plural(restored, 'document')} and ${plural(profiles, 'profile')}.${here ? ` ${here} already here.` : ''}`
            : 'Everything in this backup is already here.',
        );
      }),
    [guarded, refresh, changeStore],
  );

  useEffect(() => {
    const allow = (e: DragEvent) => e.dataTransfer?.types.includes('Files') && e.preventDefault();
    const drop = (e: DragEvent) => {
      const file = e.dataTransfer?.files[0];
      if (!file) return;
      e.preventDefault();
      openFile(file);
    };
    window.addEventListener('dragover', allow);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', allow);
      window.removeEventListener('drop', drop);
    };
  }, [openFile]);

  const close = useCallback(() => {
    doc?.open.proxy.loadingTask.destroy();
    setDoc(null);
    refresh();
  }, [doc, refresh]);

  // Links sent for signature: a signed one comes back as a new document (src/sign/useSends.ts).
  const sends = useSends({ refresh, active: !doc });
  const docIds = useMemo(() => new Set(docs.map((d) => d.id)), [docs]);
  /** Sent as a dialog: the native app's own library has no Sent list (src/sign/SentDialog.tsx). */
  const [sentOpen, setSentOpen] = useState(false);
  useNativeApp({
    docs,
    loaded,
    saved,
    busy,
    progress,
    error,
    open: !!doc,
    modal: !doc && (!!batch || !!verified || sentOpen),
    sent: sends.sends.length,
    showSent: () => setSentOpen(true),
    ask: ask && { name: ask.name, retry: ask.retry },
    answer: (password) => {
      ask?.answer(password);
      setAsk(null);
    },
    openFile,
    openSaved,
    output,
    fillAgain,
    remove,
    updateSaved,
    batch: (templateId, csv) => setBatch({ templateId, csv }),
    verify,
  });
  useCloudSync({ store, storeRef, changeStore, refresh, openId: doc?.open.id ?? null });

  const prompt = ask && (
    <PasswordDialog
      name={ask.name}
      retry={ask.retry}
      onSubmit={(password) => {
        setAsk(null);
        ask.answer(password);
      }}
      onCancel={() => {
        setAsk(null);
        ask.answer(null);
      }}
    />
  );

  if (doc)
    return (
      <ProfilesCtx.Provider value={profilesApi}>
        <Workspace
          key={doc.open.id}
          doc={doc.open}
          initial={doc.content}
          focus={doc.focus}
          saved={saved}
          updateSaved={updateSaved}
          notice={unsaved ?? sends.notice}
          onClose={close}
        />
      </ProfilesCtx.Provider>
    );
  return (
    <>
      <Landing
        busy={busy}
        progress={progress}
        error={error}
        notice={unsaved ?? notice ?? sends.notice}
        docs={docs}
        onFile={openFile}
        onOpen={openSaved}
        onDownload={(id) => output(id, 'download')}
        onPrint={(id) => output(id, 'print')}
        onDelete={remove}
        onRename={rename}
        onFillAgain={fillAgain}
        onBatch={(templateId) => setBatch({ templateId })}
        onBackup={backup}
        onRestore={restore}
        onVerify={verify}
        sent={<SentList sends={sends.sends} docIds={docIds} onOpen={openSaved} onRevoke={sends.revoke} onRemove={sends.remove} />}
      />
      {batch && (
        <Batch
          docs={docs}
          templateId={batch.templateId}
          csv={batch.csv}
          profile={saved.profile}
          open={openForBatch}
          onCreated={batchCreated}
          onClose={() => setBatch(null)}
        />
      )}
      {prompt}
      {check && (
        <BlankCheck
          blanks={check.blanks}
          long={check.long}
          mode={check.mode}
          onGo={(b) => {
            setCheck(null);
            openSaved(check.id, b.id);
          }}
          onFill={() => {
            setCheck(null);
            openSaved(check.id, check.blanks[0]?.id);
          }}
          onProceed={() => {
            setCheck(null);
            guarded(() => deliver(check.mode, check.delivery));
          }}
          onClose={() => setCheck(null)}
        />
      )}
      {sentOpen && (
        <SentDialog
          sends={sends.sends}
          docIds={docIds}
          onOpen={(id) => {
            setSentOpen(false);
            void openSaved(id);
          }}
          onRevoke={sends.revoke}
          onRemove={sends.remove}
          onClose={() => setSentOpen(false)}
        />
      )}
      {verified && <VerifyDialog file={verified.file} verdict={verified.verdict} matches={verified.matches} onClose={() => setVerified(null)} />}
    </>
  );
}
