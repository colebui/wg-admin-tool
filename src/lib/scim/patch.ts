import { ScimError } from './errors';

export interface PatchOperation {
  op: string;
  path?: string;
  value?: unknown;
}

export function readOperations(body: unknown): PatchOperation[] {
  const b = body as { schemas?: unknown; Operations?: unknown };
  if (!b || !Array.isArray(b.Operations)) throw new ScimError(400, 'PatchOp body must have an Operations array', 'invalidSyntax');
  return b.Operations.map((raw) => {
    const o = raw as PatchOperation;
    const op = String(o.op ?? '').toLowerCase();
    if (!['add', 'replace', 'remove'].includes(op)) throw new ScimError(400, `Unsupported op "${o.op}"`, 'invalidSyntax');
    return { op, path: o.path, value: o.value };
  });
}

/** Entra (pre-2020 compatibility mode) sends booleans as "True"/"False". */
export function toBool(v: unknown): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    if (v.toLowerCase() === 'true') return true;
    if (v.toLowerCase() === 'false') return false;
  }
  throw new ScimError(400, `Expected a boolean, got ${JSON.stringify(v)}`, 'invalidValue');
}

export const toStr = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
