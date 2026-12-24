import { SPEND_SERIES } from '@/lib/providers';
import type { DailyPoint } from '@/lib/spend';
import { StackedChart } from './StackedChart';

/** Daily spend by provider. "Other" only appears once a provider outside the four has cost something. */
export function SpendChart({ data }: { data: DailyPoint[] }) {
  const series = SPEND_SERIES.filter((s) => s.key !== 'other' || data.some((d) => d.other > 0));
  return <StackedChart title="Daily spend by provider" unit="usd" series={series} data={data} />;
}
