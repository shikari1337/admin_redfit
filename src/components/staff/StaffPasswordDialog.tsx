import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Loader2, LockKeyhole, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog';
import InfoTip from '../common/InfoTip';
import { staffAPI } from '../../services/api';
import { errCode, errText, passwordErr, routeMissing } from './staffWords';

/**
 * A staff member's password (USERS-1 D1 and STAFF-SETUP-1 D3).
 *
 * On open it asks the server what is possible (`GET /staff/{id}/password`, contract 3): the e-mailed reset link
 * (DEC-109, as before) and, only for an account owner and a member whose sign-in is this organisation's own mailbox
 * (DEC-132), setting a new password now. The server checks every rule again on the write. A server without that read
 * (the `routeMissing` answer) gets exactly the old dialog: the link only.
 *
 * The typed password lives only in this panel's state, is emptied as soon as the call returns (either way), is never
 * logged, and goes with the panel when it closes.
 */
type Options = { link: { allowed: boolean; reason: string | null }; set: { allowed: boolean; reason: string | null } };
type Note = { tone: 'ok' | 'warn' | 'bad'; text: string };

const noteClass = (tone: Note['tone']) => (tone === 'ok'
  ? 'text-green-800 bg-green-50 border-green-200'
  : tone === 'warn' ? 'text-amber-900 bg-amber-50 border-amber-200' : 'text-red-700 bg-red-50 border-red-200');

/** Words for a finished set: the server's `detail`, then that their sessions ended. */
function setWords(r: { detail?: string; sessions_ended?: number; told?: boolean }): string {
  const n = Number(r?.sessions_ended ?? 0);
  const ended = n > 0
    ? `They were signed out everywhere (${n} ${n === 1 ? 'session' : 'sessions'} ended).`
    : 'They had no open sessions to end.';
  const told = r?.told === false ? ' The e-mail telling them about it could not be sent.' : '';
  return `${r?.detail || 'New password set.'} ${ended}${told}`;
}

