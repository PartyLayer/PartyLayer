'use client';

import { useDocs } from '../layout';

const README = 'https://github.com/PartyLayer/PartyLayer/blob/main/packages/react/README.md#ui-language-and-direction';

export default function LocalizationContent() {
  const { H1, H2, P, Code, CodeBlock, Callout, UL, LI, A, PrevNext } = useDocs();
  return (
    <>
      <H1>UI language and direction</H1>
      <P>
        <Code>{'PartyLayerKit'}</Code> renders its wallet UI in 14 languages. There is no separate
        localization package to install: the <Code>{'locale'}</Code> and <Code>{'direction'}</Code> props
        are part of <Code>{'@partylayer/react'}</Code>.
      </P>

      <H2 id="languages">Supported languages</H2>
      <P>
        English (<Code>{'en'}</Code>), Turkish (<Code>{'tr'}</Code>), Spanish (<Code>{'es'}</Code>),
        French (<Code>{'fr'}</Code>), German (<Code>{'de'}</Code>), Portuguese (<Code>{'pt'}</Code>),
        Italian (<Code>{'it'}</Code>), Russian (<Code>{'ru'}</Code>), Arabic (<Code>{'ar'}</Code>),
        Hindi (<Code>{'hi'}</Code>), Indonesian (<Code>{'id'}</Code>), Japanese (<Code>{'ja'}</Code>),
        Korean (<Code>{'ko'}</Code>) and Simplified Chinese (<Code>{'zh'}</Code>).
      </P>
      <P>
        Regional tags such as <Code>{'es-MX'}</Code>, <Code>{'pt-BR'}</Code> and <Code>{'ar-SA'}</Code>{' '}
        share their language&apos;s catalog. Unknown languages and unsupported Traditional Chinese tags
        fall back to English.
      </P>

      <H2 id="choosing">Choosing the language</H2>
      <UL>
        <LI>When <Code>{'locale'}</Code> is omitted, the UI is English.</LI>
        <LI>
          <Code>{'locale="auto"'}</Code> opts into browser detection: the first supported browser
          preference is selected after hydration, with English as the fallback when no preference
          matches or browser settings are inaccessible.
        </LI>
        <LI>An explicit <Code>{'locale'}</Code> always takes priority, including a user&apos;s manual selection.</LI>
      </UL>
      <CodeBlock language="tsx">{`<PartyLayerKit network="devnet" appName="My dApp" locale="tr-TR">
  <ConnectButton />
</PartyLayerKit>`}</CodeBlock>
      <Callout type="note" title="Version requirements">
        <Code>{'locale="auto"'}</Code> requires <Code>{'@partylayer/react'}</Code> 3.6.0 or later (React
        3.4 and 3.5 used the browser language when no locale was set).{' '}
        <Code>{'usePartyLayerLocale'}</Code> requires 3.4.0 or later.
      </Callout>

      <H2 id="direction">Text direction</H2>
      <P>
        Arabic automatically uses RTL. Set <Code>{'direction="ltr"'}</Code> or{' '}
        <Code>{'direction="rtl"'}</Code> to override the automatic direction. PartyLayer does not mutate
        your document&apos;s language or direction.
      </P>

      <H2 id="language-selector">Language selector</H2>
      <P>
        <Code>{'LanguageSelector'}</Code> is optional and controlled by your application. Read the
        resolved language with <Code>{'usePartyLayerLocale()'}</Code> inside the provider.
      </P>
      <CodeBlock language="tsx">{`'use client';

import { useState } from 'react';
import { PartyLayerKit, ConnectButton, LanguageSelector, usePartyLayerLocale, type PartyLayerLocale } from '@partylayer/react';

function LanguageControl({ onChange }: { onChange: (locale: PartyLayerLocale) => void }) {
  const { locale } = usePartyLayerLocale();
  return <LanguageSelector value={locale} onChange={onChange} />;
}

function WalletControls() {
  const [locale, setLocale] = useState<PartyLayerLocale>();
  return (
    <PartyLayerKit network="devnet" appName="My dApp" locale={locale}>
      <LanguageControl onChange={setLocale} />
      <ConnectButton />
    </PartyLayerKit>
  );
}`}</CodeBlock>
      <P>
        The selector offers native and English language names, accent-insensitive search, keyboard
        selection, Escape and outside-click dismissal, focus restoration and a theme-aware mobile
        layout. To build your own control, <Code>{'partyLayerLocales'}</Code> exposes the supported
        codes, names and directions.
      </P>

      <H2 id="loading">Loading and server rendering</H2>
      <P>
        Changing language preserves the SDK client and the active wallet connection. English and Turkish
        render synchronously; the other catalogs load on demand in separate chunks. During initial server
        rendering and hydration, a lazy locale starts in English, then updates after loading. When a user
        switches languages, the previous catalog stays visible until the new one is ready. A late
        download cannot replace a newer selection; a failed load keeps the current language and the
        selector announces the failure. Server output and initial hydration are deterministic in English
        when <Code>{'locale'}</Code> is omitted.
      </P>

      <H2 id="scope">What is translated</H2>
      <P>
        The setting covers PartyLayer&apos;s connection dialog, account menu, accessible labels, costs,
        balances and transaction states. Your application content, custom labels, wallet names,
        identifiers, provider error details and vendor approval screens keep their own language settings.
        Existing formatting props control numbers and costs independently. Advanced provider compositions
        can use <Code>{'PartyLayerLocaleProvider'}</Code> with the same <Code>{'locale'}</Code> and{' '}
        <Code>{'direction'}</Code> props.
      </P>
      <P>
        See also the <A href="/docs/partylayer-kit#localization">PartyLayerKit props</A> and the{' '}
        <A href={README}>UI language and direction section of the React README</A>.
      </P>

      <PrevNext />
    </>
  );
}
