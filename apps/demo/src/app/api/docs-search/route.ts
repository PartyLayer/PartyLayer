/** The docs search index (see lib/docs/search-records.ts), built once at build time. */
import { getSearchRecords } from '@/src/lib/docs/search-records';

export const dynamic = 'force-static';

export async function GET() {
  return Response.json(await getSearchRecords(), {
    headers: { 'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400' },
  });
}
