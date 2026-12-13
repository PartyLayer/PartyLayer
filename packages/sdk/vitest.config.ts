import { defineConfig } from 'vitest/config';

// hosted-loop.test.ts drives Loop's own CIP-0103 provider from the vendor
// package's unbundled dist/cip103 modules. Those use extensionless imports,
// which Node cannot load, so Vite transforms them. The bundled entry point the
// SDK ships against is unaffected.
//
// hosted-console-mobile.test.ts loads Console's vendor SDK (3.x) as shipped. Its
// ESM build also uses extensionless imports and imports CSS and an image, so
// Vite transforms it too, which also lets the test fake its HTTP and Socket.IO
// clients: the relay network beneath the vendor's real code.
export default defineConfig({
  test: {
    server: {
      deps: {
        inline: [
          /@fivenorth[\\/]loop-sdk[\\/]dist[\\/](?!index\.js)/,
          /@console-wallet\+dapp-sdk@3\./,
        ],
      },
    },
  },
});
