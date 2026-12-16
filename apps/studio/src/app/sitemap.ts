import type { MetadataRoute } from 'next';
import { SCENARIOS, SITE_URL, scenarioUrl } from './scenarios/catalog';

// No lastmod: Studio has no content date to report, and a build time is not
// a content update.
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: SITE_URL }, ...SCENARIOS.map((scenario) => ({ url: scenarioUrl(scenario.slug) }))];
}
