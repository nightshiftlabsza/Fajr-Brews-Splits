import type { CoffeeInfo, CoffeeInfoFields } from '../../src/lib/coffeeInfoParser';
import {
  hasCoffeeDetails,
  lacksDetails,
  mergeCoffeeFields,
  parseCoffeePage,
  parseShopifyProduct,
} from '../../src/lib/coffeeInfoParser';
import { parseSafeUrl, resolvesToPublicAddress } from '../../src/lib/safeUrl';

interface Env {
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
}

type FetchFn = typeof fetch;

const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 8000;
const MAX_BYTES = 1.5 * 1024 * 1024;
const ALLOWED_TYPES = /^(text\/|application\/(json|xhtml\+xml|[\w.+-]+\+json))/i;
const REDIRECT_STATUSES = [301, 302, 303, 307, 308];

function json(body: unknown, status: number, cacheControl: string): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': cacheControl } });
}

function fail(error: string, status: number): Response {
  return json({ error }, status, 'no-store');
}

async function readCapped(response: Response): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    const room = MAX_BYTES - total;
    chunks.push(value.length > room ? value.subarray(0, room) : value);
    total += Math.min(value.length, room);
  }
  await reader.cancel();
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder().decode(bytes);
}

async function readPage(start: URL, fetchFn: FetchFn): Promise<{ url: URL; body: string } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    let url = start;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      if (!(await resolvesToPublicAddress(url.hostname, fetchFn, controller.signal))) return null;
      const response = await fetchFn(url.href, {
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'FajrBrewsSplits/1.0',
          Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,text/plain;q=0.8',
        },
      });
      if (REDIRECT_STATUSES.includes(response.status)) {
        const location = response.headers.get('Location');
        const next = location ? parseSafeUrl(new URL(location, url).href) : null;
        if (!next) return null;
        url = next;
        continue;
      }
      if (!response.ok || !ALLOWED_TYPES.test(response.headers.get('Content-Type') ?? '')) return null;
      return { url, body: await readCapped(response) };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function isSignedIn(request: Request, env: Required<Env>, fetchFn: FetchFn): Promise<boolean | null> {
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1];
  if (!token) return false;
  try {
    const response = await fetchFn(`${env.SUPABASE_URL.replace(/\/+$/, '')}/auth/v1/user`, {
      headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.ok) return true;
    return response.status === 401 || response.status === 403 ? false : null;
  } catch {
    return null;
  }
}

export async function handleCoffeeInfo(request: Request, env: Env, fetchFn: FetchFn): Promise<Response> {
  if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) {
    return fail("Link reading isn't set up yet.", 500);
  }
  const signedIn = await isSignedIn(
    request,
    { SUPABASE_URL: env.SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY: env.SUPABASE_PUBLISHABLE_KEY },
    fetchFn,
  );
  if (signedIn === null) return fail("Couldn't check your sign-in. Try again.", 502);
  if (!signedIn) return fail('Please sign in again.', 401);

  const link = parseSafeUrl(new URL(request.url).searchParams.get('url') ?? '');
  if (!link) return fail("That link doesn't look right.", 400);

  const info = await readCoffeeLink(link, fetchFn);
  if (!info) return fail("Couldn't read that page.", 422);
  return json(info, 200, 'private, max-age=600');
}

export async function readCoffeeLink(link: URL, fetchFn: FetchFn): Promise<CoffeeInfo | null> {
  const page = await readPage(link, fetchFn);
  if (!page) return null;

  const fromPage = parseCoffeePage(page.body, page.url.hostname);
  let fromShopify: CoffeeInfoFields = {};
  const handle = /\/products\/([^/]+)/.exec(page.url.pathname)?.[1];
  if (handle && !handle.endsWith('.json') && lacksDetails(fromPage)) {
    const shopify = await readPage(new URL(`/products/${handle}.json`, page.url.origin), fetchFn);
    if (shopify) fromShopify = parseShopifyProduct(shopify.body);
  }

  const fields = mergeCoffeeFields(fromPage, fromShopify);
  return hasCoffeeDetails(fields, page.url.pathname) ? { ...fields, sourceUrl: page.url.href } : null;
}

export const onRequestGet = (context: { request: Request; env: Env }): Promise<Response> =>
  handleCoffeeInfo(context.request, context.env, fetch);
