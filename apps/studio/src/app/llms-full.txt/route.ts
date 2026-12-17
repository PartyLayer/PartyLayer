// /llms-full.txt: every scenario with its full source, for language models.
import { llmsFullTxt } from '../scenarios/llms';

export const dynamic = 'force-static';

export function GET() {
  return new Response(llmsFullTxt(), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
