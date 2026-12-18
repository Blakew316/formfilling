/**
 * Build configuration. Besides React, it makes the PDF renderer's on-demand data
 * (character maps, fallback fonts, image decoders) available under /pdfjs/, and the text
 * recogniser for scanned pages (worker, WebAssembly core, English data) under /ocr/, so the
 * site never needs a third-party server to display or read a document.
 */
import { copyFileSync, cpSync, createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const ASSET_DIRS = ['cmaps', 'standard_fonts', 'wasm', 'iccs'];

function pdfjsAssets(): Plugin {
  const source = resolve(__dirname, 'node_modules/pdfjs-dist');
  let outDir = 'dist';
  return {
    name: 'pdfjs-assets',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use('/pdfjs', (req, res, next) => {
        const file = resolve(source, `.${decodeURIComponent((req.url ?? '').split('?')[0])}`);
        const allowed = ASSET_DIRS.some((dir) => file.startsWith(resolve(source, dir) + '/'));
        if (!allowed || !existsSync(file) || !statSync(file).isFile()) return next();
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      for (const dir of ASSET_DIRS) cpSync(resolve(source, dir), resolve(outDir, 'pdfjs', dir), { recursive: true });
    },
  };
}

/** Served name → file in node_modules. Two cores: with WebAssembly SIMD and without (src/pdf/ocr.ts picks). */
const OCR_FILES: Record<string, string> = {
  'worker.min.js': 'tesseract.js/dist/worker.min.js',
  'tesseract-core-simd-lstm.js': 'tesseract.js-core/tesseract-core-simd-lstm.js',
  'tesseract-core-simd-lstm.wasm': 'tesseract.js-core/tesseract-core-simd-lstm.wasm',
  'tesseract-core-lstm.js': 'tesseract.js-core/tesseract-core-lstm.js',
  'tesseract-core-lstm.wasm': 'tesseract.js-core/tesseract-core-lstm.wasm',
  'eng.traineddata.gz': '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
};

function ocrAssets(): Plugin {
  const source = (name: string) => resolve(__dirname, 'node_modules', OCR_FILES[name]);
  let outDir = 'dist';
  return {
    name: 'ocr-assets',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use('/ocr', (req, res, next) => {
        const name = decodeURIComponent((req.url ?? '').split('?')[0]).replace(/^\//, '');
        if (!Object.hasOwn(OCR_FILES, name)) return next();
        if (name.endsWith('.wasm')) res.setHeader('Content-Type', 'application/wasm');
        else if (name.endsWith('.js')) res.setHeader('Content-Type', 'text/javascript');
        createReadStream(source(name)).pipe(res);
      });
    },
    closeBundle() {
      mkdirSync(resolve(outDir, 'ocr'), { recursive: true });
      for (const name of Object.keys(OCR_FILES)) copyFileSync(source(name), resolve(outDir, 'ocr', name));
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), pdfjsAssets(), ocrAssets()],
  test: { include: ['tests/**/*.test.ts'] },
});
