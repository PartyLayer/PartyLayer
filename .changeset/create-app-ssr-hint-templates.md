---
'create-partylayer-app': patch
---

- vue-nuxt-pinia: the server-rendered "Last connected as …" hint now appears. Nuxt's `useCookie()` parsed the session cookie into an object, which the server read ignored; the template now reads the raw string, and `getServerSession` also accepts an already-parsed cookie.
- next-ssr: the hint appears with `@partylayer/react` 3.6.1 or later. The `lint` script (`next lint`, deprecated and interactive) is replaced by `typecheck` (`tsc --noEmit`).
- Accessibility: the Nuxt page has a title and `lang`, the vanilla and Nuxt attribution links meet contrast, and the tokenization starter's accent passes WCAG AA with white text.
- README: the CLI options table lists `--walletconnect-project-id`, `--doctor` and `--json`; the React starters no longer claim attribution is shown by default; the migration link is absolute.
