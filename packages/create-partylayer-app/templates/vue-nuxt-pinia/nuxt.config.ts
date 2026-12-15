// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  modules: ['@pinia/nuxt'],
  compatibilityDate: '2024-11-01',
  devtools: { enabled: false },
  // A page title and language for every page (axe document-title, html-has-lang).
  app: { head: { title: '{{PROJECT_NAME}}', htmlAttrs: { lang: 'en' } } },
  runtimeConfig: {
    public: {
      // WalletConnect project id from https://dashboard.reown.com. Set it with
      // NUXT_PUBLIC_WALLETCONNECT_PROJECT_ID (see .env.example); empty hides WalletConnect.
      walletconnectProjectId: '',
    },
  },
});
