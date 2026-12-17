import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import zlib from 'node:zlib';
import type { AddressInfo } from 'node:net';

// env.ts validates on import, so set it before loading the modules under test.
process.env.SUPABASE_URL ??= 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test-service-role-key';
process.env.ENCRYPTION_KEY ??= crypto.randomBytes(32).toString('base64');
process.env.ALLOW_PRIVATE_SOURCE_URLS = 'true';

const S = await import('./sources.js');
const { htmlToText } = await import('../lib/extract.js');
const { sectionsToChunks } = await import('./ingest.js');

let base = '';
let server: http.Server;

const page = (title: string, body: string) =>
  `<!doctype html><html><head><title>${title}</title><script>var x=1</script></head><body><nav>Home | About | Menu</nav><main><h1>${title}</h1><p>${body}</p></main><footer>© Footer junk</footer></body></html>`;

before(async () => {
  server = http.createServer((req, res) => {
    const send = (type: string, body: string | Buffer, status = 200) => { res.writeHead(status, { 'Content-Type': type }); res.end(body); };
    switch (req.url) {
      case '/sitemap.xml':
        return send('application/xml', `<?xml version="1.0"?><sitemapindex><sitemap><loc>${base}/sitemap-pages.xml</loc></sitemap><sitemap><loc>${base}/sitemap-blog.xml.gz</loc></sitemap></sitemapindex>`);
      case '/sitemap-pages.xml':
        return send('application/xml', `<urlset><url><loc>${base}/about</loc></url><url><loc><![CDATA[${base}/pricing?a=1&amp;b=2]]></loc></url><url><loc>${base}/missing</loc></url></urlset>`);
      case '/sitemap-blog.xml.gz':
        return send('application/gzip', zlib.gzipSync(`<urlset><url><loc>${base}/blog/hello</loc></url></urlset>`));
      case '/about': return send('text/html', page('About Acme', 'Acme sells handmade ceramic mugs from Kochi since 2015. We ship across India.'));
      case '/pricing?a=1&b=2': return send('text/html', page('Pricing', 'The Standard mug costs ₹799 and the Large mug costs ₹999. Free shipping above ₹1500.'));
      case '/blog/hello': return send('text/html', page('Hello blog', 'Our first post about glazing techniques and kiln temperatures for stoneware.'));
      case '/llms.txt':
        return send('text/plain', `# Acme Docs\n\n> Acme makes mugs.\n\n## Docs\n- [Shipping](/docs/shipping.md): how we ship\n- [Returns](${base}/docs/returns.md)\n- [External](https://example.org/x)\n`);
      case '/docs/shipping.md': return send('text/markdown', '# Shipping\n\nOrders ship within 2 business days via BlueDart. Tracking is emailed.');
      case '/docs/returns.md': return send('text/markdown', '# Returns\n\nReturns are accepted within 14 days if the mug is unused and in original packaging.');
      case '/api/products':
        if (req.headers.authorization !== 'Bearer secret') return send('application/json', '{"error":"unauthorized"}', 401);
        return send('application/json', JSON.stringify({ data: { products: [
          { id: 1, name: 'Standard mug', price: 799, tags: ['ceramic', 'blue'], stock: { kochi: 4 } },
          { id: 2, name: 'Large mug', price: 999, tags: ['ceramic'] },
        ] } }));
      case '/api/redirect': res.writeHead(302, { Location: '/api/plain' }); return res.end();
      case '/api/plain': return send('text/plain', 'Opening hours: Mon–Sat 10am–7pm.');
      default: return send('text/html', 'not found', 404);
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

test('htmlToText keeps main content and drops chrome', () => {
  const text = htmlToText(page('T', 'Main body text that matters. '.repeat(10)));
  assert.match(text, /Main body text/);
  assert.doesNotMatch(text, /Footer junk|Home \| About|var x/);
});

test('sitemap index → child sitemaps (incl. .gz) → pages', async () => {
  const r = await S.loadSource({ type: 'sitemap', url: `${base}/sitemap.xml`, metadata: {}, headers: {} });
  assert.deepEqual(r.sections.map((s) => s.title), ['About Acme', 'Pricing', 'Hello blog']);
  assert.match(r.sections[1].text, /₹799/);
  assert.equal(r.stats.pages_failed, 1); // /missing → 404
  const chunks = sectionsToChunks(r.sections);
  assert.ok(chunks[0].startsWith(`[About Acme (${base}/about)]`));
});

test('sitemap path_prefix and max_pages', async () => {
  const r = await S.loadSource({ type: 'sitemap', url: `${base}/sitemap.xml`, metadata: { path_prefix: '/blog' }, headers: {} });
  assert.deepEqual(r.sections.map((s) => s.title), ['Hello blog']);
  const r2 = await S.loadSource({ type: 'sitemap', url: `${base}/sitemap.xml`, metadata: { max_pages: 1 }, headers: {} });
  assert.equal(r2.sections.length, 1);
});

test('llms.txt + same-site linked pages only', async () => {
  const r = await S.loadSource({ type: 'llms_txt', url: `${base}/llms.txt`, metadata: {}, headers: {} });
  assert.deepEqual(r.sections.map((s) => s.title), ['Acme Docs', 'Shipping', 'Returns']);
  const r2 = await S.loadSource({ type: 'llms_txt', url: `${base}/llms.txt`, metadata: { follow_links: false }, headers: {} });
  assert.equal(r2.sections.length, 1);
});

test('API endpoint: headers, items_path, JSON flattening', async () => {
  await assert.rejects(S.loadSource({ type: 'api', url: `${base}/api/products`, metadata: {}, headers: {} }), /HTTP 401/);
  const r = await S.loadSource({ type: 'api', url: `${base}/api/products`, metadata: { items_path: 'data.products' }, headers: { Authorization: 'Bearer secret' } });
  assert.deepEqual(r.sections.map((s) => s.title), ['Standard mug', 'Large mug']);
  assert.match(r.sections[0].text, /^name: Standard mug$/m);
  assert.match(r.sections[0].text, /^tags: ceramic, blue$/m);
  assert.match(r.sections[0].text, /^stock › kochi: 4$/m);
});

test('API endpoint: follows redirects, accepts plain text', async () => {
  const r = await S.loadSource({ type: 'api', url: `${base}/api/redirect`, metadata: {}, headers: {} });
  assert.match(r.sections[0].text, /Opening hours/);
});

test('private addresses are blocked when not allowed', async () => {
  const { assertFetchableUrl } = await import('../lib/fetchUrl.js');
  const { env } = await import('../env.js');
  env.ALLOW_PRIVATE_SOURCE_URLS = false;
  try {
    for (const u of ['http://127.0.0.1/', 'http://169.254.169.254/latest/meta-data', 'http://10.0.0.5/', 'http://[::1]/', 'file:///etc/passwd']) {
      await assert.rejects(assertFetchableUrl(u), undefined, u);
    }
  } finally {
    env.ALLOW_PRIVATE_SOURCE_URLS = true;
  }
});

test('rate-limit retry: waits as Gemini asks per minute, gives up on daily quota', async () => {
  const { retryDelayMs, ProviderError } = await import('../ai/index.js');
  const perMinute = new ProviderError('Gemini', 429,
    'You exceeded your current quota ... Quota exceeded for metric: generativelanguage.googleapis.com/embed_content_free_tier_requests, limit: 100, model: gemini-embedding-1.0, description: Embed content requests per minute limit exceeded on Free Tier. Please retry in 46.6403298s.');
  const d = retryDelayMs(perMinute, 0)!;
  assert.ok(d >= 47_000 && d <= 49_000, `delay ${d}`);
  assert.equal(retryDelayMs(new ProviderError('Gemini', 429, 'Embed content requests per day limit exceeded'), 0), null);
  assert.equal(retryDelayMs(new ProviderError('Gemini', 400, 'API key not valid'), 0), null);
  assert.ok(retryDelayMs(new ProviderError('OpenAI', 503, 'overloaded'), 2)! >= 8000);
});

test('WordPress REST records: rendered HTML → text, housekeeping dropped', () => {
  const rec = {
    id: 7, slug: 'about', link: 'https://x.test/about', guid: { rendered: 'https://x.test/?p=7' },
    title: { rendered: 'About &amp; Team' },
    content: { rendered: '<p>We build <strong>web apps</strong>.</p><p>Based in Kochi.</p>', protected: false },
    yoast_head: '<meta name="x">', _links: { self: [{ href: 'x' }] }, class_list: ['page'],
  };
  const text = S.jsonToText(rec).join('\n');
  assert.match(text, /^title: About & Team$/m);
  assert.match(text, /content:\nWe build web apps\.\nBased in Kochi\./);
  assert.doesNotMatch(text, /guid|yoast|_links|class list|<p>/);
});

test('media objects collapse to their label', () => {
  const rec = { title: 'Work', clients: [{ logo: { ID: 4008, filename: 'UPL.svg', url: 'https://x/UPL.svg', alt: 'UPL-Logo', title: 'UPL', mime_type: 'image/svg+xml', width: 302, sizes: { thumbnail: 'https://x/UPL.svg' } } }] };
  const text = S.jsonToText(rec).join('\n');
  assert.match(text, /clients 1 › logo: UPL-Logo/);
  assert.doesNotMatch(text, /filename|mime|sizes|302/);
});

test('llms.txt: .md links become the public page URLs (same site only)', () => {
  const md = '- [Services](https://www.x.test/services.md): what we do\n- [Home](/index.html.md)\n- [Ext](https://other.test/a.md)';
  const out = S.llmsTxtPublicLinks(md, 'https://www.x.test/llms.txt');
  assert.match(out, /\(https:\/\/www\.x\.test\/services\)/);
  assert.match(out, /\(https:\/\/www\.x\.test\/\)/);
  assert.match(out, /\(https:\/\/other\.test\/a\.md\)/);
});
