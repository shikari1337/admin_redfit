/**
 * The dashboard's narrowing funnel (moved out of OverviewTab for DASH-2JAN, so the shopper and the shipping funnel
 * share one): one hue, each step's bar against the first step, and its share of the step before.
 */
import React from 'react';
import { SERIES } from '../panelAnalytics/vizTheme';

/** A bar's track: a light tint of the bar's own hue, never a grey ground. */
export const trackOf = (hue: string) => `color-mix(in oklab, ${hue} 12%, var(--surface))`;

export const FunnelBars: React.FC<{
  steps: Array<[string, string]>;
  values: Record<string, number>;
  note?: string;
}> = ({ steps, values, note = 'The percentage is each step against the step before it.' }) => (
  <div className="space-y-2">
    {steps.map(([key, label], i) => {
      const val = Number(values[key] ?? 0);
      const base = Number(values[steps[0][0]] ?? 0);
      const prev = i > 0 ? Number(values[steps[i - 1][0]] ?? 0) : val;
      const widthPct = base > 0 ? Math.max(1.5, (val / base) * 100) : 0;
      return (
        <div key={key} className="grid grid-cols-[minmax(0,9.5rem)_1fr_auto] items-center gap-3 text-sm">
          <div className="truncate text-right text-gray-600">{label}</div>
          <div className="relative h-6 rounded" style={{ background: trackOf(SERIES[0]) }}>
            <div className="h-6 rounded" style={{ width: `${Math.min(100, widthPct)}%`, background: SERIES[0] }} />
          </div>
          <div className="w-28 text-right">
            <span className="font-medium tabular-nums text-gray-900">{val.toLocaleString('en-IN')}</span>
            <span className="ml-1.5 text-xs tabular-nums text-gray-400">
              {i > 0 && prev > 0 ? `${Math.round((val / prev) * 100)}%` : ''}
            </span>
          </div>
        </div>
      );
    })}
    <p className="pt-1 text-xs text-gray-400">{note}</p>
  </div>
);
