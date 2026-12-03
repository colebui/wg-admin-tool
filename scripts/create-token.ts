// Creates a SCIM bearer token from the command line (e.g. before any owner can sign in).
// Usage: npm run token:create -- "Entra ID provisioning"
import './env';
import { closePool } from '../src/lib/db';
import { createToken } from '../src/lib/tokens';
import { recordAudit } from '../src/lib/audit';

const name = process.argv[2] ?? 'Entra ID provisioning';
createToken('scim', name, null)
  .then(async (t) => {
    await recordAudit({ actorType: 'system', actorName: 'npm run token:create', action: 'token.create', targetType: 'token', targetId: t.id, targetName: name, details: { kind: 'scim', prefix: t.prefix } });
    console.log(`SCIM token "${name}" (shown once, store it in Entra now):\n${t.token}`);
  })
  .finally(closePool);
