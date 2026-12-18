/**
 * Dialog for creating a signature or initials by drawing, by typing a name in a
 * handwriting face, or from a photo or scan of a real signature (the paper is
 * removed and the ink cropped). Hands back trimmed ink; saving it is the caller's job.
 * The chosen ink colour becomes the remembered pen colour.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import SignaturePad from 'signature_pad';
import { initialsOf } from '../engine/profile';
import type { ImageItem } from '../engine/types';
import type { InkId, SavedInk } from '../state/storage';
import { cutout, inkFromCutout, prepare, readImage, type Cutout, type Prepared } from './cutout';
import { Icon } from './Icons';
import { INK_COLORS, INK_STYLES, loadInkFonts, trimToInk, typedInk } from './ink';
import { useInk } from './inkColor';

interface Props {
  role: ImageItem['role'];
  fullName: string;
  onSave: (ink: SavedInk) => void;
  onClose: () => void;
}

type Mode = 'draw' | 'type' | 'upload';
const MODES: { id: Mode; label: string }[] = [
  { id: 'draw', label: 'Draw' },
  { id: 'type', label: 'Type' },
  { id: 'upload', label: 'Upload' },
];

/** The Upload tab: pick, drop or paste an image; the paper is cleared and the ink shown as it will be saved. */
function UploadPane({ color, noun, onInk }: { color: string; noun: string; onInk: (ink: SavedInk | null) => void }) {
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [strength, setStrength] = useState(0.5);
  const [cut, setCut] = useState<Cutout | null>(null);
  const [preview, setPreview] = useState<SavedInk | null>(null);
  const [status, setStatus] = useState<'idle' | 'busy' | 'error'>('idle');
  const input = useRef<HTMLInputElement>(null);

  const take = useCallback(async (file: Blob | undefined | null) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setStatus('error');
      return;
    }
    setStatus('busy');
    // Let the "Cleaning" state paint before the pixel work blocks the thread.
    await new Promise((r) => setTimeout(r, 30));
    try {
      const image = await readImage(file);
      setPrepared(prepare(image.data, image.width, image.height));
      setStatus('idle');
    } catch {
      setPrepared(null);
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    if (!prepared) return setCut(null);
    // Sliding the control re-cuts often; only the last position is worth computing.
    const timer = setTimeout(() => setCut(cutout(prepared, strength)), 40);
    return () => clearTimeout(timer);
  }, [prepared, strength]);

  useEffect(() => {
    const ink = cut ? inkFromCutout(cut, color) : null;
    setPreview(ink);
    onInk(ink);
  }, [cut, color, onInk]);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
      if (file) {
        e.preventDefault();
        void take(file);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [take]);

  const pick = () => input.current?.click();

  return (
    <>
      <div
        className={`pad pad-upload${prepared ? ' has-image' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onDrop={(e) => {
          // Kept from the page-wide handler, which would try to open the image as a PDF.
          e.preventDefault();
          e.stopPropagation();
          void take(e.dataTransfer.files[0]);
        }}
      >
        <input
          ref={input}
          type="file"
          accept="image/*"
          hidden
          aria-label={`Image of your ${noun}`}
          onChange={(e) => {
            void take(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        {status === 'busy' ? (
          <span className="pad-hint is-center">Cleaning…</span>
        ) : prepared ? (
          preview ? (
            <img className="pad-preview" src={preview.src} alt={`Your ${noun}, background removed`} />
          ) : (
            <span className="pad-hint is-center">No ink found</span>
          )
        ) : (
          <button className="pad-pick" onClick={pick}>
            <Icon name="upload" size={22} />
            <strong>Choose image</strong>
            <span>{status === 'error' ? 'Couldn’t read that image' : 'Photo or scan on white paper'}</span>
          </button>
        )}
        {prepared && status !== 'busy' && (
          <button className="pad-clear" onClick={pick}>
            Replace
          </button>
        )}
      </div>
      {prepared && (
        <label className="pad-range">
          <span>Faint ink</span>
          <input type="range" min={0} max={1} step={0.05} value={strength} onChange={(e) => setStrength(+e.target.value)} />
        </label>
      )}
    </>
  );
}

export function SignatureDialog({ role, fullName, onSave, onClose }: Props) {
  const { ink, setInk } = useInk();
  const [mode, setMode] = useState<Mode>('draw');
  const [color, setColor] = useState(INK_COLORS.find((c) => c.id === ink)!.value);
  const [typed, setTyped] = useState(role === 'initials' ? initialsOf(fullName) : fullName);
  const [styleId, setStyleId] = useState(INK_STYLES[0].id);
  const [fontsReady, setFontsReady] = useState(false);
  const [hasInk, setHasInk] = useState(false);
  const [uploaded, setUploaded] = useState<SavedInk | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const pad = useRef<SignaturePad | null>(null);
  const noun = role === 'signature' ? 'signature' : 'initials';

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (mode !== 'draw' || !canvas.current) return;
    const el = canvas.current;
    // Backing store at 3x the layout size so the saved ink stays crisp in print.
    const ratio = 3;
    el.width = el.offsetWidth * ratio;
    el.height = el.offsetHeight * ratio;
    el.getContext('2d')!.scale(ratio, ratio);
    const instance = new SignaturePad(el, { penColor: color, minWidth: 0.8, maxWidth: 2.6, throttle: 8 });
    instance.addEventListener('endStroke', () => setHasInk(!instance.isEmpty()));
    pad.current = instance;
    setHasInk(false);
    return () => {
      instance.off();
      pad.current = null;
    };
    // The pad is rebuilt only when the tab changes; colour changes are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  useEffect(() => {
    const instance = pad.current;
    if (!instance) return;
    instance.penColor = color;
    // Strokes already drawn take the new colour too, so the whole signature is one ink.
    if (!instance.isEmpty()) instance.fromData(instance.toData().map((g) => ({ ...g, penColor: color })));
  }, [color]);

  useEffect(() => {
    if (mode === 'type' && !fontsReady) loadInkFonts().then(() => setFontsReady(true), () => setFontsReady(true));
  }, [mode, fontsReady]);

  const save = () => {
    const result =
      mode === 'draw'
        ? canvas.current && trimToInk(canvas.current)
        : mode === 'type'
          ? typedInk(typed, INK_STYLES.find((s) => s.id === styleId)!, color)
          : uploaded;
    if (!result) return;
    const id = (INK_COLORS.find((c) => c.value === color)?.id ?? 'black') as InkId;
    // The colour signed with becomes the pen colour; the other saved ink is repainted to match.
    void setInk(id, { selection: false, except: role });
    onSave(result);
  };
  const canSave = mode === 'draw' ? hasInk : mode === 'type' ? fontsReady && typed.trim() !== '' : !!uploaded;

  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={noun === 'signature' ? 'Signature' : 'Initials'}>
        <header className="dialog-head">
          <h2>{noun === 'signature' ? 'Signature' : 'Initials'}</h2>
          <button className="icon-button" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>

        <div className="segmented" role="tablist">
          {MODES.map((m) => (
            <button key={m.id} role="tab" aria-selected={mode === m.id} className={mode === m.id ? 'is-on' : ''} onClick={() => setMode(m.id)}>
              {m.label}
            </button>
          ))}
        </div>

        {mode === 'draw' && (
          <div className="pad">
            <canvas ref={canvas} aria-label={`Draw your ${noun} here`} />
            <span className="pad-line" />
            {!hasInk && <span className="pad-hint">Sign here</span>}
            {hasInk && (
              <button
                className="pad-clear"
                onClick={() => {
                  pad.current?.clear();
                  setHasInk(false);
                }}
              >
                Clear
              </button>
            )}
          </div>
        )}
        {mode === 'type' && (
          <div className="typed">
            <input
              className="input"
              value={typed}
              autoFocus
              placeholder={role === 'signature' ? 'Full name' : 'Initials'}
              aria-label={role === 'signature' ? 'Full name' : 'Initials'}
              onChange={(e) => setTyped(e.target.value)}
            />
            <div className="typed-styles" role="radiogroup" aria-label="Handwriting style">
              {INK_STYLES.map((s) => (
                <button
                  key={s.id}
                  role="radio"
                  aria-checked={styleId === s.id}
                  className={styleId === s.id ? 'is-on' : ''}
                  style={{ fontFamily: `"${s.family}", cursive`, fontSize: 30 * s.scale, color, opacity: fontsReady ? 1 : 0 }}
                  onClick={() => setStyleId(s.id)}
                >
                  {typed || (role === 'signature' ? 'Name' : 'AB')}
                </button>
              ))}
            </div>
          </div>
        )}
        {mode === 'upload' && <UploadPane color={color} noun={noun} onInk={setUploaded} />}

        <footer className="dialog-foot">
          <div className="swatches" role="radiogroup" aria-label="Ink colour">
            {INK_COLORS.map((c) => (
              <button
                key={c.id}
                role="radio"
                aria-checked={color === c.value}
                aria-label={c.label}
                className={color === c.value ? 'is-on' : ''}
                style={{ background: c.value }}
                onClick={() => setColor(c.value)}
              />
            ))}
          </div>
          <button className="button button-ink" disabled={!canSave} onClick={save}>
            Save
          </button>
        </footer>
      </div>
    </div>
  );
}
