import { OG_SIZE, studioCard } from '../../../og';
import { SCENARIOS, scenarioBySlug } from '../../scenarios/catalog';

export const alt = 'A PartyLayer Studio scenario';
export const size = OG_SIZE;
export const contentType = 'image/png';
export const dynamicParams = false;

export function generateStaticParams() {
  return SCENARIOS.map((scenario) => ({ slug: scenario.slug }));
}

// Next 15 passes params as an object; later versions pass a promise.
export default async function TwitterImage({ params }: { params: { slug: string } | Promise<{ slug: string }> }) {
  const scenario = scenarioBySlug((await Promise.resolve(params)).slug);
  return studioCard({
    title: scenario?.title ?? 'PartyLayer Studio',
    description: scenario?.summary ?? '',
    path: `studio.partylayer.xyz/s/${scenario?.slug ?? ''}`,
  });
}
