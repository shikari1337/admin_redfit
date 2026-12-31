export type ChannelRef = {
  id: string; platform_code: string; display_name?: string; is_active: boolean;
  config?: { custom?: boolean; native?: boolean; file_based?: boolean; file_channel?: { file_based?: boolean } };
};

export function channelLink(path: string, id?: string) {
  return id && /^\/channels(?:\/|$)/.test(path) ? path + '?channel=' + encodeURIComponent(id) : path;
}

export function channelKind(code: string, config?: ChannelRef['config'], schema?: ChannelRef['config']): 'Store' | 'File' | 'Catalog' | 'Marketplace' {
  if (['online_store', 'offline', 'books'].includes(code)) return 'Store';
  if (['tata_1mg', 'healthmug', 'custom'].includes(code) || config?.custom || config?.file_based || schema?.file_based || schema?.file_channel?.file_based) return 'File';
  if (config?.native || schema?.native) return 'Store';
  if (['facebook_catalog','whatsapp_catalog','google_shopping'].includes(code)) return 'Catalog';
  return 'Marketplace';
}

export function selectedAccount(rows: ChannelRef[], requested: string | null) {
  if (requested) return rows.some(c => c.id === requested) ? requested : '';
  return rows.length === 1 ? rows[0].id : '';
}

export function matchesChannel(query: string, ...names: (string | undefined)[]) {
  const key = (s: string) => s.toLowerCase().replace(/[\s_.-]/g,'');
  return names.some(n => key(n ?? '').includes(key(query)));
}

export function setupError(name: string, buffer: unknown, accounts: ChannelRef[], editId?: string) {
  if (!name.trim()) return 'Enter a channel name.';
  if (accounts.some(c => c.id !== editId && (c.display_name || c.platform_code).trim().toLowerCase() === name.trim().toLowerCase()))
    return 'Choose a unique name so staff can identify the account.';
  if (!/^\d+$/.test(String(buffer)) || Number(buffer) > 100)
    return 'Enter a whole stock buffer from 0 to 100%.';
  return '';
}

/** Words the order record keeps for itself, so no detail may take them as its key. */
const RESERVED_DETAIL_KEYS = ['external_stock', 'confirmed', 'answers', 'answer_log', 'label_by', 'manifest_by', 'invoice_by', 'carrier_code'];

/** A new channel detail's key, made once from its label: `^[a-z][a-z0-9_]{0,31}$`, unused and not reserved. */
export function detailKey(label: string, taken: string[]) {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^[^a-z]+/, '').slice(0, 32).replace(/_+$/, '') || 'detail';
  let key = base;
  for (let n = 2; taken.includes(key) || RESERVED_DETAIL_KEYS.includes(key); n++) {
    key = base.slice(0, 31 - String(n).length) + '_' + n;
  }
  return key;
}

export type CapMode = 'none' | 'units' | 'pct';
export function stockLimit(mode: CapMode, input: string) {
  if (mode === 'none') return { active: false, cap_units: null, cap_pct: null };
  const value = Number(input);
  if (mode === 'units' && /^[0-9]+$/.test(input) && value <= 10_000_000)
    return { active: true, cap_units: value, cap_pct: null };
  if (mode === 'pct' && /^[0-9]+([.][0-9]{1,2})?$/.test(input) && value <= 100)
    return { active: true, cap_units: null, cap_pct: value };
  return null;
}

/** CSV files that each carry the same header row, read as one: the header once, then every part's rows. */
export function joinCsvParts(parts: string[]) {
  return parts.map((part, i) => {
    const rows = i ? part.slice(part.indexOf('\n') + 1) : part;
    return rows && !rows.endsWith('\n') ? rows + '\r\n' : rows;
  }).join('');
}

/**
 * The settings fields as the server ordered them, one run per group, so each run gets one heading. A field with no group
 * is kept, in a run with no heading.
 */
export function groupRuns<T extends { group?: string | null; group_label?: string | null }>(fields: T[]) {
  const runs: Array<{ group: string; label: string; fields: T[] }> = [];
  for (const f of fields) {
    const group = f.group ?? '';
    const last = runs[runs.length - 1];
    if (last && last.group === group) last.fields.push(f);
    else runs.push({ group, label: group ? f.group_label ?? '' : '', fields: [f] });
  }
  return runs;
}
