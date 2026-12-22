import type { CoffeeInfo } from './coffeeInfoParser';
import { supabase } from './supabase';

const BAD_LINK = "That doesn't look like a web link.";
const UNREADABLE = "Couldn't read that page. You can type the details in yourself.";
const OFFLINE = "Couldn't connect. Check your internet and try again.";
const NOT_SET_UP = "Reading links isn't switched on yet. You can type the details in yourself.";
const SIGN_IN = 'Sign in again and retry.';

function toWebLink(raw: string): string | null {
  const text = raw.trim();
  if (!text || /\s/.test(text)) return null;
  const withScheme = /^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.hostname.includes('.')) return null;
    url.protocol = 'https:';
    return url.href;
  } catch {
    return null;
  }
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function readInfo(body: unknown): CoffeeInfo {
  const raw = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const notes = Array.isArray(raw.tastingNotes)
    ? raw.tastingNotes.map(text).filter((note): note is string => note !== undefined)
    : [];
  return {
    name: text(raw.name),
    roasterName: text(raw.roasterName),
    country: text(raw.country),
    region: text(raw.region),
    producer: text(raw.producer),
    altitude: text(raw.altitude),
    variety: text(raw.variety),
    process: text(raw.process),
    tastingNotes: notes.length > 0 ? notes : undefined,
    sourceUrl: text(raw.sourceUrl) ?? '',
  };
}

export async function fetchCoffeeInfo(rawLink: string): Promise<CoffeeInfo> {
  const link = toWebLink(rawLink);
  if (!link) throw new Error(BAD_LINK);

  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error(SIGN_IN);

  let response: Response;
  try {
    response = await fetch(`/api/coffee-info?url=${encodeURIComponent(link)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new Error(OFFLINE);
  }
  if (response.status === 401) throw new Error(SIGN_IN);
  if (response.status === 500) throw new Error(NOT_SET_UP);
  if (!response.ok) throw new Error(UNREADABLE);

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error(UNREADABLE);
  }
  const info = readInfo(body);
  return { ...info, sourceUrl: info.sourceUrl || link };
}
