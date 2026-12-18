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
