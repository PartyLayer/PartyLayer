import type { Metadata } from 'next';
import LocalizationContent from './content';

const title = 'UI Language and Direction';
const description =
  'Choose the language and text direction of the PartyLayer wallet UI: 14 languages, English by default, opt-in browser detection, Arabic RTL, LanguageSelector and usePartyLayerLocale.';
const url = 'https://partylayer.xyz/docs/localization';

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
    { '@type': 'ListItem', position: 3, name: 'UI Language and Direction' },
  ],
};

export default function LocalizationPage() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }} />
      <LocalizationContent />
    </>
  );
}
