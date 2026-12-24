import { useActionState, useState } from 'react';
import { unstable_isUnrecognizedActionError, unstable_rethrow } from 'next/navigation';
import type { ActionState } from '@/app/actions';

/** What to say when an action never got to answer: no connection, or an error somewhere on the way. */
export function unanswered(err: unknown): string {
  unstable_rethrow(err); // a redirect, to the sign-in page for example
  return unstable_isUnrecognizedActionError(err)
    ? 'The console was updated after you opened this page. Reload it and try again.'
    : 'The server didn’t answer. Check your connection and try again.';
}

interface FormState extends ActionState {
  /** What was typed, when it was refused. React empties a form after its action, and nobody wants to type it twice. */
  values?: Record<string, string>;
}

/** useActionState for a server action. A call that fails on the way becomes a message in the form, not an error page. */
export function useAttempt(action: (prev: ActionState, form: FormData) => Promise<ActionState>) {
  return useActionState(async (prev: FormState, form: FormData): Promise<FormState> => {
    const state = await action(prev, form).catch((err): ActionState => ({ error: unanswered(err) }));
    return state.error ? { ...state, values: Object.fromEntries(form) as Record<string, string> } : state;
  }, {});
}

/**
 * useAttempt for a form in a sheet, which closes once the action has worked. An answer that comes after someone
 * closed the sheet belongs beside its button (`open` is false then). One they saw in the sheet is gone when they
 * close it, and the next time the sheet opens with what is in force.
 */
export function useSheetAttempt(action: Parameters<typeof useAttempt>[0]) {
  const [last, run] = useAttempt(action);
  const [asked, setAsked] = useState(false);
  const [seen, setSeen] = useState(last);
  const state = last === seen ? {} : last;
  const open = asked && !state.ok;
  return {
    open,
    run,
    state,
    show: () => {
      setSeen(last);
      setAsked(true);
    },
    close: () => {
      if (!open) return; // a dialog says that it closed after a success too, and that is still to be read
      setSeen(last);
      setAsked(false);
    },
  };
}
