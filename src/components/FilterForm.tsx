'use client';
import { useEffect, useRef, type ComponentProps } from 'react';
import Form from 'next/form';

/**
 * A search form whose fields show the filter in force. The form stays on the page while a link or the
 * browser's Back changes the filter, and its fields would go on showing the old one. They are left alone when
 * someone has typed since the last search went out: that is the next one, while this one is on its way.
 */
export function FilterForm({ applied, ...props }: { applied: Record<string, string> } & Omit<ComponentProps<typeof Form>, 'ref'>) {
  const form = useRef<HTMLFormElement>(null);
  const typed = useRef(false);
  const ready = useRef(false);
  useEffect(() => {
    for (const [name, value] of Object.entries(applied)) {
      const field = form.current?.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null;
      // Typing goes unnoticed until this code is here, but then the field has the focus. One that the browser filled in hasn't.
      const theirs = typed.current || (!ready.current && field === document.activeElement);
      if (field && !theirs) field.value = value;
    }
    typed.current = false;
    ready.current = true;
  }, [JSON.stringify(applied)]);
  return <Form ref={form} onInput={() => void (typed.current = true)} onSubmit={() => void (typed.current = false)} {...props} />;
}
