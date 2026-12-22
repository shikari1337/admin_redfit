/**
 * Reviews, product questions and wishlists (reviews ROUTE_MAP rows 1–36; commerce `wishlist.ts`): the moderation queues, bulk actions, replies, reports, import/export, media upload (raw body), and the wishlist demand reports.
 *
 * Rows follow the ROUTE_MAP to the RUNNING binary (`gc-api routes --json`): `qs` = the handler's declared query
 * fields, `bs` = its typed body, `rs` = the reply's milli-percent / minor-integer leaves (lib/v2/shape.ts applies
 * all three). `reply: wrapData` puts the answer back in the `{data, total}` wrapper the caller reads (the old route
 * answered without `success`); a `gap` row is a NAMED refusal (docs/PORT_NOTES/ADMIN-V2-2.md, "gaps").
 */
import type { V2Route } from '../routes';
import { v2http, normaliseEnvelope, mapList, v2call, backendGap } from '../http';
import { V2_ENABLED } from '../config';

/**
 * A v2 review view nests the catalogue labels (`product {name, slug, sku, image}`, `variation {name, sku}`,
 * reviews `domain/serialize.rs` `labels`); the screens read them flat (`product_name`, `product_image` …).
 */
export function reviewRow(r: any): any {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return r;
  const { product, variation, ...rest } = r;
  return {
    ...rest,
    product_name: rest.product_name ?? product?.name ?? undefined,
    product_slug: rest.product_slug ?? product?.slug ?? undefined,
    product_sku: rest.product_sku ?? variation?.sku ?? product?.sku ?? undefined,
    product_image: rest.product_image ?? product?.image ?? undefined,
    variation_name: rest.variation_name ?? variation?.name ?? undefined,
  };
}
const reviewReply = (d: any) => (Array.isArray(d) ? mapList(d, reviewRow) : reviewRow(d));

export const REVIEW_ROUTES: V2Route[] = [
  { m: 'DELETE', from: '/product-questions/:id', row: 'reviews :197', to: '/api/v2/reviews/questions/{id}' },
  { m: 'POST', from: '/product-questions/:id/answer', row: 'reviews :140', to: '/api/v2/reviews/questions/{id}/answer', bs: {'answer':'s','publish':'b'} },
  { m: 'PUT', from: '/product-questions/:id/publish', row: 'reviews 33', method: 'POST', to: '/api/v2/reviews/questions/{id}/status', body: (c) => ({ status: c.body?.published === false ? 'pending' : 'published' }) },
  { m: 'PUT', from: '/product-questions/:id/reject', row: 'reviews 34 (merged into 33)', method: 'POST', to: '/api/v2/reviews/questions/{id}/status', body: () => ({ status: 'rejected' }) },
  { m: 'GET', from: '/product-questions/admin', row: 'reviews :113', to: '/api/v2/reviews/moderation/questions', qs: ['limit','offset','product_id','status','unanswered'] },
  { m: 'POST', from: '/product-questions/admin/bulk', row: 'reviews :172', to: '/api/v2/reviews/moderation/questions/bulk', bs: {'action':'s','ids':['s']} },
  { m: 'GET', from: '/reviews/:id', row: 'reviews :755', to: '/api/v2/reviews/reviews/{id}', reply: reviewReply },
  { m: 'PUT', from: '/reviews/:id', row: 'reviews :706', method: 'PATCH', to: '/api/v2/reviews/reviews/{id}', bs: {'customer_email':'s','customer_image':'s','customer_name':'s','description':'s','display_order':'i','is_featured':'b','is_verified':'b','link':'s','media':[{'bytes':'i','duration':'i','h':'i','mime':'s','thumb':'s','type':'s','url':'s','w':'i'}],'moderation_reason':'s','product_id':'s','rating':'i','review':'s','status':'s','title':'s','variation_id':'s'}, reply: reviewReply },
  { m: 'DELETE', from: '/reviews/:id', row: 'reviews :741', to: '/api/v2/reviews/reviews/{id}' },
  { m: 'POST', from: '/reviews/:id/reply', row: 'reviews :571', to: '/api/v2/reviews/reviews/{id}/reply', bs: {'body':'s','published':'b'}, reply: reviewReply },
  { m: 'GET', from: '/reviews/admin', row: 'reviews :317', to: '/api/v2/reviews/moderation/reviews', qs: ['date_from','date_to','featured','has_media','has_video','kind','limit','offset','product_id','rating','reported','search','sort','source','status','verified'], reply: reviewReply },
  { m: 'POST', from: '/reviews/admin', row: 'reviews :599', to: '/api/v2/reviews/moderation/reviews', bs: {'customer_email':'s','customer_image':'s','customer_name':'s','description':'s','is_featured':'b','is_verified':'b','link':'s','media':[{'bytes':'i','duration':'i','h':'i','mime':'s','thumb':'s','type':'s','url':'s','w':'i'}],'product_id':'s','rating':'i','review':'s','status':'s','title':'s','variation_id':'s'}, reply: reviewReply },
  { m: 'GET', from: '/reviews/admin/:id/reports', row: 'reviews :360', to: '/api/v2/reviews/reviews/{id}/reports' },
  { m: 'POST', from: '/reviews/admin/:id/resolve-reports', row: 'reviews :587', to: '/api/v2/reviews/reviews/{id}/reports/resolve', bs: {'status':'s'} },
  { m: 'POST', from: '/reviews/admin/bulk-delete', row: 'reviews :561', to: '/api/v2/reviews/moderation/reviews/delete', bs: {'ids':['s']} },
  { m: 'GET', from: '/reviews/admin/export', row: 'reviews :368', to: '/api/v2/reviews/moderation/reviews/export', qs: ['kind','product_id','rating','search','status'] }, // download
  { m: 'POST', from: '/reviews/admin/feature', row: 'reviews :551', to: '/api/v2/reviews/moderation/reviews/feature', bs: {'featured':'b','ids':['s']} },
  { m: 'POST', from: '/reviews/admin/import', row: 'reviews :640', to: '/api/v2/reviews/moderation/reviews/import', bs: {'rows':[{'customer_email':'j','customer_image':'j','customer_name':'j','description':'j','images':'j','link':'j','product_id':'j','rating':'j','review':'j','sku':'j','status':'j','title':'j','verified':'j','video':'j'}]} },
  { m: 'POST', from: '/reviews/admin/moderate', row: 'reviews :527', to: '/api/v2/reviews/moderation/reviews/status', bs: {'ids':['s'],'reason':'s','status':'s'} },
  {
    m: 'POST', from: '/reviews/upload', row: 'reviews 1 (raw body)',
    run: async (c) => {
      const f = typeof FormData !== 'undefined' && c.body instanceof FormData ? (c.body.get('file') as File | null) : (c.body as File | null);
      if (!f) throw new Error('No file was chosen.');
      const r = await v2http.request({ method: 'POST', url: '/api/v2/reviews/media', data: f, headers: { 'content-type': f.type || 'application/octet-stream', 'x-file-name': encodeURIComponent(f.name || 'upload') } });
      return normaliseEnvelope(r.data);
    },
  },
  { m: 'GET', from: '/wishlist/admin/customers', row: 'commerce wishlist.ts:151', to: '/api/v2/commerce/wishlist/customers', qs: ['limit'], reply: (d) => (Array.isArray(d) ? mapList(d, (r: any) => ({ ...r, name: r.name ?? r.contact?.name ?? null, email: r.email ?? r.contact?.email ?? null, phone: r.phone ?? r.contact?.phone ?? null })) : d) }, // WishCustomerView nests `contact {name, email, phone}` (commerce views/shoppers.rs:271, api/shoppers/wishlist.rs:380); Wishlist savers read s.name/s.email/s.phone
  { m: 'GET', from: '/wishlist/admin/demand', row: 'commerce wishlist.ts:121', to: '/api/v2/commerce/wishlist/demand', qs: ['days','grain','limit','offset','search','stock'] },
  { m: 'GET', from: '/wishlist/admin/export', row: 'commerce wishlist.ts:184', to: '/api/v2/commerce/wishlist/export', qs: ['days','grain','limit','offset','search','stock'] }, // download
  { m: 'GET', from: '/wishlist/admin/summary', row: 'commerce wishlist.ts:133', to: '/api/v2/commerce/wishlist/summary' },
];

