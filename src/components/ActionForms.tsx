'use client';
import { useActionState, useEffect, useState } from 'react';
import {
  setBudget, resetTrial, setAdminRole, setGroupRole, revokeAdminSessions, createScimToken, revokeScimToken,
  runSync, verifyChain, type ActionState,
} from '@/app/actions';
import { SubmitButton } from './SubmitButton';
import { Sheet } from './Sheet';
import { IconCheck, IconCheckSeal, IconKey, IconLock, IconRefresh, IconWarning } from './Icons';
import { ROLES, ROLE_LABEL, type Role } from '@/lib/rbac';

export function Status({ state }: { state: ActionState }) {
  if (state.error) return <div className="notice bad enter" role="alert"><IconWarning /><span>{state.error}</span></div>;
  if (state.ok) return <div className="notice good enter" role="status"><IconCheck /><span>{state.ok}</span></div>;
  return null;
}

export function Locked({ text }: { text: string }) {
  return <p className="footnote row" style={{ gap: 6 }}><IconLock width={14} height={14} /> {text}</p>;
}

export function BudgetForm({ uid, current }: { uid: string; current: number | null }) {
  const [state, action] = useActionState(setBudget, {});
  return (
    <form action={action} className="stack" style={{ gap: 10 }}>
      <input type="hidden" name="uid" value={uid} />
      <label className="footnote" htmlFor="budget">Monthly budget alert (USD)</label>
      <div className="row">
        <input id="budget" name="budget" className="input num" inputMode="decimal" placeholder="No budget" defaultValue={current ?? ''} style={{ width: 140 }} />
        <SubmitButton className="btn primary">Save</SubmitButton>
      </div>
      <Status state={state} />
    </form>
  );
}

export function ResetTrialButton({ uid, usedDays }: { uid: string; usedDays: number }) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(resetTrial, {});
  useEffect(() => {
    if (state.ok) setOpen(false);
  }, [state]);
  return (
    <>
      <button className="btn" onClick={() => setOpen(true)} disabled={usedDays === 0}>
        <IconRefresh /> Reset free trial
      </button>
      <Status state={state} />
      <Sheet open={open} onClose={() => setOpen(false)} label="Reset free trial">
        <h2 className="title-3">Reset free trial?</h2>
        <p className="subhead">This gives the user all 5 free days again. It’s recorded in both the console audit log and World Guide’s own audit trail.</p>
        <form action={action} className="stack" style={{ gap: 12 }}>
          <input type="hidden" name="uid" value={uid} />
          <input name="reason" className="input" placeholder="Reason (e.g. support ticket #)" maxLength={200} autoFocus />
          <div className="sheet-actions">
            <button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button>
            <SubmitButton className="btn primary">Reset trial</SubmitButton>
          </div>
        </form>
      </Sheet>
    </>
  );
}

function RoleSelect({ name, value, allowNone = true }: { name: string; value: Role | null; allowNone?: boolean }) {
  return (
    <select name={name} className="select" defaultValue={value ?? 'none'} aria-label="Role">
      {allowNone ? <option value="none">None</option> : null}
      {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
    </select>
  );
}

export function AdminRoleForm({ adminId, role }: { adminId: string; role: Role | null }) {
  const [state, action] = useActionState(setAdminRole, {});
  return (
    <form action={action} className="row wrap">
      <input type="hidden" name="adminId" value={adminId} />
      <RoleSelect name="role" value={role} />
      <SubmitButton>Apply</SubmitButton>
      <Status state={state} />
    </form>
  );
}

export function RevokeSessionsForm({ adminId }: { adminId: string }) {
  const [state, action] = useActionState(revokeAdminSessions, {});
  return (
    <form action={action} className="row wrap">
      <input type="hidden" name="adminId" value={adminId} />
      <SubmitButton className="btn danger">Sign out everywhere</SubmitButton>
      <Status state={state} />
    </form>
  );
}

export function GroupRoleForm({ groupId, role }: { groupId: string; role: Role | null }) {
  const [state, action] = useActionState(setGroupRole, {});
  return (
    <form action={action} className="row wrap" style={{ justifyContent: 'flex-end' }}>
      <input type="hidden" name="groupId" value={groupId} />
      <RoleSelect name="role" value={role} />
      <SubmitButton>Save</SubmitButton>
      {state.error || state.ok ? <div style={{ flexBasis: '100%' }}><Status state={state} /></div> : null}
    </form>
  );
}

export function CreateTokenForm() {
  const [state, action] = useActionState(createScimToken, {});
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (state.token) setOpen(true);
  }, [state]);
  return (
    <>
      <form action={action} className="row wrap">
        <input name="name" className="input" placeholder="Token name" defaultValue="Entra ID provisioning" maxLength={80} style={{ flex: 1, minWidth: 180 }} />
        <SubmitButton className="btn primary"><IconKey /> New SCIM token</SubmitButton>
      </form>
      {state.error ? <Status state={state} /> : null}
      <Sheet open={open} onClose={() => setOpen(false)} label="New SCIM token">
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
  const [state, action] = useActionState(revokeScimToken, {});
  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <SubmitButton className="btn danger">Revoke</SubmitButton>
      {state.error ? <Status state={state} /> : null}
    </form>
  );
}

export function SyncButton({ configured }: { configured: boolean }) {
  const [state, action] = useActionState(async () => runSync(), {});
  return (
    <form action={action} className="stack" style={{ gap: 10 }}>
      <div><SubmitButton className="btn primary" disabled={!configured}><IconRefresh /> Sync now</SubmitButton></div>
      <Status state={state} />
    </form>
  );
}

export function VerifyChainButton() {
  const [state, action] = useActionState(async () => verifyChain(), {});
  return (
    <form action={action} className="row wrap">
      <SubmitButton><IconCheckSeal /> Verify integrity</SubmitButton>
      <Status state={state} />
    </form>
  );
}
