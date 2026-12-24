'use client';
import { useEffect, useRef, type ComponentProps } from 'react';
import Form from 'next/form';

/**
 * A search form whose fields show the filter in force. The form stays on the page while a link or the
 * browser's Back changes the filter, and its fields would go on showing the old one.
 */
export function FilterForm({ applied, ...props }: { applied: Record<string, string> } & Omit<ComponentProps<typeof Form>, 'ref'>) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    for (const [name, value] of Object.entries(applied)) {
      const field = form.current?.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null;
      if (field && field.value !== value) field.value = value;
    }
  }, [JSON.stringify(applied)]);
  return <Form ref={form} {...props} />;
}
