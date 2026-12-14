'use client';

import { useDocs } from '../layout';

const README = 'https://github.com/PartyLayer/PartyLayer/blob/main/packages/vue/README.md';
const DOCS = 'https://github.com/PartyLayer/PartyLayer/blob/main/docs';

export default function VueContent() {
  const { H1, H2, H3, P, Code, CodeBlock, Callout, UL, LI, A, PrevNext } = useDocs();
  return (
    <>
      <H1>Vue</H1>
      <P>
        <Code>{'@partylayer/vue'}</Code> provides Vue 3 composables and components for PartyLayer, with
        API parity to <Code>{'@partylayer/react'}</Code>. Session state comes from the
        framework-agnostic <Code>{'@partylayer/session'}</Code> store. The cost and DAML composables
        use a TanStack vue-query cache, mirroring how the React package uses react-query.
      </P>

      <H2 id="install">Install</H2>
      <CodeBlock language="bash">{`npm install @partylayer/vue @partylayer/sdk @partylayer/session @tanstack/vue-query
# optional, only for the Pinia integration:
npm install pinia`}</CodeBlock>
      <P>
        Peers: <Code>{'vue'}</Code> (&gt;=3.4), <Code>{'@tanstack/vue-query'}</Code> (&gt;=5), and{' '}
        <Code>{'pinia'}</Code> (&gt;=2, optional). <Code>{'@partylayer/sdk'}</Code> supplies the wallet
        provider (<Code>{'createPartyLayer().asProvider()'}</Code>) and the wallet list.{' '}
        <Code>{'@partylayer/session'}</Code> is installed with <Code>{'@partylayer/vue'}</Code>; list it
        yourself because you import from it (<Code>{'createCookieStorage'}</Code>, storage options), and a
        strict package manager such as pnpm only lets an app import what it declares.
      </P>

      <H2 id="setup">Setup</H2>
      <P>
        Provide the session store near the root, and set up <Code>{'VueQueryPlugin'}</Code> (the
        QueryClient). The session store is for the wallet connection; vue-query is the cache for the
        cost and DAML composables.
      </P>
      <CodeBlock language="ts">{`// partylayer.ts: one client for the app; it knows the wallets and connects them
import { createPartyLayer } from '@partylayer/sdk';

export const client = createPartyLayer({ network: 'devnet', app: { name: 'My dApp' } });`}</CodeBlock>
      <CodeBlock language="ts">{`// main.ts
import { createApp } from 'vue';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { createPartyLayerSession } from '@partylayer/vue';
import { client } from './partylayer';
import App from './App.vue';

createApp(App)
  .use(VueQueryPlugin)
  // Any CIP-0103 provider works; client.asProvider() reaches every wallet the client lists.
  .use(createPartyLayerSession({ provider: client.asProvider(), persistSnapshot: true }))
  .mount('#app');`}</CodeBlock>
      <P>
        You can also provide the store from a root <Code>{'setup()'}</Code> with{' '}
        <Code>{'provideSessionStore(config)'}</Code> instead of the plugin. <Code>{'config'}</Code> is
        either a pre-built <Code>{'SessionStore'}</Code> or{' '}
        <Code>{'{ provider: CIP0103Provider } & SessionStoreOptions'}</Code>.
      </P>

      <H3 id="connect">Connect a wallet</H3>
      <P>
        <Code>{'@partylayer/vue'}</Code> has no connect modal: your app renders the wallet list. Read it
        from <Code>{'client.listWallets()'}</Code> and pass the chosen <Code>{'walletId'}</Code> to{' '}
        <Code>{'connect'}</Code>.
      </P>
      <CodeBlock language="vue">{`<script setup lang="ts">
import { onMounted, ref } from 'vue';
import type { WalletInfo } from '@partylayer/sdk';
import { useSession } from '@partylayer/vue';
import { client } from './partylayer';

const { isConnected, isConnecting, lastError, connect } = useSession();
const wallets = ref<WalletInfo[]>([]);
onMounted(async () => { wallets.value = await client.listWallets(); });
</script>

<template>
  <ul v-if="!isConnected">
    <li v-for="wallet in wallets" :key="wallet.walletId">
      <button :disabled="isConnecting" @click="connect({ walletId: wallet.walletId })">{{ wallet.name }}</button>
    </li>
  </ul>
  <p v-if="lastError" role="alert">Connect failed: {{ lastError.message }}</p>
</template>`}</CodeBlock>
      <Callout type="note" title="connect() never rejects">
        A connection that fails (the wallet is not installed, the user declined, it timed out)
        resolves with <Code>{"status: 'disconnected'"}</Code> and the error in{' '}
        <Code>{'lastError'}</Code>, so render <Code>{'lastError'}</Code> or check{' '}
        <Code>{'isConnected'}</Code> after awaiting. Without a <Code>{'walletId'}</Code>, the client
        connects only a wallet already present on the page; when there is none,{' '}
        <Code>{'lastError'}</Code> is a <Code>{'WALLET_NOT_INSTALLED'}</Code> error asking for a{' '}
        <Code>{'walletId'}</Code>.
      </Callout>
      <P>
        The <Code>{'vue-nuxt-pinia'}</Code> template of <Code>{'create-partylayer-app'}</Code> wires
        exactly this.
      </P>

      <H2 id="composables">Composables</H2>
      <H3 id="session-state">Reactive session state</H3>
      <P>
        Every field is a <Code>{'ComputedRef'}</Code> (read <Code>{'.value'}</Code>, or auto-unwrap in
        templates); destructuring keeps reactivity.
      </P>
      <CodeBlock language="vue">{`<script setup lang="ts">
import { useSession, useAccount, usePartyState } from '@partylayer/vue';

const { status, account, networkId, isConnected, connect, disconnect, on } = useSession();
const { party, address, chain } = useAccount();   // wagmi-style account view
const { party: activeParty } = usePartyState();    // party-focused subset
</script>`}</CodeBlock>
      <UL>
        <LI>
          <Code>{'useSession()'}</Code>: reactive session state (<Code>{'status'}</Code>,{' '}
          <Code>{'account'}</Code>, <Code>{'accounts'}</Code>, <Code>{'networkId'}</Code>,{' '}
          <Code>{'lastError'}</Code> and the connection booleans) plus the actions{' '}
          <Code>{'connect'}</Code>, <Code>{'disconnect'}</Code>, <Code>{'restore'}</Code> and the event
          subscription <Code>{'on(event, handler)'}</Code>.
        </LI>
        <LI>
          <Code>{'useAccount()'}</Code>: the wagmi-style account view (<Code>{'party'}</Code>,{' '}
          <Code>{'address'}</Code>, <Code>{'account'}</Code>, <Code>{'accounts'}</Code>,{' '}
          <Code>{'status'}</Code>, <Code>{'chain'}</Code>, the connection booleans,{' '}
          <Code>{'networkId'}</Code>, <Code>{'lastError'}</Code>).
        </LI>
        <LI>
          <Code>{'usePartyState()'}</Code>: the party-focused subset.
        </LI>
        <LI>
          <Code>{'useAccountEffect({ onConnect, onDisconnect, onPartyChanged })'}</Code>: side effects
          on session transitions; cleans up on scope teardown. A wallet switch from A to B fires{' '}
          <Code>{'onDisconnect'}</Code> for A and then <Code>{'onConnect'}</Code> for B.
        </LI>
      </UL>

      <H3 id="cost">CIP-0104 cost</H3>
      <P>
        The dApp supplies the fetcher; the composable wraps it in vue-query. <Code>{'input'}</Code> is a{' '}
        <Code>{'MaybeRefOrGetter'}</Code> (a reactive input refetches). <Code>{'null'}</Code> is a valid
        resolved value (cost absent), not an error.
      </P>
      <CodeBlock language="ts">{`import { useTransactionCostEstimate, usePaidTrafficCost } from '@partylayer/vue';

const { costEstimate } = useTransactionCostEstimate({ estimate: fetchEstimate, input: txRef });
const { paidTrafficCost } = usePaidTrafficCost({ fetch: fetchPaid, input: txRef });`}</CodeBlock>

      <H3 id="daml">DAML read and write</H3>
      <CodeBlock language="ts">{`import { useDamlContract, useChoice } from '@partylayer/vue';

// read: generic over T, opaque reactive key, null-is-valid
const { contract } = useDamlContract<MyContract>({ read: fetchContract, key: tmplRef });

// write: generic over result/variables, exerciseChoice/exerciseChoiceAsync aliases
const { exerciseChoice, exerciseChoiceAsync } = useChoice<MyResult, MyVars>({ exercise });`}</CodeBlock>
      <P>
        PartyLayer does not own ledger transport: you supply the <Code>{'read'}</Code> /{' '}
        <Code>{'exercise'}</Code> fetcher, and the composable wraps it in vue-query{' '}
        <Code>{'useQuery'}</Code> / <Code>{'useMutation'}</Code>.
      </P>

      <H2 id="components">Components</H2>
      <P>
        The components are presentational and prop-driven: they call no composables, and the consumer
        owns the state. They accept <Code>{'class'}</Code> and <Code>{'style'}</Code> fallthrough.
      </P>
      <UL>
        <LI><Code>{'CostPreview'}</Code>: renders a <Code>{'CostEstimation'}</Code> and/or a paid cost (CIP-0104). Raw int64 by default; pass <Code>{'formatCost'}</Code> to format.</LI>
        <LI><Code>{'PartyAvatar'}</Code>: a deterministic avatar derived from the party id.</LI>
        <LI><Code>{'SynchronizerSwitcher'}</Code>: a select over consumer-provided synchronizers; emits <Code>{'switch'}</Code>.</LI>
        <LI><Code>{'TransactionToast'}</Code>: a status toast (pending, success, error, unknown) driven by props. An error with code <Code>{'SUBMISSION_OUTCOME_UNKNOWN'}</Code> is shown as an unknown outcome, never as a failure.</LI>
      </UL>

      <H2 id="ssr-suspense-pinia">Nuxt SSR, Suspense and Pinia</H2>
      <UL>
        <LI>
          Nuxt 3 SSR: the package is SSR-safe, with server-side fetching of query data via{' '}
          <Code>{'onServerPrefetch'}</Code> + <Code>{'suspense()'}</Code> and dehydrate/hydrate. See{' '}
          <A href={`${DOCS}/vue-nuxt-ssr.md`}>Nuxt 3 SSR and hydration</A>.
        </LI>
        <LI>
          Suspense: the query composables expose <Code>{'suspense()'}</Code> for use in an{' '}
          <Code>{'async setup()'}</Code> inside <Code>{'<Suspense>'}</Code>. See{' '}
          <A href={`${DOCS}/vue-suspense.md`}>Suspense with the Vue query composables</A>.
        </LI>
        <LI>
          Pinia (optional): a centralized store wrapping the same session store, on the{' '}
          <Code>{'@partylayer/vue/pinia'}</Code> subpath. See{' '}
          <A href={`${DOCS}/vue-pinia.md`}>Pinia integration</A>.
        </LI>
      </UL>

      <H2 id="lifecycle">Store lifecycle</H2>
      <P>
        When the store is built from config, <Code>{'@partylayer/vue'}</Code> owns its lifecycle:{' '}
        <Code>{'init()'}</Code> runs client-only (on mount) and <Code>{'destroy()'}</Code> runs on
        scope or app teardown. A pre-built store&apos;s lifecycle belongs to you; it is never initialized
        or destroyed by the package. With no provided store, the composables report a disconnected
        session and the actions are no-ops.
      </P>

      <H2 id="react-parity">Differences from @partylayer/react</H2>
      <UL>
        <LI>Composables return <Code>{'ComputedRef'}</Code> rather than plain values: access <Code>{'.value'}</Code>, or rely on auto-unwrap in templates.</LI>
        <LI>There are no separate suspense composables: <Code>{'await suspense()'}</Code> in <Code>{'async setup()'}</Code>.</LI>
        <LI>Instead of a wrapper component (<Code>{'PartyLayerProvider'}</Code> / <Code>{'PartyLayerKit'}</Code>), Vue uses <Code>{'provideSessionStore()'}</Code> or the <Code>{'createPartyLayerSession()'}</Code> plugin.</LI>
        <LI><Code>{'useClientSession()'}</Code> is not ported.</LI>
        <LI>The exported <Code>{'partyLayerKeys'}</Code> factory produces the same cache keys as React.</LI>
      </UL>

      <H2 id="reference">Full reference</H2>
      <P>
        The package README is the complete reference:{' '}
        <A href={README}>packages/vue/README.md</A>.
      </P>

      <PrevNext />
    </>
  );
}
