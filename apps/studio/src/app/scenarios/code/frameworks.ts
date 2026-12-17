// The same connect flow in React, Vue and plain TypeScript, each the way its
// docs page sets it up.
export const FRAMEWORK_REACT_APP = `import { PartyLayerKit, ConnectButton, useAccount } from '@partylayer/react';
import { catalog, useStudioTheme } from './studio';

function Account() {
  const { status, party } = useAccount();
  return (
    <section className="card" aria-label="Account">
      <p className="label">@partylayer/react</p>
      <dl>
        <dt>status</dt>
        <dd><span className={status === 'connected' ? 'badge ok' : 'badge'}>{status}</span></dd>
        <dt>party</dt>
        <dd><code>{party ?? 'none'}</code></dd>
      </dl>
    </section>
  );
}

export default function App() {
  const theme = useStudioTheme();
  return (
    <PartyLayerKit network="devnet" appName="PartyLayer Studio" theme={theme} {...catalog}>
      <main>
        <h1>React</h1>
        <p>PartyLayerKit renders the picker; hooks read the session.</p>
        <div className="row">
          <ConnectButton />
        </div>
        <Account />
      </main>
    </PartyLayerKit>
  );
}
`;

export const FRAMEWORK_VUE_CLIENT = `// One client for the app: it knows the wallets and connects them.
import { createPartyLayer } from '@partylayer/sdk';
import { clientCatalog } from './studio';

export const client = createPartyLayer({ network: 'devnet', app: { name: 'PartyLayer Studio' }, ...clientCatalog });
`;

export const FRAMEWORK_VUE_MAIN = `import './studio';
import { createApp } from 'vue';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { createPartyLayerSession } from '@partylayer/vue';
import { client } from './partylayer';
import App from './App.vue';
import './styles.css';

createApp(App)
  .use(VueQueryPlugin)
  // Any CIP-0103 provider works; client.asProvider() reaches every wallet the client lists.
  .use(createPartyLayerSession({ provider: client.asProvider() }))
  .mount('#app');
`;

export const FRAMEWORK_VUE_APP = `<script setup>
import { onMounted, ref } from 'vue';
import { useSession } from '@partylayer/vue';
import { client } from './partylayer';

// @partylayer/vue has no connect modal: the app renders the wallet list.
const { status, account, isConnected, isConnecting, lastError, connect, disconnect } = useSession();
/** @type {import('vue').Ref<import('@partylayer/sdk').WalletInfo[]>} */
const wallets = ref([]);
onMounted(async () => {
  wallets.value = await client.listWallets();
});
</script>

<template>
  <main>
    <h1>Vue</h1>
    <p>useSession() over client.asProvider(). The app renders its own list from client.listWallets(); pick Mock Wallet.</p>
    <div v-if="!isConnected" class="row">
      <button
        v-for="wallet in wallets"
        :key="wallet.walletId"
        :class="wallet.name === 'Mock Wallet' ? 'action' : 'action secondary'"
        :disabled="isConnecting"
        @click="connect({ walletId: wallet.walletId })"
      >
        {{ wallet.name }}
      </button>
    </div>
    <div v-else class="row">
      <button class="action secondary" @click="disconnect()">Disconnect</button>
    </div>
    <section class="card" aria-label="Session">
      <p class="label">@partylayer/vue</p>
      <dl>
        <dt>status</dt>
        <dd><span :class="isConnected ? 'badge ok' : 'badge'">{{ status }}</span></dd>
        <dt>party</dt>
        <dd><code>{{ account ? account.partyId : 'none' }}</code></dd>
        <dt>wallets</dt>
        <dd>{{ wallets.length }} listed</dd>
      </dl>
    </section>
    <section v-if="lastError" class="card error" role="alert">
      <p><strong>{{ lastError.code || lastError.name }}</strong> {{ lastError.message }}</p>
    </section>
  </main>
</template>
`;

export const FRAMEWORK_VANILLA_INDEX = `import { clientCatalog } from './studio';
import './styles.css';
import { createPartyLayer } from '@partylayer/sdk';

const client = createPartyLayer({ network: 'devnet', app: { name: 'PartyLayer Studio' }, ...clientCatalog });

const app = document.getElementById('app')!;
app.innerHTML = \`
  <main>
    <h1>Vanilla TypeScript</h1>
    <p>createPartyLayer(), listWallets(), connect() and the client's events. No framework. Pick Mock Wallet.</p>
    <div id="wallets" class="row"><p>Loading wallets</p></div>
    <section class="card" aria-label="Events">
      <p class="label">client.on()</p>
      <ul id="log" class="log"></ul>
    </section>
  </main>
\`;

const list = document.querySelector<HTMLDivElement>('#wallets')!;
const log = document.querySelector<HTMLUListElement>('#log')!;
const note = (line: string) => {
  const item = document.createElement('li');
  item.textContent = new Date().toLocaleTimeString() + '  ' + line;
  log.append(item);
};

client.on('session:connected', (event) => note('session:connected ' + String(event.session.partyId)));
client.on('session:disconnected', () => note('session:disconnected'));
// Every PartyLayer error carries a stable code (USER_REJECTED, TIMEOUT, ...).
client.on('error', (event) => {
  const code = 'code' in event.error ? String(event.error.code) : event.error.name;
  note('error ' + code + ': ' + event.error.message);
});

async function render() {
  list.replaceChildren();
  if (await client.getActiveSession()) {
    const button = document.createElement('button');
    button.className = 'action secondary';
    button.textContent = 'Disconnect';
    button.onclick = async () => {
      await client.disconnect();
      await render();
    };
    list.append(button);
    return;
  }
  const wallets = await client.listWallets();
  note('listWallets(): ' + wallets.length + ' wallets');
  for (const wallet of wallets) {
    const button = document.createElement('button');
    button.className = wallet.name === 'Mock Wallet' ? 'action' : 'action secondary';
    button.textContent = wallet.name;
    button.onclick = async () => {
      list.querySelectorAll('button').forEach((b) => (b.disabled = true));
      try {
        await client.connect({ walletId: wallet.walletId });
      } catch {
        // The 'error' event above has already logged the PartyLayer error code.
      }
      await render();
    };
    list.append(button);
  }
}

render();
`;

export const FRAMEWORK_VANILLA_HTML = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>PartyLayer Studio: vanilla TypeScript</title>
  </head>
  <body>
    <div id="app"></div>
    <script src="index.ts"></script>
  </body>
</html>
`;
