import type { Metadata } from 'next';
import { socialMetadata } from '../../lib/og/card';
import { PAGE_CARDS } from '../../lib/og/pages';

/**
 * Route-scoped metadata for /kit-demo. Without this the route inherits the root
 * layout's title, description and (previously) canonical, so it announced itself
 * as the homepage.
 */
const title = 'PartyLayerKit theming playground · PartyLayer';
const { description } = PAGE_CARDS['kit-demo'];
const url = 'https://partylayer.xyz/kit-demo';

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  alternates: { canonical: url },
  ...socialMetadata({ title, description, url, image: '/og/pages/kit-demo', alt: 'PartyLayerKit theming playground' }),
};

export default function KitDemoLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
