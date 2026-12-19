interface StockRow { stock?: number | null }
interface Product extends StockRow {
  productType?: string
  product_type?: string
  variations?: StockRow[]
}

// The same source must feed both the input and the changed-only comparison.
export function singleStock(product?: Product): number | undefined {
  if (!product) return undefined
  const type = product.productType || product.product_type
  const rows = product.variations ?? []
  if (type === 'variation' || rows.length > 1) return undefined
  const stock = rows.length === 1 ? rows[0].stock : product.stock
  return typeof stock === 'number' && Number.isFinite(stock) ? stock : undefined
}

export function stockChange(type: string, current?: number, loaded?: number): number | undefined {
  if (type !== 'single' || current == null || !Number.isFinite(current)) return undefined
  const target = Math.max(0, Math.floor(current))
  return target === loaded ? undefined : target
}
