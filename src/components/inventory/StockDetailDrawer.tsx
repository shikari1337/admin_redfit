import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import InfoTip from '../common/InfoTip';
import { inventoryAPI } from '../../services/api';
import { formatDay, formatDateTime } from '../../utils/date';
import { movementLabel, refDocLabel, shortHash } from './ledgerLabels';
import { useAuth } from '../../contexts/AuthContext';
import ErpAtTheErp from './ErpAtTheErp';
import { shownActor } from '../../lib/v2/activityLog';

/**
 * EVERYTHING ABOUT ONE SKU — opened from the Inventory table.
 *
 * The reason this exists: the platform holds THREE stock figures and they do
 * not agree (measured live: 644,672 ledger-preferred vs 639,569 legacy vs
 * 616,767 batched, with 6,494 SKUs genuinely in conflict). The list can only
 * show one number; this is where a merchant sees all three, which one was
 * trusted, and — in plain words — why they differ and what it means.
 *
 * One request (`GET /inventory/:id/detail`) composes it, and anything the
 * server could not read arrives in `withheld[]` and is shown in amber rather
 * than rendering as an empty section that reads like "there is none".
 */

const money = (n?: number | null) =>
  n == null || Number(n) === 0 ? '—' : `₹${Number(n).toLocaleString('en-IN')}`;
const num = (n?: number | null) => (n == null ? '—' : Number(n).toLocaleString('en-IN'));

function daysUntil(iso?: string | null): number | null {
  if (!iso) return null;
  return Math.round((new Date(iso).getTime() - Date.now()) / 86400000);
}

