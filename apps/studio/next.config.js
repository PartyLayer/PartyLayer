/** @type {import('next').NextConfig} */
const { studioPackageVersions } = require('./package-versions');

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  env: {
    // Inlined into src/app/scenarios/versions.ts at build time.
    STUDIO_PACKAGE_VERSIONS: JSON.stringify(studioPackageVersions()),
  },
};

module.exports = nextConfig;
