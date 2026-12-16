import type { Metadata, Viewport } from 'next';
import './globals.css';
import { SiteFooter, SiteHeader } from './components/Chrome';
import { THEME_SCRIPT } from './components/theme-script';
import { MAIN_SITE, SITE_URL } from './scenarios/catalog';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'PartyLayer Studio: runnable Canton wallet patterns',
    template: '%s | PartyLayer Studio',
  },
  description:
    'Runnable, editable Canton wallet integration examples: connect, sign, submit, session resilience, TanStack Query, Vue and vanilla TypeScript, on the current PartyLayer packages.',
  applicationName: 'PartyLayer Studio',
  // Raster icons drawn from the real PartyLayer mark.
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: '16x16 32x32 48x48' },
      { url: '/icon-32.png', type: 'image/png', sizes: '32x32' },
      { url: '/icon-192.png', type: 'image/png', sizes: '192x192' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180' }],
  },
  openGraph: {
    type: 'website',
    siteName: 'PartyLayer Studio',
    locale: 'en_US',
  },
  twitter: {
    card: 'summary_large_image',
    site: '@partylayerkit',
  },
  // No canonical here: each page sets its own, so no route inherits the home page's.
};

export const viewport: Viewport = {
  themeColor: '#fafaf9',
};

const websiteJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: 'PartyLayer Studio',
  url: SITE_URL,
  inLanguage: 'en',
  publisher: {
    '@type': 'Organization',
    name: 'PartyLayer',
    url: MAIN_SITE,
    logo: `${MAIN_SITE}/logo.png`,
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <a href="#main" className="st-skip">Skip to content</a>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteJsonLd) }} />
        <SiteHeader />
        {children}
        <SiteFooter />
      </body>
    </html>
  );
}
