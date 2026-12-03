import type { CSSProperties } from 'react';
import { avatarHues, initials } from '@/lib/format';

export function Avatar({ id, name, size, anonymous }: { id: string; name: string | null | undefined; size?: 'lg'; anonymous?: boolean }) {
  if (anonymous || !name) {
    return (
      <span className={`avatar anon ${size ?? ''}`} aria-hidden>
        <svg viewBox="0 0 24 24" width="55%" height="55%" fill="currentColor"><circle cx="12" cy="8" r="4" /><path d="M4 21c1-4.5 4.2-7 8-7s7 2.5 8 7Z" /></svg>
      </span>
    );
  }
  const [a1, a2] = avatarHues(id);
  return (
    <span className={`avatar ${size ?? ''}`} style={{ '--a1': a1, '--a2': a2 } as CSSProperties} aria-hidden>
      {initials(name)}
    </span>
  );
}
