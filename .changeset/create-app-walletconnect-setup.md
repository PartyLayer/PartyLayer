---
"create-partylayer-app": patch
---

Every template can now enable WalletConnect in one step. Pass `--walletconnect-project-id <id>`, or answer the new optional prompt in an interactive run, and the CLI writes the id to the template's git-ignored env file. Runs that pass every flag still never wait for input. The variable is `VITE_WALLETCONNECT_PROJECT_ID` for Vite templates, `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` for Next.js and `NUXT_PUBLIC_WALLETCONNECT_PROJECT_ID` for Nuxt. Each template now ships a `.env.example`, reads the variable, and has an "Enable WalletConnect (1 minute)" section in its README that links to the Reown dashboard. Placeholder ids such as `YOUR_PROJECT_ID` are refused. Without an id, the final output explains how to add one later.
