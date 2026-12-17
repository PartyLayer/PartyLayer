import { test, expect } from '@playwright/test';

const SITE = 'https://studio.partylayer.xyz';
const ROUTES = [
  '/',
  '/s/connect',
  '/s/sign-message',
  '/s/submit-transaction',
  '/s/session-reconnect',
  '/s/session-disconnect',
  '/s/react-query',
  '/s/frameworks',
];

test('every page has one H1, its own title, description, canonical and social card', async ({ page, request }) => {
  const titles = new Set<string>();
  const descriptions = new Set<string>();
  for (const route of ROUTES) {
    const response = await page.goto(route);
    expect(response?.status(), route).toBe(200);
    await expect(page.locator('h1'), route).toHaveCount(1);
    const title = await page.title();
    const description = await page.locator('meta[name="description"]').getAttribute('content');
    const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
    const image = await page.locator('meta[property="og:image"]').getAttribute('content');
    expect(canonical, route).toBe(route === '/' ? SITE : `${SITE}${route}`);
    expect(await page.locator('meta[property="og:url"]').getAttribute('content'), route).toBe(canonical);
    expect(await page.locator('meta[name="twitter:card"]').getAttribute('content'), route).toBe('summary_large_image');
    expect(description && description.length <= 160, `${route} description length`).toBe(true);
    titles.add(title);
    descriptions.add(description ?? '');
    expect(image, route).toBeTruthy();
    expect(await page.locator('meta[name="twitter:image"]').getAttribute('content'), `${route} twitter:image`).toBeTruthy();
    const card = await request.get(new URL(image!).pathname + new URL(image!).search);
    expect(card.status(), `${route} og:image`).toBe(200);
    expect(card.headers()['content-type']).toContain('image/png');
    // Every page describes itself in server-rendered text, before any script runs.
    const html = await (await request.get(route)).text();
    expect(html).toContain('application/ld+json');
  }
  expect(titles.size).toBe(ROUTES.length);
  expect(descriptions.size).toBe(ROUTES.length);
});

test('scenario pages ship their code and explanation in the server HTML', async ({ request }) => {
  const html = await (await request.get('/s/sign-message')).text();
  expect(html).toContain('useSignMessage');
  expect(html).toContain('Try it');
  expect(html).toContain('BreadcrumbList');
  expect(html).toContain('SoftwareSourceCode');
});

test('robots.txt, sitemap.xml, llms.txt and llms-full.txt are served', async ({ request }) => {
  const robots = await request.get('/robots.txt');
  expect(robots.status()).toBe(200);
  expect(await robots.text()).toContain(`Sitemap: ${SITE}/sitemap.xml`);

  const sitemap = await (await request.get('/sitemap.xml')).text();
  for (const route of ROUTES) expect(sitemap).toContain(`<loc>${route === '/' ? SITE : SITE + route}</loc>`);

  const llms = await request.get('/llms.txt');
  expect(llms.status()).toBe(200);
  const text = await llms.text();
  expect(text.startsWith('# PartyLayer Studio')).toBe(true);
  for (const route of ROUTES.slice(1)) expect(text).toContain(`${SITE}${route}`);

  const full = await (await request.get('/llms-full.txt')).text();
  expect(full).toContain('useSubmitTransaction');
  expect(full).not.toMatch(/adapter/i);
});

test('an unknown scenario is a 404', async ({ request }) => {
  expect((await request.get('/s/not-a-scenario')).status()).toBe(404);
});

test('the /npm route serves the @partylayer scope with CORS, and nothing else', async ({ request }) => {
  const preflight = await request.fetch('/npm/@partylayer%2freact', { method: 'OPTIONS' });
  expect(preflight.status()).toBe(204);
  expect(preflight.headers()['access-control-allow-origin']).toBe('*');

  const meta = await request.get('/npm/@partylayer%2freact', { headers: { Accept: 'application/vnd.npm.install-v1+json' } });
  expect(meta.status()).toBe(200);
  expect(meta.headers()['access-control-allow-origin']).toBe('*');
  const doc = await meta.json();
  const latest = doc['dist-tags'].latest as string;
  const tarball = doc.versions[latest].dist.tarball as string;
  expect(tarball).toContain('/npm/@partylayer/react/-/react-');
  expect((await request.get(new URL(tarball).pathname)).status()).toBe(200);

  // The 5N Loop SDK is served too, with tarball URLs pointing back here; no
  // other @fivenorth package is.
  const loop = await request.get('/npm/@fivenorth%2floop-sdk', { headers: { Accept: 'application/vnd.npm.install-v1+json' } });
  expect(loop.status()).toBe(200);
  expect(await loop.text()).toContain('/npm/@fivenorth/loop-sdk/-/loop-sdk-');
  for (const path of ['/npm/react', '/npm/@partylayer%2f..%2fsecret', '/npm/@partylayer/..%2f..%2fetc%2fpasswd', '/npm/@evil/pkg', '/npm/@partylayer/react/-/other.tgz', '/npm/@fivenorth%2fother', '/npm/@fivenorth/loop-sdk/-/other.tgz', '/npm/@fivenorth/loop-sdk-evil']) {
    expect((await request.get(path)).status(), path).toBe(404);
  }
  expect((await request.post('/npm/@partylayer%2freact', { data: {} })).status()).toBe(405);
});
