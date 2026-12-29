'use client';
import { useEffect, useState } from 'react';
import { useFormStatus } from 'react-dom';
import {
  setCreditLimit, setEventHidden, setTokenLimit, resetTrial, setAdminRole, setGroupRole, revokeAdminSessions, createScimToken, revokeScimToken,
  runSync, verifyChain, type ActionState,
} from '@/app/actions';
import { unanswered, useAttempt, useSheetAttempt } from './attempt';
import { newData } from './KeepFresh';
import { SubmitButton } from './SubmitButton';
import { Sheet } from './Sheet';
import { IconCheck, IconCheckSeal, IconEye, IconEyeSlash, IconKey, IconLock, IconPencil, IconRefresh, IconWarning } from './Icons';
import { ROLES, ROLE_LABEL, type Role } from '@/lib/rbac';
import { num, usd } from '@/lib/format';

export function Status({ state }: { state: ActionState }) {
  if (state.error) return <div className="notice bad pop" role="alert"><IconWarning /><span>{state.error}</span></div>;
  if (state.ok) return <div className="notice good pop" role="status"><IconCheck /><span>{state.ok}</span></div>;
  return null;
}

export function Locked({ text }: { text: string }) {
  return <p className="footnote row" style={{ gap: 6 }}><IconLock width={14} height={14} /> {text}</p>;
}

/** Gives one person another number of tokens a month, or what their plan comes with again. `plan` is its name, or null without one. */
export function TokenLimitButton({ uid, tokens, plan, usual, usdPerToken }: { uid: string; tokens: number; plan: string | null; usual: number; usdPerToken: number }) {
  const { open, state, run, show, close } = useSheetAttempt(setTokenLimit);
  return (
    <>
      <button type="button" className="btn plain small" onClick={show} aria-label="Change tokens a month"><IconPencil /> Change</button>
      {!open && (state.ok || state.error) ? <div style={{ flexBasis: '100%', marginTop: 6 }}><Status state={state} /></div> : null}
      <Sheet open={open} onClose={close} label="Tokens a month">
        <h2 className="title-3">Tokens a month</h2>
        <p className="subhead">
          How many this person gets, instead of the {num(usual)} that {plan ? `come with ${plan}` : 'everyone gets without a plan'}. A thousand of them can cost us {usd(1000 * usdPerToken)}.
          World Guide goes by a new number right away, and keeps it for the months to come. With {num(usual)}, it goes by their plan again.
        </p>
        <form action={run} className="stack" style={{ gap: 12 }}>
          <input type="hidden" name="uid" value={uid} />
          <label className="footnote" htmlFor="tokens">Tokens a month</label>
          <input id="tokens" name="tokens" className="input num" inputMode="numeric" defaultValue={state.values?.tokens ?? Math.round(tokens)} autoFocus style={{ width: 140 }} />
          <input name="reason" className="input" placeholder="Reason (e.g. tests the app for us)" aria-label="Reason" maxLength={200} defaultValue={state.values?.reason} />
          {state.error ? <Status state={state} /> : null}
          <div className="sheet-actions">
            <button type="button" className="btn" onClick={close}>Cancel</button>
            <SubmitButton className="btn primary">Save</SubmitButton>
          </div>
        </form>
      </Sheet>
    </>
  );
}

export function ResetTrialButton({ uid, usedDays }: { uid: string; usedDays: number }) {
  const { open, state, run, show, close } = useSheetAttempt(resetTrial);
  return (
    <>
      <button className="btn" onClick={show} disabled={usedDays === 0}>
        <IconRefresh /> Reset free trial
      </button>
      {open ? null : <Status state={state} />}
      <Sheet open={open} onClose={close} label="Reset free trial">
        <h2 className="title-3">Reset free trial?</h2>
        <p className="subhead">This gives the user all 5 free days again, and the tokens to start with. It’s recorded in both the console audit log and World Guide’s own audit trail.</p>
        <form action={run} className="stack" style={{ gap: 12 }}>
          <input type="hidden" name="uid" value={uid} />
          <input name="reason" className="input" placeholder="Reason (e.g. support ticket #)" aria-label="Reason" maxLength={200} defaultValue={state.values?.reason} autoFocus />
          {state.error ? <Status state={state} /> : null}
          <div className="sheet-actions">
            <button type="button" className="btn" onClick={close}>Cancel</button>
            <SubmitButton className="btn primary">Reset trial</SubmitButton>
          </div>
        </form>
      </Sheet>
    </>
  );
}

