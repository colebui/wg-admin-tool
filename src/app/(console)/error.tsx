'use client';
import { Trouble } from '@/components/Trouble';

/** One page failed. The sidebar and search around it still work. */
export default function PageError({ error }: { error: unknown }) {
  return <section className="auth-card trouble"><Trouble error={error} /></section>;
}
