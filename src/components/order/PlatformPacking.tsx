import { useState } from 'react';
import { ordersAPI } from '@/services/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

function pdfBody(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('Could not read this file.'));
    reader.readAsDataURL(file);
  });
}

export default function PlatformPacking({ order, manage, refresh }: {
  order: any;
  manage: boolean;
  refresh: () => Promise<void>;
}) {
  const channel = order.channelLabel || order.channel_label || order.salesChannel || order.sales_channel;
  const saved = order.platformAwb || order.platform_awb;
  const savedCarrier = order.platformCarrier || order.platform_carrier;
  const manifest = order.platformManifest || order.platform_manifest;
  const cancellation = order.cancellationRequested || order.cancellation_requested;
  const confirmed = !cancellation && (order.platformConfirmed || order.platform_confirmed)
    && ['confirmed', 'processing'].includes(order.orderStatus);
  const [awb, setAwb] = useState(saved || '');
  const [carrier, setCarrier] = useState(savedCarrier || '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const changed = saved && (saved !== awb.trim() || savedCarrier !== carrier.trim());

  async function attach(kind: 'label' | 'manifest', file: File) {
    setMessage('');
    setError('');
    if (file.size > 5 * 1024 * 1024 || !file.name.toLowerCase().endsWith('.pdf')) {
      setError('Choose a PDF up to 5 MB.');
      return;
    }
    if (kind === 'label' && saved && !window.confirm('Replace this label? The manifest will need to be attached again.')) return;
    if (kind === 'manifest' && manifest && !window.confirm('Replace the attached manifest?')) return;
    setBusy(true);
    try {
      await ordersAPI.platformFile(order.id, {
        kind, awb: awb.trim(), carrier: carrier.trim(), pdf_base64: await pdfBody(file),
      });
      await refresh();
      setMessage(kind === 'label' ? 'Label available at the packing bench.' : 'Manifest available at the packing bench.');
    } catch (e: any) {
      setError(e?.response?.data?.message || e?.message || 'Upload failed. Check the order and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-lg border bg-card p-4 space-y-3 text-sm" aria-label="Marketplace packing">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{channel} shipping documents</h3>
        <span className="text-muted-foreground">{!saved ? 'Label pending' : !manifest ? 'Manifest pending' : 'Files attached'}</span>
      </div>
      {saved && <p>{savedCarrier} · Tracking <strong>{saved}</strong></p>}
      {cancellation ? <p>Resolve the cancellation request before shipping.</p> : !confirmed ? (
        ['pending', 'on_hold'].includes(order.orderStatus) &&
          <p>Check the marketplace order is still open. Confirm it here to check stock before requesting a label.</p>
      ) : manage ? (
        <>
          <p className="text-muted-foreground">Generate the label on {channel}. Enter the carrier and tracking barcode from that label, then attach the original PDFs. WMS can pack while waiting for the manifest.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>Carrier<Input value={carrier} onChange={e => setCarrier(e.target.value)} disabled={busy} maxLength={100} /></label>
            <label>Tracking number (AWB)<Input value={awb} onChange={e => setAwb(e.target.value)} disabled={busy} maxLength={80} /></label>
          </div>
          <div className="flex flex-wrap gap-2">
            {(['label', 'manifest'] as const).map(kind => (
              <Button asChild variant="outline" key={kind}>
                <label className="cursor-pointer focus-within:ring-2 has-[:disabled]:opacity-50">
                  {(kind === 'label' ? saved : manifest) ? 'Replace' : 'Attach'} {kind} PDF
                  <input type="file" className="sr-only" accept="application/pdf,.pdf"
                    disabled={busy || !awb.trim() || !carrier.trim() || (kind === 'manifest' && (!saved || !!changed))}
                    onChange={e => {
                      const file = e.currentTarget.files?.[0];
                      e.currentTarget.value = '';
                      if (file) void attach(kind, file);
                    }} />
                </label>
              </Button>
            ))}
          </div>
          {error && <p role="alert" className="text-destructive">{error}</p>}
          <p role="status">{busy ? 'Uploading…' : message}</p>
        </>
      ) : <p>Shipping staff attach the marketplace PDFs here for WMS.</p>}
    </section>
  );
}
