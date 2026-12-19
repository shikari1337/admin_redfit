import React, { useState } from 'react';
import { ChartCard, TwinTable, Unavailable } from '@/components/panelAnalytics/Kit';
import { ErrorNote, Loading, useLoad } from '@/pages/panels/erp/shared';
import { formatDateTime } from '@/utils/date';
import { codeLabel } from '@/lib/v2/appSettings';
import { getAppErrors, type AppErrorGroup } from '@/lib/v2/appGrowth';

/**
 * APP HEALTH (owner, 7 Dec 2026: "make sure app have proper reporting, crash analytics"): the
 * crashes and errors the app reported, grouped by fault, most reports first. The app has sent
 * these to the store's own collector since its first build, and no screen showed them. Every
 * figure is the server's (`GET /api/v2/insights/app/errors?days`, `settings.manage`); this
 * screen only puts the kinds into words and counts the groups.
 *
 * A report holds nothing about a customer: the kind, what happened in plain words, the screen's
 * route pattern, the app version and the time. From app 1.2.1 on a stopped app's line ends with
 * where in the program it happened ("at 1c_2b1b,... arm64 ff71_2607"); the app repo's
 * `tool/crash_where.sh` turns that into a file and a line.
 */

const KIND_WORDS: Record<string, string> = {
  crash: 'The app stopped',
  anr: 'The app did not respond',
  render: 'Part of a screen did not show',
  network: 'Internet or a file',
  error: 'An error',
  other: 'Other',
};
/** The kinds a customer felt, counted in the card's summary line. */
const FELT = new Set(['crash', 'anr', 'render']);
const RANGES = [7, 30, 90];

const kindWords = (k: unknown) => KIND_WORDS[String(k)] ?? codeLabel(String(k));
const list = (v: unknown) => (Array.isArray(v) && v.length ? v.join(', ') : '');

const AppHealth: React.FC = () => {
  const [days, setDays] = useState<number>(RANGES[0]);
  const health = useLoad(() => getAppErrors(days), [days]);
  const groups: AppErrorGroup[] = health.data?.groups ?? [];
  // The range the figures on the card are for: the server's own answer. While another range is
  // being read the card still holds the earlier one, so the words follow the figures, not the
  // select, and the card is dimmed until the new answer arrives.
  const shown = health.data?.days ?? days;
  const felt = groups.filter((g) => FELT.has(g.error_kind));
  const feltReports = felt.reduce((n, g) => n + g.reports, 0);
  const summary = health.data
    ? groups.length === 0
      ? `No report from the app in the last ${shown} days.`
      : felt.length === 0
        ? `No crash or freeze reported in the last ${shown} days; ${groups.length.toLocaleString('en-IN')} other ${groups.length === 1 ? 'kind of problem' : 'kinds of problem'}.`
        : `${felt.length.toLocaleString('en-IN')} ${felt.length === 1 ? 'kind of crash or freeze' : 'kinds of crash or freeze'}, reported ${feltReports.toLocaleString('en-IN')} ${feltReports === 1 ? 'time' : 'times'} in the last ${shown} days. A phone reports one kind of problem once each time the app is opened, so this counts openings that met the problem, not every time it happened.`
    : 'Crashes, freezes and errors the app reported. Nothing about a customer is in a report.';

  return (
    <ChartCard
      title="App health"
      sub={summary}
      testId="app-health"
      dim={health.loading && !!health.data}
      action={(
        <label className="flex items-center gap-2 text-xs text-gray-600">
          <span>Last</span>
          <select
            className="rounded-md border border-gray-200 bg-white px-2 py-1 text-xs text-gray-800"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            aria-label="How many days of reports to show"
          >
            {RANGES.map((d) => <option key={d} value={d}>{d} days</option>)}
          </select>
        </label>
      )}
    >
      {health.loading && !health.data ? <Loading label="Reading the app's reports" /> : health.error ? (
        <ErrorNote error={health.error} what="App health" onRetry={() => void health.reload()} />
      ) : groups.length === 0 ? (
        <Unavailable>The app sent no crash or error report in these days.</Unavailable>
      ) : (
        <TwinTable
          columns={[
            { key: 'error_kind', label: 'What kind', format: kindWords },
            {
              key: 'message',
              label: 'What happened',
              align: 'left',
              // The kit's cells never wrap; a long line here would push the other columns off the card.
              format: (v) => <span className="block w-80 whitespace-normal break-words">{v || 'not given'}</span>,
            },
            { key: 'screens', label: 'Where in the app', align: 'left', format: list },
            { key: 'app_versions', label: 'App versions', align: 'left', format: list },
            { key: 'platforms', label: 'Phones', align: 'left', format: (v) => (Array.isArray(v) ? v.map((x) => codeLabel(String(x))).join(', ') : '') },
            { key: 'reports', label: 'Reports', format: (v) => Number(v).toLocaleString('en-IN') },
            { key: 'first_seen', label: 'First seen', format: (v) => formatDateTime(v, '') },
            { key: 'last_seen', label: 'Last seen', format: (v) => formatDateTime(v, '') },
          ]}
          rows={groups}
          empty="No report in these days."
          maxHeight={420}
          testId="app-health-table"
        />
      )}
    </ChartCard>
  );
};

export default AppHealth;
