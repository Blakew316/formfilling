/**
 * Batch: a saved document as the template, a CSV of partners, one filled document per row.
 * Template → CSV → map columns → preview → Create N, then Download all as one zip.
 *
 * The template is any library document, read the way Fill again reads it (App.tsx fillAgain): its
 * blanks are detected, and "My details" starts each copy with carryOver, as Keep my details does.
 * Columns are matched to blanks by header when the CSV is read (src/engine/batch.ts); the picker
 * offers every blank of a kind ("Company · all 4") or a single one. The preview is the real export
 * of a row's document. Rows are written with a pause between them, so 200+ rows never lock the screen.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { autoMap, batchName, batchTargets, nameColumn, type Target } from '../engine/batch';
import { decodeCsv, MAX_CSV_BYTES, parseCsv } from '../engine/csv';
import { detectFields } from '../engine/detect';
import type { Profile } from '../engine/profile';
import { carryOver } from '../engine/reuse';
import type { SignatureBlock } from '../engine/types';
import type { OpenedPdf } from '../pdf/pdfjs';
import type { Content } from '../state/editor';
import { loadDoc, type SavedDoc, type SavedDocMeta } from '../state/library';
import { cellText, createBatch, createPreviewer, openPreview, previewValue, rowContent, rowLong, zipBatch, zipName, type BatchPdf, type BatchPlan } from './batchRun';
import { isNative, nativeShare } from '../native/bridge';
import { Icon } from './Icons';
import { displayName } from './Landing';
import { downloadBlob } from './output';
import { useBackdrop } from './useBackdrop';
import { useDialogFocus } from './useDialogFocus';
import { relayout } from './relayout';
import '../styles/batch.css';

type Step = 'template' | 'csv' | 'map' | 'preview' | 'run' | 'done';
type Start = 'blank' | 'mine' | 'all';

const STEPS: { id: Step; label: string }[] = [
  { id: 'template', label: 'Template' },
  { id: 'csv', label: 'CSV' },
  { id: 'map', label: 'Map' },
  { id: 'preview', label: 'Preview' },
];

const STARTS: { id: Start; label: string; title: string }[] = [
  { id: 'blank', label: 'Blank', title: 'Only the CSV values' },
  { id: 'mine', label: 'My details', title: 'Your details from the template, as Fill again keeps them, plus the CSV values' },
  { id: 'all', label: 'As is', title: 'Everything on the template, plus the CSV values in its empty blanks' },
];

interface Props {
  docs: SavedDocMeta[];
  /** Library id of the template, when started from a document's menu; otherwise the first step lists the library. */
  templateId?: string;
  /** A CSV already picked (the native app has no file input here): read as soon as the template is. */
  csv?: File;
  profile: Profile;
  /** Opens the template's PDF, asking for its password when it has one. */
  open: (bytes: Uint8Array, name: string, id: string) => Promise<OpenedPdf>;
  /** The documents written, once a run ends, with the template's id. */
  onCreated: (ids: string[], templateId: string) => void;
  onClose: () => void;
}

interface Loaded {
  record: SavedDoc;
  pdf: BatchPdf;
  blocks: SignatureBlock[];
  targets: Target[];
}

interface Sheet {
  file: string;
  headers: string[];
  rows: string[][];
}

const pad3 = (n: number) => String(n).padStart(3, '0');

