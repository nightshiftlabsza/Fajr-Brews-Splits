import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleCoffeeInfo } from './coffee-info';

const ENV = { SUPABASE_URL: 'https://proj.supabase.co/', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test' };
const PAGE_URL = 'https://dak.example.com/product/cream-donut/';

const DAK_PAGE = `<html><head>
<meta property="og:title" content="Cream Donut &#8211; Dak Coffee Roasters" />
<meta property="og:site_name" content="Dak Coffee Roasters" />
</head><body><h1>Cream Donut</h1>
<div>Origin</div><div>Colombia</div><div>Region</div><div>Pitalito</div>
<div>Producer / Farm</div><div>Produced by Frank Hoyos, Finca El Encanto</div>
<div>Tasting notes</div><div>Cherry Filled Doughnut, Chocolate Milk, Vanilla</div>
<div>Altitude</div><div>1650masl</div><div>Varietal</div><div>Caturra Chiroso</div>
<div>Process</div><div>Yeast Inoculated Natural</div></body></html>`;

function html(body: string, init: ResponseInit = {}): Response {
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' }, ...init });
}

function redirect(to: string): Response {
  return new Response(null, { status: 302, headers: { Location: to } });
}

function request(link: string | null, token: string | null = 'good-token'): Request {
  const url = new URL('https://splits.example.com/api/coffee-info');
  if (link !== null) url.searchParams.set('url', link);
  return new Request(url, token ? { headers: { Authorization: `Bearer ${token}` } } : {});
}

const DNS = 'https://cloudflare-dns.com/dns-query';

function dnsAnswer(address: string): Response {
  return Response.json({ Status: 0, Answer: [{ type: address.includes(':') ? 28 : 1, data: address }] });
}

function isBackgroundCall(input: RequestInfo | URL): boolean {
  const href = String(input);
  return href.startsWith(DNS) || href.includes('/auth/v1/user');
}

function pageCalls(fetchFn: { mock: { calls: unknown[][] } }): string[] {
  return fetchFn.mock.calls.map(([input]) => String(input)).filter((href) => !isBackgroundCall(href));
}

function mockFetch(pages: Record<string, () => Response>, dns: Record<string, () => Response> = {}) {
  return vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const href = String(input);
    if (href.startsWith(DNS)) {
      const query = new URL(href).searchParams;
      const answer = dns[query.get('name') ?? ''];
      if (answer) return answer();
      return query.get('type') === 'A' ? dnsAnswer('93.184.216.34') : Response.json({ Status: 0 });
    }
    if (href === 'https://proj.supabase.co/auth/v1/user') return Response.json({ id: 'user-1' });
    const page = pages[href];
    return page ? page() : new Response('missing', { status: 404 });
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe('handleCoffeeInfo', () => {
  it('returns the coffee details for a signed-in user', async () => {
    const fetchFn = mockFetch({ [PAGE_URL]: () => html(DAK_PAGE) });
    const response = await handleCoffeeInfo(request(PAGE_URL), ENV, fetchFn);

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, max-age=600');
    expect(await response.json()).toEqual({
      name: 'Cream Donut',
      roasterName: 'Dak Coffee Roasters',
      country: 'Colombia',
      region: 'Pitalito',
      producer: 'Produced by Frank Hoyos, Finca El Encanto',
      altitude: '1650masl',
      variety: 'Caturra Chiroso',
      process: 'Yeast Inoculated Natural',
      tastingNotes: ['Cherry Filled Doughnut', 'Chocolate Milk', 'Vanilla'],
      sourceUrl: PAGE_URL,
    });
    const authCall = fetchFn.mock.calls.find(([input]) => String(input).includes('/auth/v1/user'));
    expect(authCall?.[1]).toMatchObject({
      headers: { apikey: 'sb_publishable_test', Authorization: 'Bearer good-token' },
    });
    const pageCall = fetchFn.mock.calls.find(([input]) => String(input) === PAGE_URL);
    expect(pageCall?.[1]).toMatchObject({ redirect: 'manual', headers: { 'User-Agent': 'FajrBrewsSplits/1.0' } });
  });

  it('says so when the server is not set up', async () => {
    const response = await handleCoffeeInfo(request(PAGE_URL), { SUPABASE_URL: ENV.SUPABASE_URL }, mockFetch({}));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Link reading isn't set up yet." });
  });

  it('returns 401 without a token', async () => {
    const fetchFn = mockFetch({ [PAGE_URL]: () => html(DAK_PAGE) });
    const response = await handleCoffeeInfo(request(PAGE_URL, null), ENV, fetchFn);
    expect(response.status).toBe(401);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('returns 401 when Supabase rejects the token', async () => {
    const fetchFn = vi.fn(async () => new Response('{}', { status: 401 }));
    const response = await handleCoffeeInfo(request(PAGE_URL, 'bad-token'), ENV, fetchFn);
    expect(response.status).toBe(401);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('returns 502 when the sign-in check cannot be reached', async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error('offline');
    });
    const response = await handleCoffeeInfo(request(PAGE_URL), ENV, fetchFn);
    expect(response.status).toBe(502);
  });

  it.each([
    ['missing link', null],
    ['http link', 'http://dak.example.com/a'],
    ['localhost', 'https://localhost/a'],
    ['127.0.0.1', 'https://127.0.0.1/a'],
    ['[::1]', 'https://[::1]/a'],
    ['10.0.0.5', 'https://10.0.0.5/a'],
    ['user:pass@host', 'https://user:pass@dak.example.com/a'],
  ])('returns 400 for %s and never fetches it', async (_label, link) => {
    const fetchFn = mockFetch({});
    const response = await handleCoffeeInfo(request(link), ENV, fetchFn);
    expect(response.status).toBe(400);
    expect(pageCalls(fetchFn)).toEqual([]);
  });

  it('follows a safe redirect and reports the final link', async () => {
    const target = 'https://shop.example.com/product/cream-donut/';
    const fetchFn = mockFetch({ [PAGE_URL]: () => redirect('/moved'), 'https://dak.example.com/moved': () => redirect(target), [target]: () => html(DAK_PAGE) });
    const response = await handleCoffeeInfo(request(PAGE_URL), ENV, fetchFn);
    expect(response.status).toBe(200);
    expect((await response.json()).sourceUrl).toBe(target);
  });

  it.each([
    ['a private address', 'https://192.168.1.1/admin'],
    ['localhost', 'https://localhost/x'],
    ['a plain http link', 'http://dak.example.com/x'],
  ])('returns 422 when a redirect goes to %s', async (_label, target) => {
    const fetchFn = mockFetch({ [PAGE_URL]: () => redirect(target) });
    const response = await handleCoffeeInfo(request(PAGE_URL), ENV, fetchFn);
    expect(response.status).toBe(422);
    expect(pageCalls(fetchFn)).not.toContain(target);
  });

  it.each([
    ['a private address', () => dnsAnswer('10.0.0.5')],
    ['loopback', () => dnsAnswer('127.0.0.1')],
    ['a private IPv6 address', () => dnsAnswer('fd00::1')],
    ['an address that cannot be looked up', () => new Response('nope', { status: 500 })],
    ['no address at all', () => Response.json({ Status: 3 })],
  ])('returns 422 without fetching when the name points to %s', async (_label, answer) => {
    const fetchFn = mockFetch({ [PAGE_URL]: () => html(DAK_PAGE) }, { 'dak.example.com': answer });
    const response = await handleCoffeeInfo(request(PAGE_URL), ENV, fetchFn);
    expect(response.status).toBe(422);
    expect(pageCalls(fetchFn)).toEqual([]);
  });

  it('checks the name behind a redirect too', async () => {
    const target = 'https://sneaky.example.net/x';
    const fetchFn = mockFetch(
      { [PAGE_URL]: () => redirect(target), [target]: () => html(DAK_PAGE) },
      { 'sneaky.example.net': () => dnsAnswer('169.254.169.254') },
    );
    const response = await handleCoffeeInfo(request(PAGE_URL), ENV, fetchFn);
    expect(response.status).toBe(422);
    expect(pageCalls(fetchFn)).toEqual([PAGE_URL]);
  });

  it('gives up after 3 redirects', async () => {
    let hops = 0;
    const fetchFn = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      if (String(input).includes('/auth/v1/user')) return Response.json({});
      if (String(input).startsWith(DNS)) return dnsAnswer('93.184.216.34');
      hops += 1;
      return redirect(`https://dak.example.com/hop${hops}`);
    });
    const response = await handleCoffeeInfo(request(PAGE_URL), ENV, fetchFn);
    expect(response.status).toBe(422);
    expect(pageCalls(fetchFn)).toHaveLength(4);
  });

  it('only reads the first 1.5 MB of a huge page', async () => {
    let sent = 0;
    const chunk = new Uint8Array(256 * 1024).fill(32);
    const head = new TextEncoder().encode('<p>Origin</p><p>Brazil</p>');
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(sent === 0 ? head : chunk);
        sent += 1;
      },
    });
    const fetchFn = mockFetch({ [PAGE_URL]: () => new Response(body, { headers: { 'Content-Type': 'text/html' } }) });
    const response = await handleCoffeeInfo(request(PAGE_URL), ENV, fetchFn);
    expect(response.status).toBe(200);
    expect((await response.json()).country).toBe('Brazil');
    expect(sent).toBeLessThanOrEqual(8);
  });

  it('returns 422 for a page that is not html, json or text', async () => {
    const fetchFn = mockFetch({ [PAGE_URL]: () => new Response('Origin: Kenya', { headers: { 'Content-Type': 'application/pdf' } }) });
    const response = await handleCoffeeInfo(request(PAGE_URL), ENV, fetchFn);
    expect(response.status).toBe(422);
  });

  it('returns 422 without page text when nothing is found', async () => {
    const fetchFn = mockFetch({ [PAGE_URL]: () => html('<p>Nothing to see</p>') });
    const response = await handleCoffeeInfo(request(PAGE_URL), ENV, fetchFn);
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "Couldn't read that page." });
  });

  it('returns 422 when the page errors', async () => {
    const fetchFn = mockFetch({ [PAGE_URL]: () => html('oops', { status: 500 }) });
    expect((await handleCoffeeInfo(request(PAGE_URL), ENV, fetchFn)).status).toBe(422);
  });

  it('stops waiting after 8 seconds', async () => {
    vi.useFakeTimers();
    const fetchFn = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/auth/v1/user')) return Promise.resolve(Response.json({}));
      if (String(input).startsWith(DNS)) return Promise.resolve(dnsAnswer('93.184.216.34'));
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    });
    const pending = handleCoffeeInfo(request(PAGE_URL), ENV, fetchFn);
    await vi.advanceTimersByTimeAsync(8000);
    expect((await pending).status).toBe(422);
  });

  it('falls back to the Shopify product data for missing details', async () => {
    const shopUrl = 'https://shop.example.com/products/guji-hambela';
    const productJson = JSON.stringify({
      product: { title: 'Guji Hambela', body_html: '<p>Origin: Ethiopia</p><p>Process: Natural</p>' },
    });
    const fetchFn = mockFetch({
      [shopUrl]: () => html('<meta property="og:title" content="Guji Hambela - Seven Seeds"><meta property="og:site_name" content="Seven Seeds">'),
      'https://shop.example.com/products/guji-hambela.json': () =>
        new Response(productJson, { headers: { 'Content-Type': 'application/json' } }),
    });
    const response = await handleCoffeeInfo(request(shopUrl), ENV, fetchFn);
    expect(await response.json()).toEqual({
      name: 'Guji Hambela',
      roasterName: 'Seven Seeds',
      country: 'Ethiopia',
      process: 'Natural',
      sourceUrl: shopUrl,
    });
  });

  it('does not fetch the Shopify data when the page already has everything', async () => {
    const shopUrl = 'https://dak.example.com/products/cream-donut';
    const fetchFn = mockFetch({ [shopUrl]: () => html(DAK_PAGE) });
    await handleCoffeeInfo(request(shopUrl), ENV, fetchFn);
    expect(pageCalls(fetchFn)).toEqual([shopUrl]);
  });
});
