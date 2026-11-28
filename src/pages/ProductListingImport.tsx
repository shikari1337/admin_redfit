import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Upload, Loader2, CheckCircle2, AlertTriangle, FileSpreadsheet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { productsAPI } from '../services/api';

/**
 * Import your own listing file (LAUNCH-0 L5): an Amazon All Listings Report (Seller Central, Inventory,
 * Inventory Reports), an Amazon category listing file, or any CSV or Excel sheet of products. The
 * backend picks the header map (or the one chosen here), shows five sample products, then writes every
 * row through the bulk product sheet's writer (commerce svc/workbook.rs import_listing). Stock from the
 * file is listed, not written: it is set in Inventory.
 */

interface Preview {
  source: string;
  label: string;
  sources: { source: string; label: string }[];
  mapped: { header: string; field: string }[];
  unused: string[];
  rows: number;
  rows_with_a_name: number;
  rows_without_a_price?: number;
  price_problems?: { line: number; name?: string; problem: string }[];
  sample: { line: number; product: Record<string, string>; not_written: Record<string, string> }[];
}
interface Result {
  total: number;
  success: number;
  failed: number;
  errors: { row?: number; error?: string }[];
  rolledBack?: boolean;
  skippedWithoutName?: number;
  notWritten?: { line: number; sku?: string; values: Record<string, string> }[];
}

const FIELD_LABEL: Record<string, string> = {
  name: 'Name', sku: 'SKU', price: 'Price', mrp: 'MRP', description: 'Description', bullet: 'Key point',
  images: 'Picture link', category: 'Category', brand: 'Brand', quantity: 'Stock', marketplace_id: 'Marketplace id',
};

const errorText = (e: any, fallback: string): string => e?.response?.data?.message || e?.message || fallback;

