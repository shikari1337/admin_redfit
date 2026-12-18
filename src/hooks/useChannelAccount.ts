import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { channelsAPI } from '../services/api';
import { selectedAccount, type ChannelRef } from '../lib/channelDesk';

/** Selection belongs to the route. A stale link must never fall through to another store account. */
export function useChannelAccount() {
  const [params, setParams] = useSearchParams();
  const [connections, setConnections] = useState<ChannelRef[]>([]);
  const [pending, setPending] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let ignore = false;
    setPending(true); setFailed(false);
    channelsAPI.getConnections(true).then(rows => {
      if (!ignore) setConnections(rows);
    }).catch(() => { if (!ignore) setFailed(true); })
      .finally(() => { if (!ignore) setPending(false); });
    return () => { ignore = true; };
  }, [attempt]);
  const requested = params.get('channel');
  const channelId = selectedAccount(connections, requested);
  const setChannelId = (id: string) => {
    const next = new URLSearchParams(params);
    if (id) next.set('channel', id); else next.delete('channel');
    setParams(next);
  };
  return {
    connections, channelId, setChannelId, pending,
    selected: connections.find(c => c.id === channelId),
    issue: failed ? 'Could not load the channel list.' : !pending && requested && !channelId
      ? 'This account is unavailable in this store. Choose a channel.' : '',
    retry: () => retry(n => n + 1),
  };
}