export function Batch({ docs, templateId, csv, profile, open, onCreated, onClose }: Props) {
  const [step, setStep] = useState<Step>(templateId ? 'csv' : 'template');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tpl, setTpl] = useState<Loaded | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [mapping, setMapping] = useState<(string | null)[]>([]);
  const [nameCol, setNameCol] = useState(0);
  const [start, setStart] = useState<Start>('mine');
  const [row, setRow] = useState(0);
  const [page, setPage] = useState(0);
  const [shot, setShot] = useState<{ src: string; row: number; page: number } | null>(null);
  const [done, setDone] = useState(0);
  const [created, setCreated] = useState<string[]>([]);
  /** Answers too long for their blank across the documents created, by the editor's rule. */
  const [longCount, setLongCount] = useState(0);
  const [zipped, setZipped] = useState<number | null>(null);
  const stop = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLElement>(null);
  useDialogFocus(box);
  const working = step === 'run' || zipped !== null;

  const choose = useCallback(
    async (id: string) => {
      setError(null);
      setBusy('Reading…');
      try {
        const record = await loadDoc(id);
        if (!record) throw new Error('That document is no longer saved.');
        const opened = await open(record.bytes, record.name, id);
        opened.proxy.loadingTask.destroy();
        const { fields, blocks } = detectFields(opened.texts);
        const targets = batchTargets(fields, opened.widgets);
        if (!targets.length) throw new Error('No blanks to fill in this document.');
        setTpl({ record, blocks, targets, pdf: { pages: opened.pages, fields, widgets: opened.widgets, sealed: opened.hasDigitalSignature, password: opened.password } });
        setStep('csv');
      } catch (cause) {
        // Closing the password prompt for the document picked from its menu closes Batch too.
        if ((cause as Error)?.name === 'OpenCancelled') return void (templateId && onClose());
        setError(cause instanceof Error ? cause.message : 'Couldn’t read that document.');
      } finally {
        setBusy(null);
      }
    },
    [open, templateId, onClose],
  );

  // Started from a document's menu: read that document straight away. Guarded, since StrictMode runs effects twice.
  const started = useRef(false);
  useEffect(() => {
    if (templateId && !started.current) {
      started.current = true;
      void choose(templateId);
    }
  }, [templateId, choose]);

  const readCsv = useCallback(
    async (file: File) => {
      if (!tpl) return;
      setError(null);
      try {
        if (file.size > MAX_CSV_BYTES) throw new Error('CSV is over 5 MB.');
        const csv = parseCsv(decodeCsv(new Uint8Array(await file.arrayBuffer())));
        if (!csv.rows.length) throw new Error('No rows under the header.');
        setSheet({ file: file.name, headers: csv.headers, rows: csv.rows });
        setMapping(autoMap(csv.headers, tpl.targets));
        setNameCol(nameColumn(csv.headers));
        setRow(0);
        setStep('map');
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Couldn’t read that CSV.');
      }
    },
    [tpl],
  );

  const csvRead = useRef(false);
  useEffect(() => {
    if (csv && tpl && !csvRead.current) {
      csvRead.current = true;
      void readCsv(csv);
    }
  }, [csv, tpl, readCsv]);

  const base = useMemo<Content>(() => {
    if (!tpl || start === 'blank') return { items: [], formValues: {} };
    const laid = relayout(tpl.record.content, tpl.pdf.fields, tpl.pdf.pages);
    return start === 'all' ? laid : carryOver(laid, tpl.pdf.fields, tpl.blocks, tpl.pdf.widgets, profile);
  }, [tpl, start, profile]);
  const plan = useMemo<BatchPlan | null>(() => (tpl ? { targets: tpl.targets, mapping, base, profile, pages: tpl.pdf.pages } : null), [tpl, mapping, base, profile]);
  // Columns whose first-row value lands in a blank too long for it (a joined address flags each of its parts).
  const longCols = useMemo(() => (plan && sheet?.rows.length ? rowLong(plan, sheet.rows[0]).cols : new Set<number>()), [plan, sheet]);
  const mapped = mapping.filter(Boolean).length;
  const total = sheet?.rows.length ?? 0;
  const templateName = tpl?.record.name ?? docs.find((d) => d.id === templateId)?.name ?? '';
  const nameOf = (i: number) => (sheet ? displayName(batchName(templateName, cellText(sheet.rows[i]?.[nameCol]), i)) : '');

  // Each field takes one column: picking a field already used frees the other column.
  const pick = (col: number, key: string) => setMapping((m) => m.map((k, i) => (i === col ? key || null : key && k === key ? null : k)));

  // The preview opens on the first page a mapped column writes to.
  const firstPage = useMemo(() => {
    if (!tpl) return 0;
    const pages = mapping.flatMap((k) => tpl.targets.find((t) => t.key === k)?.fields.map((f) => f.page) ?? []);
    return pages.length ? Math.min(...pages) : 0;
  }, [tpl, mapping]);

  // Preview: the row's real export, opened once per row and plan, drawn page by page.
  const [drawFailed, setDrawFailed] = useState(false);
  const [preview] = useState(() => createPreviewer({ shot: setShot, failed: setDrawFailed }));
  useEffect(() => {
    if (step !== 'preview' || !tpl || !sheet || !plan) return;
    void preview.show(row, plan, page, () => openPreview(tpl.record, tpl.pdf, rowContent(plan, sheet.rows[row])));
  }, [preview, step, tpl, sheet, plan, row, page]);
  useEffect(() => () => preview.close(), [preview]);
  const shownError = error ?? (step === 'preview' && drawFailed ? 'Couldn’t draw the preview.' : null);

  const run = async () => {
    if (!tpl || !sheet || !plan) return;
    stop.current = false;
    setDone(0);
    setError(null);
    setStep('run');
    let ids: string[] = [];
    try {
      ids = await createBatch({
        template: tpl.record,
        rows: sheet.rows,
        plan,
        nameColumn: nameCol,
        names: docs.map((d) => d.name),
        onProgress: setDone,
        stopped: () => stop.current,
        onCreated: (id) => ids.push(id),
        pdf: tpl.pdf,
        fields: tpl.pdf.fields,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Couldn’t save every document.');
    }
    setCreated(ids);
    setLongCount(sheet.rows.slice(0, ids.length).reduce((n, r) => n + rowLong(plan, r).count, 0));
    setStep('done');
    if (ids.length) onCreated(ids, tpl.record.id);
  };

  const downloadAll = async () => {
    if (!tpl) return;
    stop.current = false;
    setError(null);
    setZipped(0);
    try {
      const zip = await zipBatch(created, tpl.pdf, { onProgress: setZipped, stopped: () => stop.current });
      if (zip && isNative()) nativeShare(new Uint8Array(await zip.arrayBuffer()), zipName(tpl.record.name));
      else if (zip) downloadBlob(zip, zipName(tpl.record.name));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Couldn’t prepare the PDFs.');
    } finally {
      setZipped(null);
    }
  };

  const closable = !working && !busy;
  const backdrop = useBackdrop(() => closable && onClose());
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closable && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, closable]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return docs.filter((d) => !q || d.name.toLowerCase().includes(q));
  }, [docs, query]);

  const stepAt = STEPS.findIndex((s) => s.id === step);
  const groups: { label: string; type: Target['type'] }[] = [
    { label: 'All blanks', type: 'all' },
    { label: 'One blank', type: 'one' },
  ];
  const count = zipped ?? (step === 'run' ? done : created.length);
  const of = zipped !== null ? created.length : total;

  return (
    <div
      className="scrim scrim-page"
      {...backdrop}
      // Files dropped while Batch is open are read here (a CSV on the CSV step), never opened as a PDF behind it.
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const file = e.dataTransfer.files[0];
        if (file && step === 'csv') void readCsv(file);
      }}
    >
      <section ref={box} tabIndex={-1} className="dialog batch" role="dialog" aria-modal="true" aria-labelledby="batch-title">
        <header className="dialog-head">
          <h2 id="batch-title">
            <Icon name="copy" size={18} /> Batch
          </h2>
          <button type="button" className="icon-button" aria-label="Close" disabled={!closable} onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        {templateName && step !== 'template' && (
          <p className="dialog-sub" title={templateName}>
            {displayName(templateName)}
          </p>
        )}
        {stepAt >= 0 && (
          <ol className="batch-steps" aria-label="Steps">
            {STEPS.map((s, i) => (
              <li key={s.id} className={i === stepAt ? 'is-on' : i < stepAt ? 'is-done' : ''} aria-current={i === stepAt ? 'step' : undefined}>
                <span>{String(i + 1).padStart(2, '0')}</span>
                {s.label}
              </li>
            ))}
          </ol>
        )}

        <div className="batch-body">
          {step === 'template' && (
            <>
              {docs.length > 6 && (
                <label className="search batch-search">
                  <input type="search" placeholder="Search" aria-label="Search documents" value={query} onChange={(e) => setQuery(e.target.value)} />
                </label>
              )}
              {docs.length === 0 && <p className="batch-none">Open a PDF first. Any saved document can be the template.</p>}
              <ul className="batch-docs">
                {shown.map((d) => (
                  <li key={d.id}>
                    <button className="batch-doc" disabled={!!busy} onClick={() => choose(d.id)}>
                      <span className="batch-thumb">{d.thumb ? <img src={d.thumb} alt="" /> : null}</span>
                      <span className="batch-doc-body">
                        <strong title={d.name}>{displayName(d.name)}</strong>
                        <span>
                          {d.pages} {d.pages === 1 ? 'page' : 'pages'}
                          {d.filled > 0 ? ` · ${d.filled} filled` : ''}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {busy && <p className="batch-note">{busy}</p>}
            </>
          )}

          {step === 'csv' && (
            <button type="button" className="batch-drop" disabled={!tpl || !!busy} onClick={() => input.current?.click()}>
              <Icon name="upload" size={22} />
              <strong>{busy ?? 'Choose CSV'}</strong>
              <span>First row names the columns · 5 MB max</span>
            </button>
          )}

          {step === 'map' && sheet && plan && tpl && (
            <>
              <p className="batch-file">
                <strong title={sheet.file}>{sheet.file}</strong>
                <span>
                  {total} {total === 1 ? 'row' : 'rows'}
                </span>
                <button className="link" onClick={() => input.current?.click()}>
                  Change
                </button>
              </p>
              <div className="batch-map" role="table" aria-label="Columns">
                <div className="batch-map-head" role="row">
                  <span role="columnheader">Column</span>
                  <span role="columnheader">Row 1</span>
                  <span role="columnheader">Field</span>
                </div>
                {sheet.headers.map((h, col) => {
                  const target = tpl.targets.find((t) => t.key === mapping[col]);
                  const raw = sheet.rows[0][col] ?? '';
                  const value = target ? previewValue(plan, target, raw) : { text: cellText(raw) };
                  return (
                    <div key={col} className={`batch-map-row${target ? ' is-mapped' : ''}`} role="row">
                      <span className="batch-col" role="cell" title={h}>
                        {h}
                      </span>
                      <span className="batch-val" role="cell" title={raw}>
                        {value.text || <em>empty</em>}
                        {target && longCols.has(col) && (
                          <span className="batch-tight" title="Too long for its blank">
                            Long
                          </span>
                        )}
                      </span>
                      <span className="batch-pick" role="cell">
                        <select className="input" aria-label={`Field for ${h}`} value={mapping[col] ?? ''} onChange={(e) => pick(col, e.target.value)}>
                          <option value="">Skip</option>
                          {groups.map((g) => {
                            const list = tpl.targets.filter((t) => t.type === g.type);
                            return list.length ? (
                              <optgroup key={g.type} label={g.label}>
                                {list.map((t) => (
                                  <option key={t.key} value={t.key}>
                                    {t.text}
                                  </option>
                                ))}
                              </optgroup>
                            ) : null;
                          })}
                        </select>
                      </span>
                    </div>
                  );
                })}
              </div>
              <div className="batch-opts">
                <label className="field">
                  <span>Name from</span>
                  <select className="input" value={nameCol} onChange={(e) => setNameCol(Number(e.target.value))}>
                    {sheet.headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="field">
                  <span>Start from</span>
                  <div className="segmented" role="radiogroup" aria-label="Start from">
                    {STARTS.map((s) => (
                      <button key={s.id} type="button" role="radio" aria-checked={start === s.id} title={s.title} className={start === s.id ? 'is-on' : ''} onClick={() => setStart(s.id)}>
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <p className="batch-example" title={nameOf(0)}>
                {nameOf(0)}
              </p>
            </>
          )}

          {step === 'preview' && sheet && (
            <>
              <div className="batch-nav">
                <div className="batch-stepper" aria-label="Row">
                  <button className="icon-button" aria-label="Previous row" disabled={row === 0} onClick={() => setRow((r) => r - 1)}>
                    <Icon name="back" />
                  </button>
                  <span>
                    Row {row + 1}/{total}
                  </span>
                  <button className="icon-button is-flip" aria-label="Next row" disabled={row >= total - 1} onClick={() => setRow((r) => r + 1)}>
                    <Icon name="back" />
                  </button>
                </div>
                <div className="batch-stepper" aria-label="Page">
                  <button className="icon-button" aria-label="Previous page" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                    <Icon name="back" />
                  </button>
                  <span>
                    Page {page + 1}/{tpl?.pdf.pages.length ?? 1}
                  </span>
                  <button className="icon-button is-flip" aria-label="Next page" disabled={!tpl || page >= tpl.pdf.pages.length - 1} onClick={() => setPage((p) => p + 1)}>
                    <Icon name="back" />
                  </button>
                </div>
              </div>
              <p className="batch-example" title={nameOf(row)}>
                {nameOf(row)}
              </p>
              <figure className={`batch-sheet${shot && (shot.row !== row || shot.page !== page) ? ' is-stale' : ''}`}>
                {shot ? <img src={shot.src} alt={`Page ${page + 1} of ${nameOf(row)}`} /> : <span className="batch-wait">Drawing…</span>}
              </figure>
            </>
          )}

          {(step === 'run' || step === 'done') && (
            <div className="batch-run" role="status">
              <div className="batch-readout">
                <span>{step === 'run' ? 'Creating' : zipped !== null ? 'Preparing' : 'Created'}</span>
                <strong>
                  {pad3(count)}
                  <em>/{pad3(of)}</em>
                </strong>
              </div>
              <div className="batch-bar" aria-hidden="true">
                <span style={{ width: `${(100 * count) / Math.max(1, of)}%` }} />
              </div>
              {step === 'done' && zipped === null && (
                <p className="batch-note">
                  {created.length === total ? 'Saved to Documents.' : `Stopped. ${created.length} of ${total} saved to Documents.`}
                  {longCount > 0 && ` ${longCount} ${longCount === 1 ? 'answer too long for its blank' : 'answers too long for their blanks'}.`}
                </p>
              )}
            </div>
          )}

          {shownError && (
            <p className="dialog-error" role="alert">
              {shownError}
            </p>
          )}
        </div>

        <input
          ref={input}
          type="file"
          accept=".csv,text/csv"
          hidden
          aria-label="CSV file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void readCsv(file);
            e.target.value = '';
          }}
        />

        {step === 'csv' && !templateId && (
          <footer className="dialog-foot">
            <button
              className="button button-quiet"
              disabled={!!busy}
              onClick={() => {
                setTpl(null);
                setError(null);
                setStep('template');
              }}
            >
              Back
            </button>
          </footer>
        )}
        {step === 'map' && (
          <footer className="dialog-foot">
            <span className="batch-count">
              {mapped} of {sheet?.headers.length ?? 0} mapped
            </span>
            <button
              className="button button-ink"
              disabled={!mapped}
              onClick={() => {
                setPage(firstPage);
                setShot(null);
                setError(null);
                setStep('preview');
              }}
            >
              Preview
            </button>
          </footer>
        )}
        {step === 'preview' && (
          <footer className="dialog-foot">
            <button className="button button-quiet" onClick={() => setStep('map')}>
              Back
            </button>
            <button className="button button-ink" onClick={run}>
              Create {total}
            </button>
          </footer>
        )}
        {working && (
          <footer className="dialog-foot dialog-foot-end">
            <button className="button button-quiet" onClick={() => (stop.current = true)}>
              Stop
            </button>
          </footer>
        )}
        {step === 'done' && zipped === null && (
          <footer className="dialog-foot dialog-foot-end">
            <button className="button button-quiet" onClick={onClose}>
              Done
            </button>
            {created.length > 0 && (
              <button className="button button-ink" onClick={downloadAll}>
                <Icon name="download" size={18} />
                Download all
              </button>
            )}
          </footer>
        )}
      </section>
    </div>
  );
}
