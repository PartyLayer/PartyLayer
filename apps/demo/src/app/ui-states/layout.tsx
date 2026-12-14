import type { Metadata } from 'next';

/**
 * /ui-states: an internal review page for the connect UI (every state of the
 * button, the account menu and the modal, driven by a scripted mock client).
 * Not part of the documentation: excluded from indexing and from the sitemap,
 * and not linked from the navigation.
 */
const title = 'Connect UI states · PartyLayer';
const url = 'https://partylayer.xyz/ui-states';

export const metadata: Metadata = {
  title: { absolute: title },
  description: 'Internal review page for the PartyLayer connect UI states. Not part of the documentation.',
  robots: { index: false, follow: false },
  alternates: { canonical: url },
};

export default function UiStatesLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
