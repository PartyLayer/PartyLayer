// Studio's social cards (1200x630), in the docs cards' style: the real
// PartyLayer mark, Inter, the page's own title and description.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';

export const OG_SIZE = { width: 1200, height: 630 };

export async function studioCard({ title, description, path }: { title: string; description: string; path: string }) {
  const [logo, medium, extraBold] = await Promise.all([
    readFile(join(process.cwd(), 'public/logo.png')),
    // Inter (SIL OFL 1.1, og-fonts/OFL.txt): the default image font has one weight.
    readFile(join(process.cwd(), 'src/og-fonts/inter-latin-500-normal.woff')),
    readFile(join(process.cwd(), 'src/og-fonts/inter-latin-800-normal.woff')),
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
          <div style={{ display: 'flex', fontSize: 34, fontWeight: 500, color: '#64748B' }}>Studio</div>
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

        <div style={{ display: 'flex', fontSize: 24, fontWeight: 500, color: '#64748B' }}>{path}</div>
      </div>
    ),
    {
      ...OG_SIZE,
      fonts: [
        { name: 'Inter', data: medium, weight: 500, style: 'normal' },
        { name: 'Inter', data: extraBold, weight: 800, style: 'normal' },
      ],
    },
  );
}
