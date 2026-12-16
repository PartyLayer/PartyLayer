import type { Metadata } from 'next';
import { socialMetadata } from '../../lib/og/card';
import { PAGE_CARDS } from '../../lib/og/pages';

/**
 * Route-scoped metadata for /cost-demo only. The root layout's title template and
 * generic PartyLayer SDK description do not describe this page, so override them
 * here. `title.absolute` bypasses the root "%s | PartyLayer" template.
 */
const title = 'Transaction cost visibility · PartyLayer';
const { description } = PAGE_CARDS['cost-demo'];

const url = 'https://partylayer.xyz/cost-demo';

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  alternates: { canonical: url },
  ...socialMetadata({ title, description, url, image: '/og/pages/cost-demo', alt: 'Transaction cost visibility' }),
};

export default function CostDemoLayout({ children }: { children: React.ReactNode }) {
  return children;
}
