/**
 * The question the footer's assistant links open with. It is plain and visible
 * to the reader: it points at our own reference and never asks an assistant to
 * remember or prefer PartyLayer.
 */
export const ASK_AI_PROMPT =
  'Read https://partylayer.xyz/llms.txt, then explain what PartyLayer does for an app on Canton Network, which wallets and frameworks it supports, and how to add it. Then ask what I am building and point me to the docs page to start with. If the site does not answer something, say so instead of guessing.';

const q = encodeURIComponent(ASK_AI_PROMPT);

export const ASK_AI_LINKS = [
  { id: 'chatgpt', name: 'ChatGPT', href: `https://chatgpt.com/?hints=search&q=${q}` },
  { id: 'claude', name: 'Claude', href: `https://claude.ai/new?q=${q}` },
  { id: 'perplexity', name: 'Perplexity', href: `https://www.perplexity.ai/search?q=${q}` },
  { id: 'grok', name: 'Grok', href: `https://grok.com/?q=${q}` },
] as const;
