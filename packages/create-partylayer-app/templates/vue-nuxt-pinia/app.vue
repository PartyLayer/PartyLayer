<script setup lang="ts">
import { getServerSession, truncateParty } from './lib/session';
import { useSessionStore } from './stores/session';

// SSR-aware cookie → server-rendered connected party (Option A: the server owns
// the display, so there's no disconnected→connected flash in the initial HTML).
// `decode` keeps the raw string: Nuxt's default decoder parses JSON into an
// object, which the session envelope decoder does not take.
const cookie = useCookie<string | null>('pl_session', { decode: (value) => decodeURIComponent(value) });
const session = getServerSession(cookie);
const serverParty = session?.account?.partyId ?? null;

// Pinia store = the reactive client session (the interactive island).
const sessionStore = useSessionStore();

// The wallet picker: the client (provided by plugins/partylayer.client.ts) lists
// the wallets, and the user chooses one. connect() never throws: a failure (not
// installed, rejected, timed out) is recorded in sessionStore.lastError.
const wallets = ref<{ walletId: string; name: string }[]>([]);
const picking = ref(false);
const listError = ref<string | null>(null);
async function openPicker() {
  picking.value = true;
  listError.value = null;
  try {
    const list = await useNuxtApp().$partylayer.listWallets();
    wallets.value = list.map((w) => ({ walletId: String(w.walletId), name: w.name }));
  } catch (error) {
    listError.value = error instanceof Error ? error.message : String(error);
  }
}
async function choose(walletId: string) {
  await sessionStore.connect({ walletId });
  if (sessionStore.isConnected) picking.value = false;
}
</script>

<template>
  <main class="app">
    <h1>{{PROJECT_NAME}}</h1>
    <p class="subtitle">A PartyLayer dApp on Canton: Nuxt 3 + Pinia, SSR session.</p>

    <!-- SERVER-RENDERED party from the cookie (initial HTML, no flash) -->
    <p v-if="serverParty" class="session">
      Last connected as <code data-testid="server-party">{{ truncateParty(serverParty) }}</code>
    </p>
    <p v-else class="session" data-testid="server-cta">
      Not connected: connect a wallet to continue.
    </p>

    <!-- Pinia-backed interactive session (reads the Pinia store, not the composables) -->
    <template v-if="!sessionStore.isConnected">
      <button v-if="!picking" class="btn" @click="openPicker()">Connect Wallet</button>
      <ul v-else class="wallets" data-testid="wallet-list">
        <li v-for="wallet in wallets" :key="wallet.walletId">
          <button class="wallet" :disabled="sessionStore.isConnecting" @click="choose(wallet.walletId)">
            {{ wallet.name }}
          </button>
        </li>
      </ul>
      <p v-if="sessionStore.lastError || listError" class="error" role="alert" data-testid="connect-error">
        Connect failed: {{ sessionStore.lastError?.message ?? listError }}
      </p>
    </template>
    <div v-else class="connected">
      <code>{{ truncateParty(sessionStore.party ?? '') }}</code>
      <button class="btn" @click="sessionStore.disconnect()">Disconnect</button>
    </div>
    <p><a href="https://partylayer.xyz" target="_blank" rel="noopener noreferrer">Powered by PartyLayer</a></p>
  </main>
</template>

<style>
:root { color-scheme: light dark; }
body {
  margin: 0;
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  background: #0b0f1a;
  color: rgba(255, 255, 255, 0.92);
}
.app {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
  padding: 24px;
  text-align: center;
}
.app h1 { font-size: 2.5rem; margin: 0; }
.subtitle { margin: 0 0 8px; color: rgba(255, 255, 255, 0.6); max-width: 32rem; }
/* Links stay readable on the dark background (WCAG AA contrast). */
.app a { color: rgba(255, 255, 255, 0.85); }
.session code, .connected code {
  background: rgba(255, 255, 255, 0.08);
  padding: 2px 8px;
  border-radius: 6px;
}
.wallets { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; min-width: 16rem; }
.wallet {
  width: 100%;
  padding: 10px 14px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: rgba(255, 255, 255, 0.06);
  color: inherit;
  cursor: pointer;
}
.error { color: #ff8a80; max-width: 32rem; margin: 0; }
.btn {
  padding: 10px 18px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: #ffcc00;
  color: #0b0f1a;
  font-weight: 600;
  cursor: pointer;
}
</style>
