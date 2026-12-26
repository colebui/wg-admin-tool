import { GUIDE_TEXT_LABEL, type GuideText } from '@/lib/traces';

/** Where a guide's text came from. Nothing for a request that wasn't about a guide. */
export const GuideBadge = ({ guide }: { guide: GuideText | null }) =>
  guide ? <> <span className={`badge ${guide === 'new' ? 'sub' : ''}`}>{GUIDE_TEXT_LABEL[guide]}</span></> : null;
