import type { Metadata } from 'next';
import ReactNativeContent from './content';

const title = 'React Native';
const description =
  'Connect Canton Network wallets from a React Native app with @partylayer/react-native: native client factory, session persistence, hooks, connect UI and theming.';
const url = 'https://partylayer.xyz/docs/react-native';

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
    { '@type': 'ListItem', position: 3, name: 'React Native' },
  ],
};

export default function ReactNativePage() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }} />
      <ReactNativeContent />
    </>
  );
}
