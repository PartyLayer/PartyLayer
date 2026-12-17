import { OG_SIZE, studioCard } from '../og';

export const alt = 'PartyLayer Studio: runnable Canton wallet patterns';
export const size = OG_SIZE;
export const contentType = 'image/png';

export default function TwitterImage() {
  return studioCard({
    title: 'Runnable Canton wallet patterns',
    description: 'Edit and run connect, sign, submit and session examples on the current PartyLayer packages, against a wallet you control.',
    path: 'studio.partylayer.xyz',
  });
}