const ProductListingImport: React.FC = () => {
  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [source, setSource] = useState<string>('');
  const [partial, setPartial] = useState(false);
  const [activate, setActivate] = useState(false);
  const [busy, setBusy] = useState<'preview' | 'import' | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);

  const read = async (f: File, chosen?: string) => {
    setBusy('preview');
    setError(null);
    setResult(null);
    try {
      const p: Preview = await productsAPI.previewListing(f, chosen || undefined, activate);
      setPreview(p);
      setSource(p.source);
    } catch (e) {
      setPreview(null);
      setError(errorText(e, 'The file could not be read. Upload a CSV, Excel or Amazon report file.'));
    } finally {
      setBusy(null);
    }
  };

  const onFile = (f: File | null) => {
    setFile(f);
    setPreview(null);
    setResult(null);
    if (f) void read(f);
  };

  const run = async () => {
    if (!file) return;
    setBusy('import');
    setError(null);
    try {
      setResult(await productsAPI.importListing(file, { source, partial, activate }));
    } catch (e: any) {
      const report = e?.response?.data?.details?.report;
      if (report) setResult(report);
      setError(errorText(e, 'The import did not finish.'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4 sm:p-6">
      <button type="button" onClick={() => navigate('/products/import-export')} className="inline-flex items-center text-sm text-gray-600 hover:text-gray-900">
        <ArrowLeft className="mr-1 h-4 w-4" /> Import and export
      </button>
      <div>
        <h1 className="text-xl font-semibold text-gray-900">Import your products from a file</h1>
        <p className="mt-1 text-sm text-gray-600">
          Upload your Amazon All Listings Report (Seller Central, Inventory, Inventory Reports), an Amazon category listing file, or any CSV or Excel sheet of your products. You see what will be made before anything is saved.
        </p>
      </div>

      <div
        onClick={() => fileRef.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); onFile(e.dataTransfer.files?.[0] ?? null); }}
        className="cursor-pointer rounded-xl border-2 border-dashed border-gray-300 bg-white p-8 text-center transition-colors hover:border-red-400 hover:bg-red-50/40"
      >
        <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls,.txt,.tsv" className="hidden" onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
        {busy === 'preview'
          ? <Loader2 className="mx-auto h-6 w-6 animate-spin text-red-600" />
          : <Upload className="mx-auto h-6 w-6 text-red-600" />}
        <p className="mt-2 text-sm font-medium text-gray-900">{file ? file.name : 'Choose or drop your file'}</p>
        <p className="text-xs text-gray-500">CSV, Excel, or the Amazon report as downloaded</p>
      </div>

      {error && <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">{error}</p>}

      {preview && (
        <div className="space-y-4 rounded-xl border border-gray-200 bg-white p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-3">
            <FileSpreadsheet className="h-5 w-5 text-red-600" />
            <p className="font-medium text-gray-900">{preview.rows} rows, read as</p>
            <select
              value={source}
              onChange={(e) => { setSource(e.target.value); if (file) void read(file, e.target.value); }}
              className="rounded-md border border-gray-300 px-2 py-1 text-sm"
            >
              {preview.sources.map((s) => <option key={s.source} value={s.source}>{s.label}</option>)}
            </select>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <p className="text-sm font-medium text-gray-900">Columns we use</p>
              <ul className="mt-1 space-y-0.5 text-sm text-gray-700">
                {preview.mapped.map((m) => <li key={m.header}>{m.header}: {FIELD_LABEL[m.field] ?? m.field}</li>)}
              </ul>
            </div>
            {preview.unused.length > 0 && (
              <div>
                <p className="text-sm font-medium text-gray-900">Columns left out</p>
                <p className="mt-1 text-sm text-gray-600">{preview.unused.join(', ')}</p>
              </div>
            )}
          </div>

          {(preview.rows_without_a_price ?? 0) > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <p className="flex items-center gap-2 font-medium"><AlertTriangle className="h-4 w-4" />{preview.rows_without_a_price} products have no clear price and will be saved hidden from shoppers.</p>
              <ul className="mt-1 list-inside list-disc">
                {(preview.price_problems ?? []).slice(0, 8).map((p) => <li key={p.line}>Row {p.line}, {p.name}: {p.problem}</li>)}
              </ul>
            </div>
          )}
          {preview.rows_with_a_name < preview.rows && (
            <p className="flex items-center gap-2 text-sm text-amber-800"><AlertTriangle className="h-4 w-4" />{preview.rows - preview.rows_with_a_name} rows have no product name and will be left out.</p>
          )}

          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="text-xs uppercase text-gray-500">
                <tr><th className="py-1 pr-3">Name</th><th className="py-1 pr-3">SKU</th><th className="py-1 pr-3">Price</th><th className="py-1 pr-3">MRP</th><th className="py-1 pr-3">Pictures</th><th className="py-1 pr-3">Stock</th></tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {preview.sample.map((s) => (
                  <tr key={s.line}>
                    <td className="py-1 pr-3">{s.product.name}</td>
                    <td className="py-1 pr-3">{s.product.sku}</td>
                    <td className="py-1 pr-3">{s.product.price}</td>
                    <td className="py-1 pr-3">{s.product.originalPrice}</td>
                    <td className="py-1 pr-3">{s.product.images ? s.product.images.split(' | ').length : 0}</td>
                    <td className="py-1 pr-3">{s.not_written?.quantity ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-gray-500">Stock from the file is not saved here: set it in Inventory after the import. Picture links are kept as they are in the file.</p>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" checked={activate} onChange={(e) => setActivate(e.target.checked)} />
                Show these products to shoppers now (otherwise they are saved hidden, to check first)
              </label>
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" checked={partial} onChange={(e) => setPartial(e.target.checked)} />
                Save the good rows even if some rows fail
              </label>
            </div>
            <Button onClick={() => void run()} disabled={busy !== null} className="bg-red-600 hover:bg-red-700">
              {busy === 'import' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
              Import {preview.rows_with_a_name} products
            </Button>
          </div>
        </div>
      )}

      {result && (
        <div className={`space-y-2 rounded-xl border p-4 text-sm ${result.rolledBack || result.failed ? 'border-amber-200 bg-amber-50' : 'border-green-200 bg-green-50'}`}>
          <p className="flex items-center gap-2 font-medium text-gray-900">
            {result.rolledBack ? <AlertTriangle className="h-4 w-4 text-amber-600" /> : <CheckCircle2 className="h-4 w-4 text-green-600" />}
            {result.rolledBack ? 'Nothing was saved.' : `${result.success} of ${result.total} products saved.`}
          </p>
          {result.errors?.length > 0 && (
            <ul className="list-inside list-disc text-gray-700">
              {result.errors.slice(0, 20).map((e, i) => <li key={i}>Row {e.row ?? '?'}: {e.error ?? 'could not be saved'}</li>)}
            </ul>
          )}
          {!result.rolledBack && (
            <div className="flex flex-wrap gap-2 pt-1">
              <Button size="sm" variant="outline" onClick={() => navigate('/products')}>See your products</Button>
              <Button size="sm" variant="outline" onClick={() => navigate('/launch')}>Ready to take orders</Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default ProductListingImport;