export const StaffPasswordPanel: React.FC<{ member: any }> = ({ member }) => {
  const id: string = member?._id || member?.id;
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const [opts, setOpts] = useState<Options | null>(null);
  const [busy, setBusy] = useState<'link' | 'set' | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [linkSent, setLinkSent] = useState(false);
  const [passwordSet, setPasswordSet] = useState(false);
  const [setting, setSetting] = useState(false);
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [fieldErr, setFieldErr] = useState('');

  useEffect(() => {
    let alive = true;
    staffAPI.passwordOptions(id)
      .then((o) => {
        if (!alive) return;
        if (o && typeof o === 'object' && o.link && o.set) { setOpts(o); setState('ready'); } else setState('missing');
      })
      .catch((e) => {
        if (!alive) return;
        if (routeMissing(e)) { setState('missing'); return; }
        setState('error');
        setNote({ tone: 'bad', text: errText(e, 'Could not check the password choices.') });
      });
    return () => { alive = false; };
  }, [id]);

  // The link: offered as before when the read is missing or failed, and whenever the read allows it.
  const linkOffered = state === 'missing' || state === 'error' || (state === 'ready' && !!opts?.link.allowed);
  const setOffered = state === 'ready' && !!opts?.set.allowed;

  const sendLink = async () => {
    setBusy('link'); setNote(null);
    try {
      const r = await staffAPI.sendPasswordReset(id);
      const sent = r?.sent !== false;
      setNote({
        tone: sent ? 'ok' : 'warn',
        text: r?.detail || (sent ? `Reset link sent${r?.to ? ` to ${r.to}` : ''}.` : 'The reset link was not sent.'),
      });
      if (sent) setLinkSent(true);
    } catch (e: any) {
      setNote({ tone: 'bad', text: passwordErr(e, 'Could not send the reset link.') });
    } finally { setBusy(null); }
  };

  const setNow = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (password.length < 8) { setFieldErr('A password needs at least 8 characters.'); return; }
    const typed = password;
    setBusy('set'); setNote(null); setFieldErr('');
    try {
      const r = await staffAPI.setPassword(id, typed);
      setPasswordSet(true); setSetting(false);
      setNote({ tone: 'ok', text: setWords(r) });
    } catch (e: any) {
      const code = errCode(e);
      const data = e?.response?.data;
      const onField = data?.details?.field === 'password'
        || (Array.isArray(data?.errors) && data.errors.some((x: any) => x?.field === 'password'));
      if (routeMissing(e)) {
        setOpts((o) => (o ? { ...o, set: { allowed: false, reason: 'Not available yet on this server.' } } : o));
        setSetting(false);
        setNote({ tone: 'warn', text: 'Setting a password is not available yet on this server. Send the reset link instead.' });
      } else if (code === 'identity.password_refused' || onField) {
        setFieldErr(errText(e, 'That password was refused. Try another.'));
      } else if (code === 'identity.password_not_settable') {
        const why = errText(e, 'A password cannot be set for this person here.');
        setOpts((o) => (o ? { ...o, set: { allowed: false, reason: why } } : o));
        setSetting(false);
        setNote({ tone: 'warn', text: why });
      } else {
        setNote({ tone: 'bad', text: errText(e, 'The password was not set.') });
      }
    } finally {
      // Never kept after the call, whatever the answer.
      setPassword(''); setShow(false); setBusy(null);
    }
  };

  if (state === 'loading') {
    return (
      <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Checking what is possible for this person...
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {linkOffered && !linkSent && (
        <div className="space-y-2 rounded-md border p-3">
          <div className="text-sm font-medium">E-mail them a reset link</div>
          <Button type="button" size="sm" onClick={sendLink} disabled={!!busy} className="gap-2">
            {busy === 'link' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            Send the link
          </Button>
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            How the link works
            <InfoTip text="The link goes to the e-mail they sign in with. It works once and then expires. Someone who signs in with a Growcord Mail mailbox can also get a new password from their mail admin in Growcord Mail. Nobody can see another person's password here." />
          </p>
        </div>
      )}
      {state === 'ready' && !opts?.link.allowed && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {opts?.link.reason || 'A reset link cannot be sent for this person.'}
        </p>
      )}

      {setOffered && !passwordSet && (
        <div className="space-y-2 rounded-md border p-3">
          <div className="flex items-center gap-1 text-sm font-medium">
            Set a new password now
            <InfoTip text="For someone who works without opening their mailbox. Their sign-in e-mail is this organisation's own mailbox, so you may set it. They are signed out everywhere and told at their address that you set a new password. The password is not shown again or kept here." />
          </div>
          {!setting ? (
            <Button type="button" size="sm" variant="outline" className="gap-2" disabled={!!busy}
              onClick={() => { setSetting(true); setNote(null); setFieldErr(''); }}>
              <KeyRound className="h-3.5 w-3.5" /> Set a password
            </Button>
          ) : (
            <form onSubmit={setNow} className="space-y-2">
              {/* A password manager files any save under the staff member, never the viewer's own login. */}
              <input type="text" name="username" autoComplete="username" value={member?.email ?? ''} readOnly hidden />
              <Label htmlFor="staff-new-password">New password</Label>
              <div className="relative">
                <Input
                  id="staff-new-password"
                  type={show ? 'text' : 'password'}
                  value={password}
                  onChange={(ev) => { setPassword(ev.target.value); if (fieldErr) setFieldErr(''); }}
                  placeholder="At least 8 characters"
                  autoComplete="new-password"
                  className="pr-10"
                  aria-invalid={!!fieldErr}
                  aria-describedby={fieldErr ? 'staff-new-password-error' : undefined}
                  autoFocus
                />
                <button
                  type="button"
                  onClick={() => setShow((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  aria-label={show ? 'Hide password' : 'Show password'}
                >
                  {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {fieldErr && <p id="staff-new-password-error" className="text-sm text-red-700">{fieldErr}</p>}
              <div className="flex justify-end gap-2">
                <Button type="button" size="sm" variant="outline"
                  onClick={() => { setSetting(false); setPassword(''); setShow(false); setFieldErr(''); }}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={!!busy || password.length < 8} className="gap-2">
                  {busy === 'set' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Set password
                </Button>
              </div>
            </form>
          )}
        </div>
      )}
      {state === 'ready' && !opts?.set.allowed && !passwordSet && (
        <p className="flex items-center gap-1 text-xs text-muted-foreground">
          Setting a password here is not open for this person
          <InfoTip text={opts?.set.reason || 'Only the account owner can set a password, and only for a sign-in on this organisation\'s own mailbox.'} />
        </p>
      )}

      {note && <div className={`rounded border px-3 py-2 text-sm ${noteClass(note.tone)}`}>{note.text}</div>}
    </div>
  );
};

/** The password dialog of a row and of the details panel; the edit dialog shows the same panel in its Password part. */
const StaffPasswordDialog: React.FC<{ member: any; onClose: () => void }> = ({ member, onClose }) => (
  <Dialog open onOpenChange={(open: boolean) => { if (!open) onClose(); }}>
    <DialogContent className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <LockKeyhole className="h-5 w-5" /> Reset password
        </DialogTitle>
        <DialogDescription>
          {member?.name || member?.email}{member?.name && member?.email ? ` (${member.email})` : ''}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-3 pt-1">
        <StaffPasswordPanel member={member} />
        <div className="flex justify-end">
          <Button variant="outline" onClick={onClose}>Close</Button>
        </div>
      </div>
    </DialogContent>
  </Dialog>
);

export default StaffPasswordDialog;
