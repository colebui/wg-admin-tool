// Pulls users, usage and audit events from World Guide's adminApi once. Usage: npm run sync
import './env';
import { closePool } from '../src/lib/db';
import { WorldGuideApi, syncWorldGuide } from '../src/lib/worldguide';

const api = WorldGuideApi.fromEnv();
if (!api) {
  console.error('Set WORLD_GUIDE_ADMIN_API_URL and WORLD_GUIDE_ADMIN_API_KEY first.');
  process.exit(1);
}
syncWorldGuide(api, { actorType: 'system', actorName: 'npm run sync' })
  .then((r) => {
    console.log(r);
    if (r.error) process.exitCode = 1;
  })
  .finally(closePool);
