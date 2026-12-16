// /llms.txt: what Studio is and where each scenario lives, for language models.
import { llmsTxt } from '../scenarios/llms';

export const dynamic = 'force-static';

export function GET() {
  return new Response(llmsTxt(), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
