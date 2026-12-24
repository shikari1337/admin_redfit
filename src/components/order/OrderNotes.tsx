import React, { useState } from 'react';
import { FaPaperPlane } from 'react-icons/fa';
import { formatDate } from '../../utils/date';

interface NoteEntry {
  text: string;
  created_at?: string | Date;
  createdAt?: string | Date;
  /** Written on every note the server saves since TICKET-DESK-24; older notes carry the e-mail only. */
  author_name?: string;
  authorName?: string;
  author_email?: string;
  authorEmail?: string;
  /** `follow_up` on the Ship list's "Followed up" mark; absent on a plain note. */
  kind?: string;
}

interface OrderNotesProps {
  notes: NoteEntry[];
  /** Saves a note. A host that returns false keeps the typed words (the save failed and the host says why). */
  onAdd: (text: string) => Promise<boolean | void> | boolean | void;
  saving: boolean;
  /** Who wrote a note, as this screen names people (the Growcord Ship list: first name only). Default: the e-mail. */
  authorOf?: (note: NoteEntry) => string | null;
  /** Set when this person may not add a note: the box stays, turned off, with this reason under it. */
  blockedReason?: string | null;
  /** The heading; null leaves it out (a dialog that has its own). */
  title?: string | null;
}

const OrderNotes: React.FC<OrderNotesProps> = ({ notes, onAdd, saving, authorOf, blockedReason, title = 'Order notes' }) => {
  const [draft, setDraft] = useState('');
  const blocked = !!blockedReason;

  const handleAdd = async () => {
    if (blocked || saving || !draft.trim()) return;
    const ok = await onAdd(draft.trim());
    if (ok !== false) setDraft('');
  };

  const sorted = [...(notes || [])].sort((a, b) => {
    const da = new Date(a.created_at ?? a.createdAt ?? 0).getTime();
    const db = new Date(b.created_at ?? b.createdAt ?? 0).getTime();
    return db - da;
  });

  return (
    <div className="p-4">
      {title && <h2 className="mb-2.5 text-sm font-semibold text-slate-700">{title}</h2>}

      <div className="mb-3 space-y-2">
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) handleAdd(); }}
          disabled={blocked}
          className="min-h-[52px] w-full rounded-md border border-slate-200 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400 disabled:opacity-60"
          placeholder="Add an internal note… (⌘/Ctrl + Enter to send)"
        />
        <button
          onClick={handleAdd}
          disabled={blocked || saving || !draft.trim()}
          className="flex items-center gap-2 rounded bg-slate-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
        >
          <FaPaperPlane size={12} />
          {saving ? 'Saving…' : 'Add'}
        </button>
        {blockedReason && <p className="text-xs text-slate-500">{blockedReason}</p>}
      </div>

      {sorted.length === 0 ? (
        <p className="text-sm text-slate-400">No notes yet.</p>
      ) : (
        <div className="space-y-2 max-h-80 overflow-y-auto">
          {sorted.map((n, i) => (
            <div key={i} className="border-l-2 border-gray-200 pl-3 py-0.5">
              <p className="text-sm text-gray-700 whitespace-pre-wrap">{n.text}</p>
              <p className="text-xs text-gray-400 mt-0.5 tabular-nums">
                {(authorOf ? authorOf(n) : (n.author_email || n.authorEmail)) || 'System'}, {formatDate(n.created_at ?? n.createdAt, 'MMM dd, yyyy HH:mm', '')}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default OrderNotes;
