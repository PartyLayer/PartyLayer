import type { Metadata } from 'next';
import TestingContent from './content';

const title = 'Testing';
const description =
  'Test PartyLayer integrations offline with @partylayer/testing: a mock CIP-0103 wallet, failure scenarios, a simulated transaction lifecycle, session harnesses and browser e2e primitives.';
const url = 'https://partylayer.xyz/docs/testing';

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
    { '@type': 'ListItem', position: 3, name: 'Testing' },
  ],
};

export default function TestingPage() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }} />
      <TestingContent />
    </>
  );
}
