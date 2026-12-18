import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { payload } from '@/lib/unwrap';

export interface Home {
  id: string;
  warehouse_name?: string;
  rack_code?: string;
  backup_code?: string;
  zone_code?: string;
  picked_rack?: string;
  quarantine?: boolean;
}

export function Restock({ home, held }: { home?: Home; held?: boolean }) {
  if (home?.quarantine) return <div className="return-hold"><strong>Quarantine all units</strong> · Keep off sale</div>;
  if (!home?.rack_code) return <div className="return-hold">Hold separately · Ask the stock manager to confirm the rack</div>;
  return <div className={held ? 'return-hold' : 'return-location'}>
    <strong>{held ? 'Only after resale approval' : 'Good units'} → {home.warehouse_name} · Rack {home.rack_code}</strong>
    {home.zone_code && <> · Zone {home.zone_code}</>}
    {home.backup_code && <> · Backup {home.backup_code}</>}
    {home.picked_rack && home.picked_rack !== home.rack_code && <> · Previously picked from {home.picked_rack}</>}
    <div>Damaged units → Keep separate</div>
  </div>;
}

export function useRestock(kind: 'rto' | 'customer', receiptId?: string) {
  const [homes, setHomes] = useState<Home[]>([]);
  useEffect(() => {
    setHomes([]);
    if (!receiptId) return;
    let live = true;
    api.get('/wms/returns/' + kind + '/' + encodeURIComponent(receiptId) + '/restock')
      .then(r => { if (live) setHomes(payload<{ rows: Home[] }>(r)?.rows ?? []); })
      .catch(() => { if (live) setHomes([]); });
    return () => { live = false; };
  }, [kind, receiptId]);
  return homes;
}
