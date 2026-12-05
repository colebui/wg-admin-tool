import { config } from '@/lib/config';
import { IconInfo } from './Icons';

/** Shown on every page of the public demo so visitors know what they're looking at. */
export function PublicDemoBanner() {
  if (!config.publicDemo) return null;
  return (
    <div className="notice demo-banner" role="note">
      <IconInfo />
      <span>
        <strong>Public demo.</strong> Everything here is fictional and masked. Pick any role and click around: other
        visitors see your changes until the data resets every night. Microsoft sign-in only admits the owner’s own
        Entra tenant, and SCIM is turned off here; the{' '}
        <a href="https://github.com/colebui/wg-admin-tool">source and docs are on GitHub</a>.
      </span>
    </div>
  );
}
