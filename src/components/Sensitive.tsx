import { mask, type MaskKind } from '@/lib/mask';

/** Renders a value, or its *** mask when privacy mode is on. Masking happens on the server. */
export function Sensitive({ value, kind, privacy, fallback = '—' }: { value: string | null | undefined; kind: MaskKind; privacy: boolean; fallback?: string }) {
  if (!value) return <span className="muted">{fallback}</span>;
  if (!privacy) return <>{value}</>;
  return (
    <span className="redacted" title="Hidden by privacy mode">
      {mask(value, kind)}
    </span>
  );
}
