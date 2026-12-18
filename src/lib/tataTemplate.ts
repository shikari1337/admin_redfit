import { strToU8, unzipSync, zipSync } from 'fflate';
import { parseCsv } from './csv';
import type { Change, SheetRow } from './tata1mg';

export interface SellerSheet {
  rows: SheetRow[];
  write(changes: Change[], id: number, quantity: number): Blob;
}
export interface SellerFile {
  name: string;
  sheets: string[];
  read(sheet: string): SellerSheet;
}
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const excel = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const maxBytes = 12 * 1024 * 1024;

function csvFile(name: string, source: string): SellerFile {
  const values = parseCsv(source, { strict: true, keepBlank: true });
  if (values.some(row => row.some(cell => /^\s*[=+@-]/.test(cell) && !/^-?\d+(\.\d+)?$/.test(cell))))
    throw new Error('Use a values-only CSV without formulas or formula-like text.');
  const eol = source.match(/\r\n|\n|\r/)?.[0] ?? '\r\n';
  const src = source.replace(/^\uFEFF/, '');
  return { name, sheets: ['CSV'], read: () => ({
    rows: values.map((cells, i) => ({ cells, line: i + 1 })),
    write(changes, id, qty) {
      // Don't reserialize unrelated cells. Keep original quotes, whitespace, line endings and BOM.
      const byLine = new Map(changes.map(c => [c.line, c]));
      const newRow = (c: Change) => {
        const code = /[",\n\r]/.test(c.id) ? '"' + c.id.replace(/"/g, '""') + '"' : c.id;
        return id < qty ? code + ',' + c.available : c.available + ',' + code;
      };
      let cursor = 0;
      let rowStart = 0;
      const parts = [source.startsWith('\uFEFF') ? '\uFEFF' : ''];
      parseCsv(src, { strict: true, onCell(line, col, start, end) {
        const change = byLine.get(line);
        if (!change) return;
        if (col === 0) rowStart = start;
        // Fill existing blank template rows in place. Some readers stop at the first empty record.
        if (col === values[line - 1].length - 1 && !values[line - 1].some(v => v.trim())) {
          parts.push(src.slice(cursor, rowStart), newRow(change));
          cursor = end;
          byLine.delete(line);
          return;
        }
        if (col !== qty || !values[line - 1][id]?.trim()) return;
        if (values[line - 1][id]?.trim() !== change.id) throw new Error('The seller row changed. Preview again.');
        const value = String(change.available);
        parts.push(src.slice(cursor, start), src[start] === '"' ? '"' + value + '"' : value);
        cursor = end;
        byLine.delete(line);
      } });
      parts.push(src.slice(cursor));
      if (byLine.size) {
        const added = [...byLine.values()];
        if (added.some(c => values[c.line - 1]?.some(v => v.trim())))
          throw new Error('A seller row is missing its quantity cell. Supply the complete CSV.');
        const trailing = /[\r\n]$/.test(src);
        if (!trailing) parts.push(eol);
        parts.push(added.map(newRow).join(eol));
        if (trailing) parts.push(eol);
      }
      return new Blob(parts, { type: 'text/csv;charset=utf-8' });
    },
  }) };
}

const elements = (node: Document | Element, tag: string) => Array.from(node.getElementsByTagNameNS('*', tag));
function xml(bytes: Uint8Array) {
  if (!bytes) throw new Error('Missing part in Excel file.');
  const raw = utf8.decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(raw)) throw new Error('Unsupported Excel XML.');
  const doc = new DOMParser().parseFromString(raw, 'application/xml');
  if (elements(doc, 'parsererror').length) throw new Error('Unreadable Excel sheet.');
  return doc;
}
function col(cell: Element) {
  const ref = cell.getAttribute('r')?.match(/^([A-Z]{1,3})\d+$/);
  if (!ref) throw new Error('Missing cell reference.');
  return [...ref[1]].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}
