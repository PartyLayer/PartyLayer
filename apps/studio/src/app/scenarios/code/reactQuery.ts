// TanStack Query: the hooks from @partylayer/react/query are real queries and
// mutations in the app's own QueryClient, under the partyLayerKeys scope, so
// the DevTools panel shows every wallet list, connect and signature.
export const REACT_QUERY_APP = `import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { PartyLayerKit, useAccount } from '@partylayer/react';
import { useWallets, useConnect, useSignMessage, partyLayerKeys } from '@partylayer/react/query';
import { catalog, useStudioTheme } from './studio';

const codeOf = (error: Error) => ('code' in error ? String(error.code) : error.name);

function Demo() {
  const { isConnected, party } = useAccount();
  const wallets = useWallets();                  // useQuery: partyLayerKeys.wallets()
  const connect = useConnect();                  // useMutation: partyLayerKeys.connect()
  const sign = useSignMessage();                 // useMutation: partyLayerKeys.signMessage()
  const mock = wallets.data?.find((wallet) => wallet.name === 'Mock Wallet');

  return (
    <>
      <section className="card" aria-label="Queries and mutations">
        <p className="label">Query cache, scope {JSON.stringify(partyLayerKeys.all)}</p>
        <dl>
          <dt>wallets</dt>
          <dd><span className="badge">{wallets.status}</span> {wallets.data?.map((wallet) => wallet.name).join(', ')}</dd>
          <dt>connect</dt>
          <dd><span className={connect.isSuccess ? 'badge ok' : connect.isError ? 'badge bad' : 'badge'}>{connect.status}</span></dd>
          <dt>signMessage</dt>
          <dd><span className={sign.isSuccess ? 'badge ok' : sign.isError ? 'badge bad' : 'badge'}>{sign.status}</span></dd>
          <dt>party</dt>
          <dd><code>{party ?? 'none'}</code></dd>
        </dl>
      </section>

      <div className="row">
        <button
          className="action"
          disabled={!mock || connect.isPending || isConnected}
          onClick={() => mock && connect.mutate({ walletId: mock.walletId })}
        >
          {isConnected ? 'Connected' : connect.isPending ? 'Waiting for the wallet' : 'connect.mutate()'}
        </button>
        <button
          className="action secondary"
          disabled={!isConnected || sign.isPending}
          onClick={() => sign.mutate({ message: 'Hello from TanStack Query' })}
        >
          sign.mutate()
        </button>
      </div>

      {sign.data && <pre>{'signature: ' + String(sign.data.signature)}</pre>}
      {(connect.error || sign.error) && (
        <section className="card error" role="alert">
          <p><strong>{codeOf((connect.error ?? sign.error)!)}</strong> {(connect.error ?? sign.error)!.message}</p>
        </section>
      )}
    </>
  );
}

export default function App() {
  const theme = useStudioTheme();
  // The app owns the QueryClient; PartyLayer never creates one.
  const [queryClient] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={queryClient}>
      <PartyLayerKit network="devnet" appName="PartyLayer Studio" theme={theme} {...catalog}>
        <main>
          <h1>TanStack Query and DevTools</h1>
          <p>Connect and sign, then open the DevTools panel to see the PartyLayer queries and mutations.</p>
          <Demo />
        </main>
      </PartyLayerKit>
      <ReactQueryDevtools initialIsOpen={false} buttonPosition="bottom-right" />
    </QueryClientProvider>
  );
}
`;
