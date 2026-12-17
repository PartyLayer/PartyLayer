/** @type {import('next').NextConfig} */
const { liveCatalog, sdkSubpathImports, studioPackageVersions } = require('./package-versions');

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  env: {
    // Inlined into src/app/scenarios/versions.ts at build time.
    STUDIO_PACKAGE_VERSIONS: JSON.stringify(studioPackageVersions()),
    // Inlined into src/app/scenarios/sandbox.ts (the SDK subpath-import shims).
    STUDIO_SDK_IMPORTS: JSON.stringify(sdkSubpathImports()),
    // Inlined into the studio file of each sandbox: partylayer.xyz's catalog settings.
    STUDIO_LIVE_CATALOG: JSON.stringify(liveCatalog()),
  },
};

module.exports = nextConfig;