function letter(i: number): string {
  return (i < 26 ? '' : letter(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + i % 26);
}
const stringValue = (e: Element) => elements(e, 't').map(t => t.textContent ?? '').join('');

export async function sellerFile(file: File): Promise<SellerFile> {
  if (!file.size || file.size > maxBytes) throw new Error('Choose a non-empty UTF-8 CSV or XLSX up to 12 MB.');
  const input = new Uint8Array(await file.arrayBuffer());
  if (/\.csv$/i.test(file.name)) return csvFile(file.name, utf8.decode(input));
  if (!/\.xlsx$/i.test(file.name)) throw new Error('Choose a CSV or XLSX seller template.');
  let size = 0, parts = 0;
  const files = unzipSync(input, { filter(entry) {
    size += entry.originalSize;
    if (++parts > 1200 || size > 48 * 1024 * 1024 || /vbaProject|externalLinks\/|^_xmlsignatures\//i.test(entry.name))
      throw new Error('Use a smaller workbook without macros, signatures or external workbooks.');
    return true;
  } });
  const rels = elements(xml(files['xl/_rels/workbook.xml.rels']), 'Relationship');
  const names = new Map<string, string>();
  for (const sheet of elements(xml(files['xl/workbook.xml']), 'sheet')) {
    if (sheet.getAttribute('state')?.includes('idden')) continue;
    const rid = sheet.getAttribute('r:id');
    const target = rels.find(r => r.getAttribute('Id') === rid)?.getAttribute('Target');
    if (!target) continue;
    const path = target.startsWith('/') ? target.slice(1) : 'xl/' + target;
    if (/^xl\/worksheets\/[^/]+\.xml$/.test(path) && files[path]) names.set(sheet.getAttribute('name')!, path);
  }
  if (!names.size) throw new Error('No visible worksheet found.');
  const strings = files['xl/sharedStrings.xml'] ? elements(xml(files['xl/sharedStrings.xml']), 'si').map(stringValue) : [];
  return { name: file.name, sheets: [...names.keys()], read(sheetName) {
    const path = names.get(sheetName)!;
    const doc = xml(files[path]);
    const data = elements(doc, 'sheetData')[0];
    if (!data || elements(doc, 'sheetProtection').length) throw new Error('Choose an editable worksheet.');
    const make = (tag: string) => doc.createElementNS(data.namespaceURI, tag);
    const byLine = new Map<number, Element>();
    const rows: SheetRow[] = [];
    for (const row of elements(data, 'row')) {
      const line = Number(row.getAttribute('r'));
      if (!Number.isInteger(line) || line < 1 || line > 1048576 || byLine.has(line)) throw new Error('Invalid Excel row numbering.');
      byLine.set(line, row);
      const cells: string[] = [];
      const nonLiteral: number[] = [];
      const seen = new Set<number>();
      for (const cell of elements(row, 'c')) {
        const index = col(cell);
        if (index >= 16384 || seen.has(index) || cell.getAttribute('r') !== letter(index) + line)
          throw new Error('Invalid or duplicate Excel cell reference on row ' + line + '.');
        seen.add(index);
        const type = cell.getAttribute('t');
        const raw = elements(cell, 'v')[0]?.textContent || '';
        if (type === 's' && (!/^\d+$/.test(raw) || strings[Number(raw)] == null))
          throw new Error('Missing Excel text on row ' + line + '.');
        const value = type === 's' ? strings[Number(raw)] : type === 'inlineStr' ? stringValue(cell) : raw;
        const unsafe = elements(cell, 'f').length > 0 || type === 'b' || type === 'e';
        if (unsafe) nonLiteral.push(index);
        if (value || unsafe) cells[index] = value || '#FORMULA';
      }
      if (cells.length) rows.push({ line, cells, nonLiteral });
    }
    return { rows, write(changes, id, qty) {
      // Only touch the quantity cells. All other workbook parts remain the seller's.
      const existing = Array.from(byLine.keys());
      let last = existing.reduce((a,b) => Math.max(a,b), 0);
      for (const change of changes) {
        let row = byLine.get(change.line);
        if (!row) {
          if (change.line <= last || change.line > 1048576) throw new Error('Use a populated stock template with a row per SKU.');
          row = make('row');
          row.setAttribute('r', String(change.line));
          data.appendChild(row);
          byLine.set(change.line, row);
          last = change.line;
        }
        const get = (index: number) => {
          const cells = elements(row!, 'c');
          let cell = cells.find(c => col(c) === index);
          if (!cell) {
            cell = make('c');
            cell.setAttribute('r', letter(index) + change.line);
            row!.insertBefore(cell, cells.find(c => col(c) > index) ?? null);
          }
          if (elements(cell, 'f').length) throw new Error('The selected code or quantity is a formula on row ' + change.line + '.');
          return cell;
        };
        const key = get(id);
        if (!elements(key, 'v').length && !elements(key, 'is').length) {
          key.setAttribute('t','inlineStr');
          const text = make('t');
          text.textContent = change.id;
          key.appendChild(make('is')).appendChild(text);
        }
        const cell = get(qty);
        while (cell.firstChild) cell.removeChild(cell.firstChild);
        cell.setAttribute('t', 'n');
        cell.appendChild(make('v')).textContent = String(change.available);
      }
      const dimension = elements(doc, 'dimension')[0];
      if (dimension && last > (existing[existing.length - 1] ?? 0)) dimension.parentNode?.removeChild(dimension);
      const parts = { ...files, [path]: strToU8(new XMLSerializer().serializeToString(doc)) };
      return new Blob([new Uint8Array(zipSync(parts, { level: 3 }))], { type: excel });
    } };
  } };
}
