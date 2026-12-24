'use client';
import { useEffect, useRef, type ComponentProps } from 'react';
import Form from 'next/form';

/**
 * A search form whose fields show the filter in force. The form stays on the page while a link or the
 * browser's Back changes the filter, and its fields would go on showing the old one. A field someone has
 * changed since is left alone: they are typing the next search while this one is on its way.
 */
export function FilterForm({ applied, ...props }: { applied: Record<string, string> } & Omit<ComponentProps<typeof Form>, 'ref'>) {
  const form = useRef<HTMLFormElement>(null);
  const before = useRef(applied);
  useEffect(() => {
    for (const [name, value] of Object.entries(applied)) {
      const field = form.current?.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null;
      if (field && field.value.trim() === before.current[name]) field.value = value;
    }
    before.current = applied;
  }, [JSON.stringify(applied)]);
  return <Form ref={form} {...props} />;
}
