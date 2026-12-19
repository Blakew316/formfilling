/**
 * Reads the CSV file behind Batch (src/ui/Batch.tsx): a header row naming the columns, then one row
 * per document to make.
 *
 * - RFC 4180 quoting: delimiters, doubled quotes and line breaks inside quoted cells.
 * - A UTF-8 byte order mark; UTF-16 with its byte order mark (Excel "Unicode text", some exports);
 *   bytes that are not UTF-8 are read as Windows-1252 (older Excel exports).
 * - Comma, semicolon or tab: the one the header row uses as often as every following line does, else
 *   whichever the header row uses most, outside quotes. A first line "sep=;" (written for Excel) names it.
 * - CRLF, LF or CR line ends. Blank lines (trailing ones included) are skipped.
 * - A short row gets empty cells; cells past the last header are dropped.
 * Cells are trimmed. Nothing here touches the DOM.
 */

export const MAX_CSV_BYTES = 5 * 1024 * 1024;

export type Delimiter = ',' | ';' | '\t';

export interface Csv {
  headers: string[];
  rows: string[][];
  delimiter: Delimiter;
}

const DELIMITERS: Delimiter[] = [',', ';', '\t'];

/** Text of a CSV file. Throws over 5 MB. */
export function decodeCsv(bytes: Uint8Array): string {
  if (bytes.length > MAX_CSV_BYTES) throw new Error('CSV is over 5 MB.');
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Lines read to check which delimiter the rows agree on. */
const SAMPLE_LINES = 10;

/**
 * The delimiter outside quotes: of those the first non-blank line uses, the one every following line (of
 * the first few) uses as often, else the one the first line uses most; comma when it uses none. Agreement
 * keeps a stray ";" in a column name from splitting a comma-separated file.
 */
export function detectDelimiter(text: string): Delimiter {
  const fresh = () => new Map<Delimiter, number>(DELIMITERS.map((d) => [d, 0]));
  const lines: Map<Delimiter, number>[] = [];
  let counts = fresh();
  let quoted = false;
  let seen = false;
  for (let i = 0; i < text.length && lines.length < SAMPLE_LINES; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) {
      if (seen) lines.push(counts);
      counts = fresh();
      seen = false;
      continue;
    } else if (!quoted && counts.has(ch as Delimiter)) counts.set(ch as Delimiter, counts.get(ch as Delimiter)! + 1);
    if (ch.trim()) seen = true;
  }
  if (seen && lines.length < SAMPLE_LINES) lines.push(counts);
  const [head = fresh(), ...rest] = lines;
  let best: Delimiter = ',';
  let agreed: Delimiter | null = null;
  for (const d of DELIMITERS) {
    const n = head.get(d)!;
    if (n > head.get(best)!) best = d;
    if (n && rest.every((line) => line.get(d) === n) && (!agreed || n > head.get(agreed)!)) agreed = d;
  }
  return agreed ?? best;
}

/** Every record in the text, cells trimmed, blank lines kept as [''] (parseCsv drops them). */
export function readRecords(text: string, delimiter: Delimiter): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const n = src.length;
  const records: string[][] = [];
  let row: string[] = [];
  const endOfCell = (from: number) => {
    let e = from;
    while (e < n && src[e] !== delimiter && src[e] !== '\n' && src[e] !== '\r') e++;
    return e;
  };
  let i = 0;
  while (i < n) {
    let value: string;
    // Spaces before an opening quote are not part of the cell.
    let j = i;
    while (j < n && src[j] === ' ') j++;
    if (src[j] === '"') {
      const parts: string[] = [];
      let k = j + 1;
      let start = k;
      for (;;) {
        const q = src.indexOf('"', k);
        if (q < 0) {
          // An unclosed quote runs to the end of the file.
          parts.push(src.slice(start));
          k = n;
          break;
        }
        if (src[q + 1] === '"') {
          parts.push(src.slice(start, q + 1));
          k = start = q + 2;
          continue;
        }
        parts.push(src.slice(start, q));
        k = q + 1;
        break;
      }
      // Anything between the closing quote and the delimiter is kept rather than lost.
      const e = endOfCell(k);
      value = parts.join('') + src.slice(k, e);
      i = e;
    } else {
      const e = endOfCell(i);
      value = src.slice(i, e);
      i = e;
    }
    row.push(value.trim());
    if (i >= n) break;
    if (src[i] === delimiter) {
      i++;
      // A delimiter at the very end leaves one more, empty, cell.
      if (i >= n) row.push('');
      continue;
    }
    records.push(row);
    row = [];
    i += src[i] === '\r' && src[i + 1] === '\n' ? 2 : 1;
  }
  if (row.length) records.push(row);
  return records;
}

/** A first row that reads like data (an email address, a phone number or an amount) rather than column names. */
function looksLikeData(cells: string[]): boolean {
  return cells.some((c) => /@[^\s@]+\.[a-z]{2,}$/i.test(c) || /^[+$(]?\d[\d\s().,$/-]{5,}$/.test(c));
}

/** The header row and the data rows, each row as long as the header. Throws a short message when there is no usable header. */
export function parseCsv(text: string): Csv {
  let body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const hint = /^"?sep=([,;\t])"?[ \t]*(?:\r\n|\n|\r|$)/i.exec(body);
  if (hint) body = body.slice(hint[0].length);
  const delimiter = hint ? (hint[1] as Delimiter) : detectDelimiter(body);
  const records = readRecords(body, delimiter).filter((r) => r.some(Boolean));
  if (!records.length) throw new Error('No header row.');
  const [head, ...data] = records;
  if (looksLikeData(head)) throw new Error('First row must name the columns.');
  const headers = head.map((h, i) => h.replace(/\s+/g, ' ') || `Column ${i + 1}`);
  const rows = data.map((r) => headers.map((_, i) => r[i] ?? ''));
  return { headers, rows, delimiter };
}
