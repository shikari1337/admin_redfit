/** Match exact parent-product codes only. A variant must never silently hide its siblings. */
export function matchProductSkus(input: string, catalogue: { sku: string; _id: string }[]) {
  const byCode = new Map<string, string>();
  for (const product of catalogue) {
    const code = product.sku.trim();
    if (!code || !product._id) continue;
    if (byCode.has(code) && byCode.get(code) !== product._id) byCode.set(code, '');
    else byCode.set(code, product._id);
  }
  const codes = input.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const unique = new Set(codes);
  const ids = new Set<string>();
  const unresolved: string[] = [];
  for (const code of unique) {
    const id = byCode.get(code);
    if (id) ids.add(id);
    else unresolved.push(code);
  }
  return { ids, unresolved, repeats: codes.length - unique.size };
}