/** Sets what the ElevenLabs plan allows per month, for the credit meter. */
export function CreditLimitButton({ monthly, resetDay }: { monthly: number | null; resetDay: number }) {
  const { open, state, run, show, close } = useSheetAttempt(setCreditLimit);
  return (
    <>
      <button type="button" className="btn plain small" onClick={show}><IconPencil /> {monthly ? 'Edit limit' : 'Set limit'}</button>
      {!open && state.error ? <div style={{ flexBasis: '100%' }}><Status state={state} /></div> : null}
      <Sheet open={open} onClose={close} label="ElevenLabs credit limit">
        <h2 className="title-3">ElevenLabs credits</h2>
        <p className="subhead">What your plan allows per month, and the day it starts over. Both are on the subscription page at ElevenLabs. This only sets the meter here and doesn’t change the plan.</p>
        <form action={run} className="stack" style={{ gap: 12 }}>
          <label className="footnote" htmlFor="monthly">Credits per month</label>
          <input id="monthly" name="monthly" className="input num" inputMode="numeric" placeholder="No limit" defaultValue={state.values?.monthly ?? monthly ?? ''} autoFocus />
          <label className="footnote" htmlFor="resetDay">Starts over on day of the month</label>
          <input id="resetDay" name="resetDay" className="input num" type="number" min={1} max={31} defaultValue={state.values?.resetDay ?? resetDay} style={{ width: 110 }} />
          {state.error ? <Status state={state} /> : null}
          <div className="sheet-actions">
            <button type="button" className="btn" onClick={close}>Cancel</button>
            <SubmitButton className="btn primary">Save</SubmitButton>
          </div>
        </form>
      </Sheet>
    </>
  );
}

/**
 * Takes an event out of the app, after asking why, or puts it back. For a show that is on several days a week it asks
 * whether that goes for all of them: each day is an event of its own.
 */
export function EventVisibility({ id, title, hidden, show: days }: { id: string; title: string; hidden: boolean; show: { day: string; days: number } | null }) {
  const { open, state, run, show, close } = useSheetAttempt(setEventHidden);
  const which = <><input type="hidden" name="id" value={id} /><input type="hidden" name="hidden" value={String(!hidden)} /></>;
  if (hidden && !days) {
    return (
      <form action={run} className="in-row">
        {which}
        <SubmitButton className="btn plain small" label={`Bring back ${title}`}><IconEye /><span className="btn-text">Bring back</span></SubmitButton>
        {state.error ? <Status state={state} /> : null}
      </form>
    );
  }
  const [verb, Icon, tone] = hidden ? ['Bring back', IconEye, 'primary'] as const : ['Hide', IconEyeSlash, 'danger'] as const;
  return (
    <div className="in-row">
      <button type="button" className="btn plain small" onClick={show} aria-label={`${verb} ${title}`}><Icon /><span className="btn-text">{verb}</span></button>
      {!open && state.error ? <Status state={state} /> : null}
      <Sheet open={open} onClose={close} label={`${verb} event`}>
        <h2 className="title-3">{verb} “{title}”?</h2>
        <p className="subhead">
          {hidden ? 'People see it in the app again.' : 'It disappears from the app for everyone, and stays away when the job that looks for events finds it again. You can bring it back here.'}
          {days ? ` ${hidden ? 'It’s hidden on' : 'It’s on'} ${days.days} days a week.` : null}
        </p>
        <form action={run} className="stack" style={{ gap: 12 }}>
          {which}
          {hidden ? null : <input name="reason" className="input" placeholder="Reason (e.g. the bar stopped doing this)" aria-label="Reason" maxLength={200} defaultValue={state.values?.reason} autoFocus />}
          {state.error ? <Status state={state} /> : null}
          <div className="sheet-actions">
            <button type="button" className="btn" onClick={close}>Cancel</button>
            {days ? (
              <>
                <SubmitButton className="btn" name="days" value="one">Only {days.day}s</SubmitButton>
                <SubmitButton className={`btn ${tone}`} name="days" value="all">{days.days === 2 ? 'Both days' : `All ${days.days} days`}</SubmitButton>
              </>
            ) : <SubmitButton className={`btn ${tone}`}>{verb} event</SubmitButton>}
          </div>
        </form>
      </Sheet>
    </div>
  );
}

