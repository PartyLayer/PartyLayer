import type { Metadata } from 'next';
import VueContent from './content';

const title = 'Vue';
const description =
  'Connect Canton Network wallets from a Vue 3 or Nuxt 3 application with @partylayer/vue: session composables, cost and DAML query composables, and presentational components.';
const url = 'https://partylayer.xyz/docs/vue';

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: url },
  openGraph: { title, description, url },
};

const breadcrumbJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://partylayer.xyz' },
    { '@type': 'ListItem', position: 2, name: 'Docs', item: 'https://partylayer.xyz/docs' },
    { '@type': 'ListItem', position: 3, name: 'Vue' },
  ],
};

export default function VuePage() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }} />
      <VueContent />
    </>
  );
}