/**
 * The calls the two screens make straight to v2 (no legacy path ever existed for them): the AI proposals
 * of the Reviews app, each one a PROPOSAL a person reads and publishes (`products/reviews.md` section 3).
 *   suggestAnswer   POST /moderation/questions/{id}/suggest  (content.manage) a draft answer from the product's own content
 *   summaryOf       GET  /moderation/summaries               (content.read)   the product's summary in any status, or null
 *   proposeSummary  POST /moderation/summaries               (content.manage) a new proposal; it takes the live one off until published
 *   setSummary      POST /moderation/summaries/{id}/status   (content.manage) publish or withdraw
 *   orderReviewLink POST /requests/link                      (content.manage) an order's personal review link (GT-1066):
 *                   its one review request, made now with the store's rules when it has none; a page path
 *                   (`/review/{token}`, lib/storefront.ts sitePageLink makes it absolute) or an absolute link
 */
export interface ReviewSummary {
  id: string;
  target_kind: 'product' | 'subject' | 'store';
  item?: string | null;
  language: string;
  summary: string;
  pros: string[];
  cons: string[];
  review_count: number;
  status: 'proposed' | 'published' | 'withdrawn';
  model?: string | null;
}

const RV = '/api/v2/reviews';
async function reviewsCall<T>(method: string, path: string, opts: Parameters<typeof v2call>[2] = {}): Promise<T> {
  if (!V2_ENABLED) backendGap(`${method} ${path} (this build is not on the v2 API)`);
  return v2call<T>(method, path, opts);
}

export const reviewsV2 = {
  suggestAnswer: async (questionId: string): Promise<string> => {
    const d = await reviewsCall<any>('POST', `${RV}/moderation/questions/${encodeURIComponent(questionId)}/suggest`, { data: {} });
    return String(d?.suggestion ?? '');
  },
  summaryOf: async (productId: string): Promise<ReviewSummary | null> => {
    const d = await reviewsCall<any>('GET', `${RV}/moderation/summaries`, { params: { kind: 'product', product_id: productId } });
    return d && typeof d === 'object' && d.id ? (d as ReviewSummary) : null;
  },
  proposeSummary: async (productId: string): Promise<ReviewSummary> =>
    reviewsCall<ReviewSummary>('POST', `${RV}/moderation/summaries`, { data: { kind: 'product', product_id: productId } }),
  setSummary: async (id: string, status: 'published' | 'withdrawn'): Promise<ReviewSummary> =>
    reviewsCall<ReviewSummary>('POST', `${RV}/moderation/summaries/${encodeURIComponent(id)}/status`, { data: { status } }),
  orderReviewLink: async (orderId: string): Promise<string> => {
    const d = await reviewsCall<any>('POST', `${RV}/requests/link`, { data: { order_id: orderId } });
    return String(d?.url ?? '');
  },
};

/** The message of a failed call, whichever envelope it came back in. */
export const reviewsError = (e: any, fallback: string): string =>
  e?.response?.data?.message || e?.response?.data?.error?.message || e?.message || fallback;
