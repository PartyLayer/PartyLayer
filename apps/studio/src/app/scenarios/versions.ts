// The npm versions every Studio sandbox installs. next.config.js reads them
// from packages/*/package.json at build time and inlines them here, so a
// release that bumps a package also moves Studio to it: there is no version to
// edit by hand. gate:studio-scenarios typechecks every scenario against the
// same packages.
export type StudioPackage =
  | '@partylayer/adapter-walletconnect'
  | '@partylayer/react'
  | '@partylayer/sdk'
  | '@partylayer/testing'
  | '@partylayer/vue'
  | '@tanstack/react-query'
  | '@tanstack/react-query-devtools'
  | '@tanstack/vue-query'
  | 'vue';

export const PACKAGE_VERSIONS = JSON.parse(
  process.env.STUDIO_PACKAGE_VERSIONS ?? '{}',
) as Record<StudioPackage, string>;
