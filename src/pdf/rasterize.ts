/**
 * Renders redacted pages for export (src/engine/redact.ts): each page at about 200 DPI, capped so one
 * page never holds more than a phone can spare, with its redaction boxes painted solid black over the
 * render. Annotations and form widgets are drawn as they look (the picture matches the screen) and are
 * then dropped from those pages, so a form that could not be flattened keeps its visible values.
 *
 * Pages of type and rules are stored as PNG, which keeps them sharp; scans and pictures as JPEG.
 * One page is in memory at a time.
 */
import { mostlyFlat, redactScale, type PageRaster, type RedactedPage } from '../engine/redact';
import { viewportOf } from './orient';
import { assetOptions, pdfjs } from './pdfjs';

/** Rows sampled to decide between PNG and JPEG. */
const SAMPLE_ROWS = 48;

function encode(canvas: HTMLCanvasElement, type: string): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Redacted page couldn’t be encoded.'))), type, 0.92));
}

export async function rasterizePages(pdf: Uint8Array, pages: RedactedPage[]): Promise<PageRaster[]> {
  const task = pdfjs.getDocument({ data: pdf.slice(), ...assetOptions() });
  try {
    const proxy = await task.promise;
    const out: PageRaster[] = [];
    for (const { index, boxes, turn } of pages) {
      const page = await proxy.getPage(index + 1);
      const base = viewportOf(page, 1, turn);
      const scale = redactScale(base.width, base.height);
      const viewport = viewportOf(page, scale, turn);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      try {
        await page.render({ canvas, viewport, annotationMode: pdfjs.AnnotationMode.ENABLE }).promise;
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
        // Page units are the displayed page's points from its top-left, so they map straight onto the render.
        ctx.fillStyle = '#000';
        for (const b of boxes) {
          const x = Math.floor(b.x * scale) - 1;
          const y = Math.floor(b.y * scale) - 1;
          ctx.fillRect(x, y, Math.ceil((b.x + b.w) * scale) + 1 - x, Math.ceil((b.y + b.h) * scale) + 1 - y);
        }
        const step = Math.max(1, Math.floor(canvas.height / SAMPLE_ROWS));
        const ys = Array.from({ length: Math.ceil((canvas.height - Math.floor(step / 2)) / step) }, (_, k) => Math.floor(step / 2) + k * step);
        const sample = new Uint8ClampedArray(ys.length * canvas.width * 4);
        ys.forEach((y, k) => sample.set(ctx.getImageData(0, y, canvas.width, 1).data, k * canvas.width * 4));
        const png = mostlyFlat(sample, canvas.width);
        const blob = await encode(canvas, png ? 'image/png' : 'image/jpeg');
        out.push({ data: new Uint8Array(await blob.arrayBuffer()), format: png ? 'png' : 'jpeg' });
      } finally {
        // iOS counts canvas memory until collection; a zero-size canvas gives it back now.
        canvas.width = canvas.height = 0;
        page.cleanup();
      }
    }
    return out;
  } finally {
    void task.destroy();
  }
}
