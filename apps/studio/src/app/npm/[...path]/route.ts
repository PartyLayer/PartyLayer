// /npm/*: a read-only window on the public npm registry for the @partylayer
// scope, with the CORS headers Sandpack's bundler needs.
//
// Sandpack normally installs packages from CodeSandbox's prebuilt package
// cache, which can lag behind a release or fail to build one (it returned
// errors for @partylayer/react 3.6.1). Studio's sandboxes therefore fetch the
// @partylayer scope as a registry (LiveSandbox's npmRegistries). The bundler
// sends a CORS preflight that registry.npmjs.org does not answer, so the
// requests come here. Only GET of @partylayer metadata and tarballs is served;
// anything else is a 404.
const UPSTREAM = 'https://registry.npmjs.org';
const NAME = /^@partylayer\/[a-z0-9][a-z0-9._-]*$/;
const TARBALL = /^(@partylayer\/[a-z0-9][a-z0-9._-]*)\/-\/[a-z0-9][a-z0-9._-]*-\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\.tgz$/;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Accept, Authorization, Content-Type',
  'Access-Control-Max-Age': '86400',
};

type Context = { params: Promise<{ path: string[] }> };

function notFound() {
  return new Response('Not found', { status: 404, headers: CORS });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function GET(request: Request, { params }: Context) {
  // The bundler asks for "@partylayer%2freact"; Next may hand that over as one
  // segment or two, so join and decode before matching.
  const path = decodeURIComponent((await params).path.join('/'));
  const origin = new URL(request.url).origin;

  if (NAME.test(path)) {
    const upstream = await fetch(`${UPSTREAM}/${path.replace('/', '%2f')}`, {
      headers: { Accept: request.headers.get('accept') ?? 'application/json' },
      next: { revalidate: 300 },
    });
    if (!upstream.ok) return new Response(upstream.statusText, { status: upstream.status, headers: CORS });
    // Point tarballs here too, so every request the bundler makes for the
    // scope gets the same CORS answer.
    const body = (await upstream.text()).replaceAll(`${UPSTREAM}/@partylayer/`, `${origin}/npm/@partylayer/`);
    return new Response(body, {
      headers: {
        ...CORS,
        'Content-Type': upstream.headers.get('content-type') ?? 'application/json',
        'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=86400',
      },
    });
  }

  const tarball = TARBALL.exec(path);
  if (tarball) {
    const upstream = await fetch(`${UPSTREAM}/${path}`);
    if (!upstream.ok || !upstream.body) return new Response(upstream.statusText, { status: upstream.status, headers: CORS });
    return new Response(upstream.body, {
      headers: {
        ...CORS,
        'Content-Type': 'application/octet-stream',
        // A published version never changes.
        'Cache-Control': 'public, max-age=31536000, s-maxage=31536000, immutable',
      },
    });
  }

  return notFound();
}
