/**
 * The site's social cards (1200x630 PNG) and the metadata that points to them.
 *
 * Every card route renders through ogCard(), so docs, wallet and page cards
 * share one layout: the PartyLayer logo, a section name, the page's own title
 * and description, and its URL. Cards are rendered at build time (each card
 * route is force-static), so the files below are read once per build.
 *
 * Next.js replaces a parent's openGraph and twitter objects instead of merging
 * them. A route that sets either object therefore has to carry the image
 * itself, which socialMetadata() does.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';

export const SITE = 'https://partylayer.xyz';
const SIZE = { width: 1200, height: 630 };

export interface CardContent {
  /** Shown after the PartyLayer name, e.g. "Docs" or "Wallets". Omit for the site card. */
  section?: string;
  title: string;
  description: string;
  /** The page path the card stands for, shown at the foot, e.g. "/wallets/console". */
  path: string;
}

export async function ogCard({ section, title, description, path }: CardContent): Promise<ImageResponse> {
  const [logo, medium, extraBold] = await Promise.all([
    readFile(join(process.cwd(), 'public/logo.png')),
    // Inter (SIL OFL 1.1, fonts/OFL.txt): the default image font has one weight.
    readFile(join(process.cwd(), 'src/lib/og/fonts/inter-latin-500-normal.woff')),
    readFile(join(process.cwd(), 'src/lib/og/fonts/inter-latin-800-normal.woff')),
  ]);
  const logoSrc = `data:image/png;base64,${logo.toString('base64')}`;

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '72px 80px 64px',
          background: '#FFFFFF',
          borderBottom: '14px solid #FFCC00',
          fontFamily: 'Inter',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
          <img src={logoSrc} width={64} height={64} alt="" style={{ borderRadius: 14 }} />
          <div style={{ display: 'flex', fontSize: 34, fontWeight: 800, color: '#0B0F1A', letterSpacing: '-0.02em' }}>
            PartyLayer
          </div>
          {section && <div style={{ display: 'flex', fontSize: 34, fontWeight: 500, color: '#64748B' }}>{section}</div>}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
          <div
            style={{
              display: 'flex',
              fontSize: title.length > 34 ? 60 : 72,
              fontWeight: 800,
              color: '#0B0F1A',
              letterSpacing: '-0.035em',
              lineHeight: 1.08,
            }}
          >
            {title}
          </div>
          <div style={{ display: 'flex', fontSize: 30, fontWeight: 500, lineHeight: 1.4, color: '#475569', maxWidth: 1000 }}>
            {description}
          </div>
        </div>

        <div style={{ display: 'flex', fontSize: 24, fontWeight: 500, color: '#64748B' }}>
          {`partylayer.xyz${path === '/' ? '' : path}`}
        </div>
      </div>
    ),
    {
      ...SIZE,
      fonts: [
        { name: 'Inter', data: medium, weight: 500, style: 'normal' },
        { name: 'Inter', data: extraBold, weight: 800, style: 'normal' },
      ],
    },
  );
}

export interface SocialInput {
  title: string;
  description?: string;
  /** Canonical URL of the page. */
  url: string;
  /** Path of the page's card route, e.g. "/og/wallets/console". */
  image: string;
  /** Alt text of the card. */
  alt: string;
  type?: 'website' | 'article';
}

/** openGraph and twitter for a route, both carrying the route's own card. */
export function socialMetadata({ title, description, url, image, alt, type = 'website' }: SocialInput) {
  const card = { url: `${SITE}${image}`, ...SIZE, alt, type: 'image/png' };
  return {
    openGraph: { type, siteName: 'PartyLayer', locale: 'en_US', title, description, url, images: [card] },
    twitter: { card: 'summary_large_image' as const, site: '@partylayerkit', title, description, images: [card] },
  };
}
