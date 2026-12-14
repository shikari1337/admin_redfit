import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Button } from '@/components/ui/button';
import InfoTip from '../common/InfoTip';
import { staffAPI } from '../../services/api';
import { errText } from './staffWords';

/**
 * WHICH SALES CHANNELS a staff member works in (STAFF-SETUP-1 G2). The list is the server's own
 * (`GET /staff/channels`, identity `channel_meta`), never typed here. **Ticking nothing means every channel**, the
 * default, said on screen, as the warehouse area picker beside it does.
 */
export interface ChannelDef { code: string; label: string; description?: string; tone?: string; sellable?: boolean }

let cache: ChannelDef[] | null = null;
let inflight: Promise<ChannelDef[]> | null = null;

/**
 * The channel list, read once per session and only when something on screen needs it (`enabled`): the page asks
 * when a member with channels is open, the picker when it is shown.
 */
export function useStaffChannels(enabled = true) {
  const [list, setList] = useState<ChannelDef[] | null>(cache);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!enabled) return;
    if (cache) { setList(cache); return; }
    let alive = true;
    inflight = inflight ?? staffAPI.channels().then((c) => { cache = c; return c; }).finally(() => { inflight = null; });
    inflight
      .then((c) => { if (alive) setList(c); })
      .catch((e) => { if (alive) setError(errText(e, 'Could not read the sales channels.')); });
    return () => { alive = false; };
  }, [enabled]);
  return { channels: list, error };
}

/** A channel code in words: the server's label, else the code made readable. */
export function channelLabel(channels: ChannelDef[] | null, code: string): string {
  return channels?.find((c) => c.code === code)?.label ?? code.replace(/[_-]+/g, ' ');
}

const ChannelPicker: React.FC<{
  value: string[];
  onChange: (next: string[]) => void;
}> = ({ value, onChange }) => {
  const { channels, error } = useStaffChannels();
  const every = value.length === 0;
  const toggle = (code: string) =>
    onChange(value.includes(code) ? value.filter((c) => c !== code) : [...value, code]);
  // A code the member holds that the list no longer names stays shown, so a save never drops it unseen.
  const unknown = value.filter((c) => !(channels ?? []).some((x) => x.code === c));

  return (
    <div className="space-y-2">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {every ? <strong>Nothing ticked: every sales channel.</strong> : 'Ticked channels only.'}
        </p>
        {!every && (
          <Button type="button" variant="outline" size="sm" className="h-7 shrink-0 text-xs" onClick={() => onChange([])}>
            Allow every channel
          </Button>
        )}
      </div>
      {error && (
        <p className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {error} What is ticked now stays as it is.
        </p>
      )}
      {!channels && !error && (
        <div className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Reading the sales channels...
        </div>
      )}
      {(channels?.length || unknown.length) ? (
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {(channels ?? []).map((c) => (
            <label
              key={c.code}
              className={`flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm transition-colors ${
                value.includes(c.code) ? 'border-primary/50 bg-primary/5' : 'bg-white hover:border-primary/30'
              }`}
            >
              <Checkbox checked={value.includes(c.code)} onCheckedChange={() => toggle(c.code)} className="h-4 w-4" />
              <span className="min-w-0 flex-1">{c.label}</span>
              {c.description && <InfoTip text={c.description} />}
            </label>
          ))}
          {unknown.map((code) => (
            <label key={code} className="flex cursor-pointer items-center gap-2 rounded-md border border-primary/50 bg-primary/5 px-3 py-2 text-sm">
              <Checkbox checked onCheckedChange={() => toggle(code)} className="h-4 w-4" />
              <span className="min-w-0 flex-1">{channelLabel(channels, code)}</span>
            </label>
          ))}
        </div>
      ) : null}
    </div>
  );
};

export default ChannelPicker;