export default function StockDetailDrawer({ variationId, onClose, onUpdate, lockedWhy }: {
  variationId: string | null;
  onClose: () => void;
  /** Opens the Update-stock dialog for this SKU (the page closes the drawer first). */
  onUpdate?: (variationId: string, name: string) => void;
  /** Set while the inventory lock (DEC-069) refuses manual stock changes: the reason, as a tooltip. */
  lockedWhy?: string;
}) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Simple SKU stock (the `batches` module off): the server sends no lots and
  // writes no lot notes; the lot tiles and the lots section are left out here
  // rather than drawn as "0 lots" for a store that has stopped keeping them.
  const { canAccess } = useAuth();
  const lotsOn = canAccess('batches') && data?.stock_mode !== 'simple';

  useEffect(() => {
    if (!variationId) { setData(null); return; }
    let cancelled = false;
    setLoading(true); setError(null); setData(null);
    inventoryAPI.detail(variationId)
      .then((d) => { if (!cancelled) setData(d); })
      .catch((e: any) => { if (!cancelled) setError(e?.response?.data?.message || 'Could not load this SKU.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [variationId]);

  // Esc closes, matching every other drawer in the admin.
  useEffect(() => {
    if (!variationId) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [variationId, onClose]);

  if (!variationId) return null;

  const sku = data?.sku;
  const rec = data?.reconciliation;
  const lots: any[] = data?.lots ?? [];
  const movements: any[] = data?.movements ?? [];
  const withheld: string[] = data?.withheld ?? [];
  const chain = data?.chain;
  const productHref: string | null = sku?.product_url ?? data?.site_url ?? null;

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 300, display: 'flex', justifyContent: 'flex-end' }}>
      <div onClick={onClose} style={{ position: 'absolute', inset: 0, background: 'var(--scrim)' }} />
      <aside style={{
        position: 'relative', width: 'min(760px, 100%)', height: '100%', background: 'var(--surface)',
        boxShadow: 'var(--shadow-3)', overflowY: 'auto',
      }}>
        <header style={{
          position: 'sticky', top: 0, background: 'var(--surface)', borderBottom: '1px solid var(--n-200)',
          padding: '14px 20px', display: 'flex', alignItems: 'flex-start', gap: 12, zIndex: 1,
        }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--n-900)' }}>
              {loading ? 'Loading…' : (sku?.name ?? 'SKU')}
            </div>
            {sku && (
              <div style={{ fontSize: 12, color: 'var(--n-500)', marginTop: 2 }}>
                SKU {sku.sku ?? '—'}{sku.category ? `, ${sku.category}` : ''}
                {sku.hsn_code ? `, HSN ${sku.hsn_code}` : ''}
              </div>
            )}
            {sku && (
              <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                {onUpdate && (
                  <button onClick={() => onUpdate(sku.id, sku.name)} data-testid="drawer-update-stock"
                    disabled={!!lockedWhy} title={lockedWhy} style={{
                    border: '1px solid var(--accent)', background: 'var(--accent)', color: 'var(--surface)', borderRadius: 6,
                    padding: '4px 10px', fontSize: 12, cursor: lockedWhy ? 'not-allowed' : 'pointer', opacity: lockedWhy ? 0.5 : 1,
                  }}>{lockedWhy ? '🔒 Update stock' : 'Update stock'}</button>
                )}
                {productHref && (
                  <a href={productHref} target="_blank" rel="noopener noreferrer" data-testid="drawer-site-link" style={{
                    border: '1px solid var(--n-200)', background: 'var(--surface)', color: 'var(--n-700)', borderRadius: 6,
                    padding: '4px 10px', fontSize: 12, textDecoration: 'none',
                  }}>{sku.product_url ? 'Open on website' : 'Open website'} <ExternalLink className="inline h-3 w-3 align-baseline" aria-hidden /></a>
                )}
              </div>
            )}
          </div>
          <button onClick={onClose} aria-label="Close" style={{
            border: '1px solid var(--n-200)', background: 'var(--surface)', borderRadius: 8,
            width: 30, height: 30, cursor: 'pointer', color: 'var(--n-600)', lineHeight: 1,
          }}>✕</button>
        </header>

        {error && (
          <div style={{ margin: 16, padding: '10px 12px', borderRadius: 8, background: 'var(--d-50)', color: 'var(--d-700)', fontSize: 13 }}>
            {error}
          </div>
        )}

        {withheld.length > 0 && (
          <div style={{ margin: 16, padding: '10px 12px', borderRadius: 8, background: 'var(--w-50)', color: 'var(--w-800)', fontSize: 12.5 }}>
            <strong>Some of this could not be read:</strong> {withheld.join(', ')}. What is shown
            below is therefore incomplete. It is not a statement that there is nothing.
          </div>
        )}

        {sku && (
          <div style={{ padding: 16, display: 'grid', gap: 16 }}>

            {/* ── The three figures, reconciled ─────────────────────────── */}
            <section style={{ border: '1px solid var(--n-200)', borderRadius: 10, overflow: 'hidden' }}>
              <div style={{
                padding: '9px 14px', background: rec?.mismatch ? 'var(--w-50)' : 'var(--n-50)',
                borderBottom: '1px solid var(--n-200)', fontSize: 13, fontWeight: 600,
                color: rec?.mismatch ? 'var(--w-800)' : 'var(--n-900)',
              }}>
                {rec?.mismatch ? '⚠ These figures do not agree' : 'Stock figures agree'}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 1, background: 'var(--n-100)' }}>
                {[
                  { k: 'On hand', v: num(rec?.trusted), sub: rec?.source === 'ledger' ? 'stock ledger' : 'older column', strong: true },
                  { k: 'Stock ledger', v: rec?.ledger_on_hand == null ? 'no record' : num(rec.ledger_on_hand), sub: "the platform's truth" },
                  { k: 'Older column', v: num(rec?.legacy_stock), sub: 'the variant record', tip: 'Read from the product_variations table.' },
                  ...(lotsOn ? [
                    { k: 'In batches', v: num(rec?.batched_qty), sub: `${sku.lot_count} lot(s)` },
                    { k: 'Not in a batch', v: num(rec?.unbatched_qty), sub: 'no expiry or printed price' },
                  ] : []),
                ].map((c) => (
                  <div key={c.k} style={{ background: 'var(--surface)', padding: '10px 14px' }}>
                    <div style={{ fontSize: 12, color: 'var(--n-500)' }}>{c.k}</div>
                    <div style={{ fontSize: c.strong ? 20 : 17, fontWeight: c.strong ? 700 : 600, color: 'var(--n-900)', fontVariantNumeric: 'tabular-nums' }}>{c.v}</div>
                    <div style={{ fontSize: 11, color: 'var(--n-400)' }}>{c.sub}{'tip' in c && c.tip ? <> <InfoTip text={c.tip} /></> : null}</div>
                  </div>
                ))}
              </div>
              {(rec?.notes ?? []).length > 0 && (
                <ul style={{ margin: 0, padding: '10px 14px 12px 30px', fontSize: 12.5, color: 'var(--n-600)', display: 'grid', gap: 5 }}>
                  {rec.notes.map((n: string, i: number) => <li key={i}>{n}</li>)}
                </ul>
              )}
            </section>

            {/* ── Pricing ───────────────────────────────────────────────── */}
            <section style={{ border: '1px solid var(--n-200)', borderRadius: 10 }}>
              <div style={{ padding: '9px 14px', borderBottom: '1px solid var(--n-100)', fontSize: 13, fontWeight: 600 }}>Catalogue pricing
                {sku.sku && <Link className="float-right text-blue-700" to={'/pricing/discounts?sku=' + encodeURIComponent(sku.sku)}>Buyer discounts</Link>}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 1, background: 'var(--n-100)' }}>
                {[['MRP', sku.mrp], ['Selling', sku.selling_price], ['Sale', sku.sale_price], ['B2B', sku.b2b_price]].map(([k, v]) => (
                  <div key={String(k)} style={{ background: 'var(--surface)', padding: '10px 14px' }}>
                    <div style={{ fontSize: 12, color: 'var(--n-500)' }}>{k}</div>
                    <div style={{ fontSize: 15, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{money(v as number)}</div>
                  </div>
                ))}
              </div>
              {lotsOn && sku.mrp_count > 1 && (
                <div style={{ padding: '8px 14px', fontSize: 12, color: 'var(--n-600)', borderTop: '1px solid var(--n-100)' }}>
                  Its lots carry <strong>{sku.mrp_count} different printed MRPs</strong>. The catalogue
                  figures above are what the storefront shows; each lot's own price is below.
                </div>
              )}
            </section>

            {/* ── Lots ──────────────────────────────────────────────────── */}
            {lotsOn && (
            <section style={{ border: '1px solid var(--n-200)', borderRadius: 10, overflow: 'hidden' }}>
              <div style={{ padding: '9px 14px', borderBottom: '1px solid var(--n-100)', fontSize: 13, fontWeight: 600 }}>
                Batches / lots {lots.length > 0 && <span style={{ fontWeight: 400, color: 'var(--n-500)' }}>({lots.length})</span>}
              </div>
              {lots.length === 0 ? (
                <div style={{ padding: '12px 14px', fontSize: 12.5, color: 'var(--n-500)' }}>
                  This SKU has no batches. Its stock carries no expiry date and no printed price of
                  its own, so nothing here can be traced to a lot.
                </div>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
                    <thead>
                      <tr style={{ background: 'var(--n-50)', textAlign: 'left', color: 'var(--n-600)' }}>
                        <th style={{ padding: '7px 12px' }}>Batch</th>
                        <th style={{ padding: '7px 12px', textAlign: 'right' }}>Qty</th>
                        <th style={{ padding: '7px 12px', textAlign: 'right' }}>Batch MRP</th>
                        <th style={{ padding: '7px 12px', textAlign: 'right' }}>Batch retail</th>
                        <th style={{ padding: '7px 12px', textAlign: 'right' }}>Batch B2B</th>
                        <th style={{ padding: '7px 12px' }}>Expiry</th>
                        <th style={{ padding: '7px 12px' }}>Where</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lots.map((l) => {
                        const d = daysUntil(l.expiry_date);
                        const expColor = d == null ? 'var(--n-400)' : d < 0 ? 'var(--d-700)' : d < 90 ? 'var(--w-700)' : 'var(--n-600)';
                        return (
                          <tr key={l.id} style={{ borderTop: '1px solid var(--n-100)' }}>
                            <td style={{ padding: '7px 12px', fontFamily: 'ui-monospace, monospace' }}>{l.batch_number}</td>
                            <td style={{ padding: '7px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{num(l.qty_on_hand)}</td>
                            <td style={{ padding: '7px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{money(l.mrp)}</td>
                            <td style={{ padding: '7px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{money(l.selling_price)}</td>
                            <td style={{ padding: '7px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{money(l.b2b_price)}</td>
                            <td style={{ padding: '7px 12px', color: expColor }}>
                              {l.expiry_date ?? '—'}
                              {d != null && <span style={{ fontSize: 11 }}> {d < 0 ? `(expired ${-d}d)` : `(${d}d)`}</span>}
                            </td>
                            <td style={{ padding: '7px 12px', color: 'var(--n-500)' }}>
                              {(l.placements ?? []).length
                                ? l.placements.map((p: any) => `${p.code ?? p.location_code ?? '?'}×${p.qty}`).join(', ')
                                : 'not placed'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            )}

            {/* ── At the ERP (ERP-WH-1): where the ERP's figure comes from, read-only ── */}
            <ErpAtTheErp sku={sku.sku} variant="drawer" />

            {/* ── The stock ledger, as a chain ──────────────────────────────
                Every movement of this SKU carries a fingerprint of itself and of
                the movement before it (migration 215), so this list is not just
                a history — it proves nothing in it was changed or removed. Each
                entry names the lot, bin, document and person it came from, which
                is what connects a number on this page to what really happened. */}
            <section style={{ border: '1px solid var(--n-200)', borderRadius: 10, overflow: 'hidden' }} data-testid="drawer-chain">
              <div style={{
                padding: '9px 14px', borderBottom: '1px solid var(--n-100)', fontSize: 13, fontWeight: 600,
                display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center',
                background: !chain || !chain.present ? 'var(--n-50)' : chain.ok ? 'var(--g-50)' : 'var(--d-50)',
                color: !chain || !chain.present ? 'var(--n-600)' : chain.ok ? 'var(--g-800)' : 'var(--d-800)',
              }}>
                <span>
                  {!chain
                    ? 'Stock ledger'
                    : !chain.present
                      ? 'Stock ledger: not chained yet'
                      : chain.ok
                        ? `⛓ Stock ledger: ${num(chain.entries)} movement(s), chain intact`
                        : `⚠ Stock ledger: chain broken (${chain.breaks.length})`}
                </span>
                {chain?.present && chain.head && (
                  <span style={{ fontSize: 11, fontWeight: 400, fontFamily: 'ui-monospace, monospace' }} title={chain.head.hash ?? ''}>
                    head #{chain.head.seq}, {shortHash(chain.head.hash)}
                  </span>
                )}
              </div>
              {!chain ? (
                <div style={{ padding: '12px 14px', fontSize: 12.5, color: 'var(--n-500)' }}>The ledger could not be read for this SKU.</div>
              ) : !chain.present ? (
                <div style={{ padding: '12px 14px', fontSize: 12.5, color: 'var(--n-500)' }}>{chain.reason}</div>
              ) : (
                <>
                  <div style={{ padding: '8px 14px', fontSize: 12, color: 'var(--n-600)', borderBottom: '1px solid var(--n-100)', display: 'grid', gap: 3 }}>
                    <div>
                      Adding up every movement from the first ({chain.genesis_at ? formatDay(chain.genesis_at) : '—'}) gives{' '}
                      <strong>{num(chain.ledger_pooled_sum)}</strong>
                      {chain.balance_on_hand == null
                        ? '. There is no balance row to compare it with.'
                        : chain.balance_matches
                          ? <>, exactly the <strong>{num(chain.balance_on_hand)}</strong> on hand. The total is what the chain says.</>
                          : <span style={{ color: 'var(--d-700)' }}>, but the balance says {num(chain.balance_on_hand)}. The two should never differ.</span>}
                    </div>
                    {chain.breaks.map((b: any, i: number) => (
                      <div key={i} style={{ color: 'var(--d-700)' }}>⚠ {b.detail}</div>
                    ))}
                  </div>
                  {chain.tail.length === 0 ? (
                    <div style={{ padding: '12px 14px', fontSize: 12.5, color: 'var(--n-500)' }}>No movements have been ledgered for this SKU yet.</div>
                  ) : (
                    <div style={{ overflowX: 'auto' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                        <thead>
                          <tr style={{ background: 'var(--n-50)', textAlign: 'left', color: 'var(--n-600)' }}>
                            <th style={{ padding: '6px 10px' }}>#</th>
                            <th style={{ padding: '6px 10px' }}>When</th>
                            <th style={{ padding: '6px 10px' }}>What</th>
                            <th style={{ padding: '6px 10px', textAlign: 'right' }}>Change</th>
                            <th style={{ padding: '6px 10px', textAlign: 'right' }}>After</th>
                            <th style={{ padding: '6px 10px' }}>Lot and bin</th>
                            <th style={{ padding: '6px 10px' }}>From</th>
                            <th style={{ padding: '6px 10px' }}>By</th>
                            <th style={{ padding: '6px 10px' }}>Link</th>
                          </tr>
                        </thead>
                        <tbody>
                          {chain.tail.map((e: any) => {
                            const good = e.hash_ok && e.link_ok;
                            return (
                              <tr key={e.id} style={{ borderTop: '1px solid var(--n-100)', background: good ? undefined : 'var(--d-50)' }} data-testid="drawer-chain-entry">
                                <td style={{ padding: '6px 10px', color: 'var(--n-400)', fontVariantNumeric: 'tabular-nums' }}>{e.seq ?? '—'}</td>
                                <td style={{ padding: '6px 10px', whiteSpace: 'nowrap', color: 'var(--n-500)' }}>{formatDateTime(e.occurred_at)}</td>
                                <td style={{ padding: '6px 10px' }}>
                                  {movementLabel(e.movement_type)}
                                  {e.reason_code && <div style={{ fontSize: 11, color: 'var(--n-400)' }}>{e.reason_code}</div>}
                                </td>
                                <td style={{
                                  padding: '6px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums',
                                  color: e.qty_delta > 0 ? 'var(--g-700)' : e.qty_delta < 0 ? 'var(--d-700)' : 'var(--n-600)',
                                }}>{e.qty_delta > 0 ? '+' : ''}{num(e.qty_delta)}</td>
                                <td style={{ padding: '6px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}
                                    title={e.pooled ? 'On hand after this movement' : 'This movement is on an outlet or partner grain, not the main pool'}>
                                  {e.pooled ? num(e.running_on_hand) : <span style={{ color: 'var(--n-300)' }}>—</span>}
                                </td>
                                <td style={{ padding: '6px 10px', fontFamily: 'ui-monospace, monospace', fontSize: 11 }}>
                                  {e.batch_number ?? <span style={{ color: 'var(--n-300)' }}>—</span>}
                                  {e.location_code && <span style={{ color: 'var(--n-500)' }}>, {e.location_code}</span>}
                                </td>
                                <td style={{ padding: '6px 10px', color: 'var(--n-600)' }}>
                                  {refDocLabel(e.ref_doc_type)}
                                  {e.ref_doc_id && <div style={{ fontSize: 11, color: 'var(--n-400)', fontFamily: 'ui-monospace, monospace' }}>{String(e.ref_doc_id).slice(0, 18)}</div>}
                                </td>
                                <td style={{ padding: '6px 10px', color: 'var(--n-600)' }}>{shownActor(e.actor_name) ?? (e.actor_id ? 'staff' : <span style={{ color: 'var(--n-300)' }}>system</span>)}</td>
                                <td style={{ padding: '6px 10px', fontFamily: 'ui-monospace, monospace', fontSize: 11, whiteSpace: 'nowrap', color: good ? 'var(--g-700)' : 'var(--d-700)' }}
                                    title={`This entry: ${e.row_hash ?? '—'}\nPoints at: ${e.prev_hash ?? '(first entry)'}`}>
                                  {good ? '✓' : '✗'} {shortHash(e.row_hash)}
                                  <div style={{ color: 'var(--n-400)' }}>↳ {e.prev_hash ? shortHash(e.prev_hash) : 'genesis'}</div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {chain.entries > chain.tail.length && (
                    <div style={{ padding: '7px 14px', fontSize: 11.5, color: 'var(--n-400)', borderTop: '1px solid var(--n-100)' }}>
                      Showing the latest {chain.tail.length} of {num(chain.entries)} movements. All {num(chain.entries)} were verified.
                    </div>
                  )}
                </>
              )}
            </section>

            {/* ── Movements ─────────────────────────────────────────────── */}
            {/* The OLDER movement log (inventory_movements). Kept for reference and
                for its order references, but collapsed under the ledger: its
                "After" column is the older per-product figure, which is exactly
                the number the ledger was introduced to replace. */}
            <details style={{ border: '1px solid var(--n-200)', borderRadius: 10, overflow: 'hidden' }} data-testid="drawer-older-log">
              <summary style={{ padding: '9px 14px', fontSize: 13, fontWeight: 600, cursor: 'pointer', color: 'var(--n-600)' }}>
                Older movement log <span style={{ fontWeight: 400, color: 'var(--n-400)' }}>(&quot;After&quot; is the older column's figure, not the ledger's)</span>
              </summary>
              {movements.length === 0 ? (
                <div style={{ padding: '12px 14px', fontSize: 12.5, color: 'var(--n-500)' }}>No movements recorded.</div>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
                    <thead>
                      <tr style={{ background: 'var(--n-50)', textAlign: 'left', color: 'var(--n-600)' }}>
                        <th style={{ padding: '7px 12px' }}>When</th>
                        <th style={{ padding: '7px 12px' }}>What</th>
                        <th style={{ padding: '7px 12px', textAlign: 'right' }}>Change</th>
                        <th style={{ padding: '7px 12px', textAlign: 'right' }}>After</th>
                        <th style={{ padding: '7px 12px' }}>Reference</th>
                      </tr>
                    </thead>
                    <tbody>
                      {movements.map((m) => (
                        <tr key={m.id} style={{ borderTop: '1px solid var(--n-100)' }}>
                          <td style={{ padding: '7px 12px', whiteSpace: 'nowrap', color: 'var(--n-500)' }}>
                            {formatDay(m.created_at)}
                          </td>
                          <td style={{ padding: '7px 12px' }}>{String(m.type ?? '').replace(/_/g, ' ')}</td>
                          <td style={{
                            padding: '7px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums',
                            color: Number(m.quantity) > 0 ? 'var(--g-700)' : Number(m.quantity) < 0 ? 'var(--d-700)' : 'var(--n-600)',
                          }}>
                            {Number(m.quantity) > 0 ? '+' : ''}{num(m.quantity)}
                          </td>
                          <td style={{ padding: '7px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{num(m.after_qty)}</td>
                          <td style={{ padding: '7px 12px', color: 'var(--n-500)' }}>{m.reference ?? m.note ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </details>

            {/* ── Pack size, because the warehouse depends on it ────────── */}
            <section style={{ border: '1px solid var(--n-200)', borderRadius: 10, padding: '10px 14px', fontSize: 12.5, color: 'var(--n-600)' }}>
              <strong style={{ color: 'var(--n-900)' }}>Pack size</strong>{' '}
              {sku.dims_confirmed
                ? `${sku.length} × ${sku.breadth} × ${sku.height} cm, ${sku.weight} kg`
                : "not measured yet. The warehouse treats this SKU's size as unknown rather than trusting the placeholder every SKU ships with, so bin capacity cannot be checked for it."}
            </section>
          </div>
        )}
      </aside>
    </div>
  );
}
