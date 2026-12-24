'use client';
import { useEffect, useOptimistic, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { setPrivacyMode, type ActionState } from '@/app/actions';
import { unanswered } from './attempt';
import { IconEyeSlash, IconLock } from './Icons';
import { Toast } from './Toast';

const hide = () => void (document.documentElement.style.visibility = 'hidden');

/** Nothing this tab shows or remembers stays: it goes blank and asks for the page again. */
function startOver() {
  hide();
  window.location.reload();
}

/**
 * The switch belongs to the session, so all tabs follow it. When it goes on, no name or address may stay
 * readable anywhere: the action makes this tab forget the pages it had kept, the other tabs start over, and so
 * does a page that Back brings out of the browser's own memory (e2e/privacy.spec.ts).
 */
export function PrivacyToggle({ on, locked, reason }: { on: boolean; locked: boolean; reason?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [optimistic, setOptimistic] = useOptimistic(on);
  const [error, setError] = useState('');
  // One object to send and to listen. A second one in this tab would hear the first, and the tab would start over itself.
  const tabs = useRef<BroadcastChannel>(null);

  useEffect(() => {
    const channel = new BroadcastChannel('wga:privacy');
    tabs.current = channel;
    channel.onmessage = (e: MessageEvent<boolean>) => (e.data ? startOver() : router.refresh());
    // The browser may keep the whole page when it is left, and show it as it was. So it is put away blank.
    const onLeave = (e: PageTransitionEvent) => e.persisted && hide();
    const onReturn = (e: PageTransitionEvent) => e.persisted && startOver();
    window.addEventListener('pagehide', onLeave);
    window.addEventListener('pageshow', onReturn);
    return () => {
      channel.close();
      window.removeEventListener('pagehide', onLeave);
      window.removeEventListener('pageshow', onReturn);
    };
  }, [router]);

  const toggle = () =>
    start(async () => {
      const next = !optimistic;
      setOptimistic(next);
      const state = await setPrivacyMode(next).catch((err): ActionState => ({ error: unanswered(err) }));
      if (!state.error) tabs.current?.postMessage(next);
      setError(state.error ?? '');
    });

  return (
    <>
      <div className="privacy-pill glass" data-hiding={pending && optimistic && !on} title={locked ? reason : 'Masks emails, names, ids and IPs with ***'}>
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
      {error ? <Toast text={error} onDone={() => setError('')} /> : null}
    </>
  );
}
