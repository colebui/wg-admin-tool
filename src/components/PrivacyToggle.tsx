'use client';
import { useOptimistic, useTransition } from 'react';
import { setPrivacyMode } from '@/app/actions';
import { IconEyeSlash, IconLock } from './Icons';

export function PrivacyToggle({ on, locked, reason }: { on: boolean; locked: boolean; reason?: string }) {
  const [pending, start] = useTransition();
  const [optimistic, setOptimistic] = useOptimistic(on);
  // The action sends back the page as it now looks and makes the browser forget every page it had kept,
  // so nothing unmasked stays behind (checked in e2e/console.spec.ts).
  const toggle = () =>
    start(async () => {
      setOptimistic(!optimistic);
      await setPrivacyMode(!optimistic);
    });
  return (
    <div className="privacy-pill glass" title={locked ? reason : 'Masks emails, names, ids and IPs with ***'}>
      {locked ? <IconLock /> : <IconEyeSlash />}
      <span>Privacy mode</span>
      <button
        type="button"
        role="switch"
        className="switch sm"
        aria-checked={optimistic}
        aria-label="Privacy mode"
        disabled={locked || pending}
        onClick={toggle}
      />
    </div>
  );
}
