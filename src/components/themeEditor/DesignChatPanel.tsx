import React, { useState } from 'react';
import { Loader2, Send, Sparkles, X } from 'lucide-react';
import { themeEngineAPI, type DesignTurn } from '../../services/themeEngine';

/**
 * Grow AI design chat (LAUNCH-0 L7): the seller asks in words; the server checks every edit the model
 * proposes and saves the good ones to the theme's DRAFT (never the live theme). The panel shows what changed
 * and what was left out, in the server's own words, then the customiser reloads the draft into the preview.
 * It is closed while the editor holds unsaved changes, so the chat never overwrites them.
 */
interface Props {
  themeId: string;
  /** The editor has changes not yet saved: the chat waits. */
  busy: boolean;
  onApplied: () => void;
  onClose: () => void;
}

interface Line { from: 'you' | 'grow'; text: string; items?: string[]; note?: string[] }

const errorText = (e: any): string => e?.response?.data?.message || e?.message || 'The design chat could not answer. Try again in a minute.';

const DesignChatPanel: React.FC<Props> = ({ themeId, busy, onApplied, onClose }) => {
  const [message, setMessage] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [sending, setSending] = useState(false);

  const send = async () => {
    const m = message.trim();
    if (!m || sending || busy) return;
    setSending(true);
    setLines((l) => [...l, { from: 'you', text: m }]);
    setMessage('');
    try {
      const t: DesignTurn = await themeEngineAPI.designChat(themeId, m);
      if (t.outcome === 'refused') {
        setLines((l) => [...l, { from: 'grow', text: t.refusal || 'I can only change how your store looks.' }]);
      } else if (t.outcome === 'applied') {
        setLines((l) => [...l, { from: 'grow', text: 'Done. Check the preview, then Publish when you are happy.', items: t.done, note: t.left_out }]);
        onApplied();
      } else {
        setLines((l) => [...l, { from: 'grow', text: 'I could not make that change. Try saying it another way.', note: t.left_out }]);
      }
    } catch (e) {
      setLines((l) => [...l, { from: 'grow', text: errorText(e) }]);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex h-full w-80 shrink-0 flex-col border-l border-gray-200 bg-white">
      <div className="flex items-center justify-between border-b border-gray-200 px-3 py-2">
        <span className="flex items-center gap-1.5 text-sm font-semibold text-gray-900"><Sparkles className="h-4 w-4 text-indigo-600" /> Grow AI design</span>
        <button onClick={onClose} className="rounded p-1 hover:bg-gray-100" title="Close"><X className="h-4 w-4" /></button>
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto p-3 text-sm">
        {lines.length === 0 && (
          <div className="space-y-2 text-gray-500">
            <p>Tell me how your store should look. For example: make the buttons orange, use a bigger font for headings, put the reviews above the newsletter. I change only the draft; you publish it.</p>
            <p className="text-xs">What you type here and the text already on your theme are sent to the AI. Phone numbers and e-mail addresses are hidden from it; your store's own phone and e-mail are filled in by us.</p>
          </div>
        )}
        {lines.map((l, i) => (
          <div key={i} className={l.from === 'you' ? 'ml-6 rounded-lg bg-indigo-50 px-3 py-2 text-gray-900' : 'mr-6 rounded-lg bg-gray-50 px-3 py-2 text-gray-800'}>
            <p>{l.text}</p>
            {l.items && l.items.length > 0 && <ul className="mt-1 list-inside list-disc text-xs text-gray-600">{l.items.map((x, j) => <li key={j}>{x}</li>)}</ul>}
            {l.note && l.note.length > 0 && <ul className="mt-1 list-inside list-disc text-xs text-amber-700">{l.note.map((x, j) => <li key={j}>{x}</li>)}</ul>}
          </div>
        ))}
      </div>
      <div className="border-t border-gray-200 p-2">
        {busy && <p className="mb-1 text-xs text-amber-700">Saving your changes first. The chat waits until they are saved.</p>}
        <div className="flex items-end gap-2">
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value.slice(0, 1000))}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }}
            rows={2}
            placeholder="Describe a change"
            className="flex-1 resize-none rounded-lg border border-gray-300 px-2 py-1.5 text-sm"
          />
          <button onClick={() => void send()} disabled={sending || busy || !message.trim()} className="rounded-lg bg-indigo-600 p-2 text-white disabled:opacity-50" title="Send">
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </div>
  );
};

export default DesignChatPanel;
