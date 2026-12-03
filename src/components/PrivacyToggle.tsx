'use client';
import { useOptimistic, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { setPrivacyMode } from '@/app/actions';
import { IconEyeSlash, IconLock } from './Icons';

export function PrivacyToggle({ on, locked, reason }: { on: boolean; locked: boolean; reason?: string }) {
  const [pending, start] = useTransition();
  const [optimistic, setOptimistic] = useOptimistic(on);
  const router = useRouter();
  const toggle = () =>
    start(async () => {
      setOptimistic(!optimistic);
      await setPrivacyMode(!optimistic);
      router.refresh();
    });
  return (
    <div className="privacy-pill" title={locked ? reason : 'Masks emails, names, ids and IPs with ***'}>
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