/**
 * React puts a menu back to what it was first drawn with after every action. So the key draws it anew: for a
 * new role, or pressing Apply again would undo the change, and for a refused one, which stays picked beside the
 * message that says so. Nothing can be picked until the answer is in.
 */
function RoleSelect({ value, refused }: { value: Role | null; refused?: string }) {
  const { pending } = useFormStatus();
  const shown = refused ?? value ?? 'none';
  return (
    <select key={shown} name="role" className="select" defaultValue={shown} disabled={pending} aria-label="Role">
      <option value="none">None</option>
      {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
    </select>
  );
}

export function AdminRoleForm({ adminId, role }: { adminId: string; role: Role | null }) {
  const [state, action] = useAttempt(setAdminRole);
  return (
    <form action={action} className="row wrap">
      <input type="hidden" name="adminId" value={adminId} />
      <RoleSelect value={role} refused={state.values?.role} />
      <SubmitButton>Apply</SubmitButton>
      <Status state={state} />
    </form>
  );
}

export function RevokeSessionsForm({ adminId }: { adminId: string }) {
  const [state, action] = useAttempt(revokeAdminSessions);
  return (
    <form action={action} className="row wrap">
      <input type="hidden" name="adminId" value={adminId} />
      <SubmitButton className="btn danger">Sign out everywhere</SubmitButton>
      <Status state={state} />
    </form>
  );
}

export function GroupRoleForm({ groupId, role }: { groupId: string; role: Role | null }) {
  const [state, action] = useAttempt(setGroupRole);
  return (
    <form action={action} className="row wrap group-role">
      <input type="hidden" name="groupId" value={groupId} />
      <RoleSelect value={role} refused={state.values?.role} />
      <SubmitButton>Save</SubmitButton>
      {state.error || state.ok ? <div style={{ flexBasis: '100%' }}><Status state={state} /></div> : null}
    </form>
  );
}

export function CreateTokenForm() {
  const [state, action] = useAttempt(createScimToken);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (state.token) setOpen(true);
  }, [state]);
  return (
    <>
      <form action={action} className="row wrap">
        <input name="name" className="input" placeholder="Token name" defaultValue={state.values?.name ?? 'Entra ID provisioning'} maxLength={80} style={{ flex: 1, minWidth: 180 }} />
        <SubmitButton className="btn primary"><IconKey /> New SCIM token</SubmitButton>
      </form>
      {state.error ? <Status state={state} /> : null}
      <Sheet open={open} onClose={() => setOpen(false)} label="New SCIM token" keepOpen>
        <h2 className="title-3">Copy your SCIM token</h2>
        <p className="subhead">Paste it into Entra ID → Enterprise application → Provisioning → <strong>Secret Token</strong>. It’s stored hashed, so this is the only time it’s shown.</p>
        <div className="secret-box">{state.token}</div>
        <div className="sheet-actions">
          <button type="button" className="btn" onClick={() => navigator.clipboard?.writeText(state.token ?? '')}>Copy</button>
          <button type="button" className="btn primary" onClick={() => setOpen(false)}>Done</button>
        </div>
      </Sheet>
    </>
  );
}

export function RevokeTokenForm({ id }: { id: string }) {
  const [state, action] = useAttempt(revokeScimToken);
  return (
    <form action={action} className="in-row">
      <input type="hidden" name="id" value={id} />
      <SubmitButton className="btn danger">Revoke</SubmitButton>
      {state.error ? <Status state={state} /> : null}
    </form>
  );
}

/** Not a form: while a form's action runs, React holds back every other page someone opens, and a sync can take a while. */
export function SyncButton({ configured }: { configured: boolean }) {
  const [state, setState] = useState<ActionState>({});
  const [busy, setBusy] = useState(false);
  const sync = async () => {
    setBusy(true);
    setState({});
    try {
      setState(await runSync());
      newData();
    } catch (err) {
      setState({ error: unanswered(err) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div><button type="button" className="btn primary" onClick={sync} disabled={busy || !configured}><IconRefresh className={busy ? 'spin' : undefined} /> Sync now</button></div>
      <Status state={state} />
    </div>
  );
}

export function VerifyChainButton() {
  const [state, action] = useAttempt(verifyChain);
  return (
    <form action={action} className="row wrap">
      <SubmitButton><IconCheckSeal /> Verify integrity</SubmitButton>
      <Status state={state} />
    </form>
  );
}
