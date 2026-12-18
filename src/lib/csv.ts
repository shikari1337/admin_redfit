import { inrMinor } from '@/components/erp/Money';

/**
 * THE client-side CSV path for the admin.
 *
 * One helper so every Books/list/report screen that builds a CSV *in the browser*
 * (from rows it already holds) escapes, formats money, and downloads the file the
 * same way — RFC-4180 quoting, CRLF line endings, a UTF-8 BOM so Excel reads ₹ /
 * Devanagari / embedded commas correctly.
 *
 * NOTE: report pages whose numbers are generated server-side keep using the
 * server blob path (`api.get(path,{params:{...,format:'csv'},responseType:'blob'})`
 * — surfaced here through `ExportMenu`'s `serverExports`). Use `toCsv`/`downloadCsv`
 * only for CSVs assembled from client-held rows.
 */

/** A single exported column. `format` wins; else `money` renders the raw value (minor units) as ₹. */
export type CsvColumn<T> = {
  /** Property to read from each row (or any string key). Ignored when `format` is given. */
  key: keyof T | string;
  /** Human header for this column. */
  label: string;
  /** Custom cell renderer — takes the whole row, returns the printable value. */
  format?: (row: T) => string | number | null | undefined;
  /** When true (and no `format`), treat the raw value as **minor units** and render via `inrMinor`. */
  money?: boolean;
};

/** UTF-8 byte-order mark — makes Excel open the file as UTF-8 (₹/Devanagari survive). */
const BOM = '﻿';

/**
 * RFC-4180 escape one cell: quote when it holds a comma / quote / CR / LF;
 * double embedded quotes.
 *
 * FORMULA INJECTION: Excel and Sheets execute a cell that begins `=`, `+`, `-`
 * or `@`, so a product name somebody typed can run when the export is opened.
 * A leading apostrophe makes the cell literal. It is applied ONLY to text that
 * is not itself a number — `-50` must stay the number minus fifty, which is why
 * the ad-hoc guard some pages carried (a bare `/^[=+\-@]/`) could not be lifted
 * here unchanged.
 */
const NUMERIC = /^-?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
function escapeCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let s = typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (/^[=+\-@\t\r]/.test(s) && !NUMERIC.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Resolve the printable value for one column of one row. */
function resolveCell<T>(col: CsvColumn<T>, row: T): unknown {
  if (col.format) return col.format(row);
  const raw = (row as Record<string, unknown>)[col.key as string];
  if (col.money) return inrMinor(raw as number | string | null | undefined);
  return raw;
}

/** Serialize rows to an RFC-4180 CSV string (CRLF line endings, quoted as needed). No BOM. */
export function toCsv<T>(columns: CsvColumn<T>[], rows: T[]): string {
  const header = columns.map((c) => escapeCell(c.label)).join(',');
  const body = rows.map((row) => columns.map((c) => escapeCell(resolveCell(c, row))).join(','));
  return [header, ...body].join('\r\n');
}

/**
 * Build the CSV from client-held rows and trigger a browser download.
 * Prepends a UTF-8 BOM so Excel keeps ₹/Unicode intact. Appends `.csv` if missing.
 */
export function downloadCsv<T>(filename: string, columns: CsvColumn<T>[], rows: T[]): void {
  const csv = toCsv(columns, rows);
  const blob = new Blob([BOM + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = /\.csv$/i.test(filename) ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * THE client-side CSV reader (AUTOSHIP-FILE-1 merged the two that lived in ReviewImportModal and Products): RFC-4180
 * fields, a quoted field may hold commas, doubled quotes and line breaks; CRLF or LF; a leading UTF-8 BOM dropped;
 * empty rows dropped. Cells are returned as written (not trimmed).
 */
export function parseCsv(text: string, options: {
  keepBlank?: boolean; strict?: boolean;
  /** Original token offsets in the BOM-free source for lossless edits of seller files. */
  onCell?: (line: number, column: number, start: number, end: number) => void;
} = {}): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const out: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let closed = false;
  let start = 0;
  const finish = (end: number) => {
    options.onCell?.(out.length + 1, row.length, start, end);
    row.push(field); field = ''; closed = false; start = end + 1;
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else { inQuotes = false; closed = true; }
      } else field += c;
    } else if (options.strict && ((closed && !',\r\n'.includes(c)) || (c === '"' && field))) {
      throw new Error('Invalid CSV quoting. Export a fresh seller file.');
    } else if (c === '"') inQuotes = true;
    else if (c === ',') finish(i);
    else if (c === '\n' || c === '\r') {
      finish(i);
      if (c === '\r' && src[i + 1] === '\n') { i++; start++; }
      out.push(row); row = [];
    } else field += c;
  }
  if (options.strict && inQuotes) throw new Error('Unclosed CSV quotation.');
  if (field || row.length || closed) { finish(src.length); out.push(row); }
  if (options.keepBlank) return out;
  return out.filter((r) => r.some((cell) => cell.trim() !== ''));
}

/** The rows of a CSV whose first row names the columns, each keyed by its trimmed header, cells trimmed. */
export function parseCsvRecords(text: string): Record<string, string>[] {
  const [head, ...rows] = parseCsv(text);
  if (!head) return [];
  const headers = head.map((h) => h.trim());
  return rows.map((cells) => {
    const rec: Record<string, string> = {};
    headers.forEach((h, i) => { rec[h] = (cells[i] ?? '').trim(); });
    return rec;
  });
}

/** A header to compare, forgiving case, spaces, symbols and units: "Weight (kg)" is weight, "Order #" is order. */
export const headerKey = (h: string): string => h.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z]/g, '');

/**
 * Which of a file's headers holds each column: for each column the first of its usual names the file has, compared by
 * headerKey, each header used once (Ship from a file, the tracking upload for parcels entered by hand).
 */
export function columnsOf<C extends string>(headers: string[], names: Record<C, readonly string[]>): Partial<Record<C, string>> {
  const out: Partial<Record<C, string>> = {};
  const taken = new Set<string>();
  for (const col of Object.keys(names) as C[]) {
    for (const name of names[col]) {
      const h = headers.find((x) => !taken.has(x) && headerKey(x) === headerKey(name));
      if (h) { out[col] = h; taken.add(h); break; }
    }
  }
  return out;
}

/** Letters and digits only, lower case: "#SM-13448", "sm 13448" and "SM13448" all read as sm13448. */
export const plainKey = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** A date as a sheet writes it (dd/mm/yyyy, dd-mm-yyyy or yyyy-mm-dd) to yyyy-mm-dd; null when it is not a date. */
export function sheetDate(s: string): string | null {
  const t = s.trim();
  let y: number; let m: number; let d: number;
  let hit = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (hit) { y = +hit[1]; m = +hit[2]; d = +hit[3]; } else {
    hit = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(t);
    if (!hit) return null;
    d = +hit[1]; m = +hit[2]; y = +hit[3];
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
