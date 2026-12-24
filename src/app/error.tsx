'use client';
import { Trouble } from '@/components/Trouble';

/** The console itself couldn't be drawn, for example because the database didn't answer. */
export default function ConsoleError({ error }: { error: unknown }) {
  return <main className="auth"><div className="auth-card"><Trouble error={error} /></div></main>;
}
