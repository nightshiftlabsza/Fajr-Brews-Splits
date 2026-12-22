import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getSession = vi.fn();
vi.mock('./supabase', () => ({ supabase: { auth: { getSession: () => getSession() } } }));

import { fetchCoffeeInfo } from './coffeeInfoClient';

const fetchMock = vi.fn();

function reply(status: number, body: unknown = {}): Response {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  getSession.mockResolvedValue({ data: { session: { access_token: 'token-1' } } });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
  getSession.mockReset();
});

describe('fetchCoffeeInfo', () => {
  it('sends the link with the signed-in token and returns what the page says', async () => {
    fetchMock.mockResolvedValue(reply(200, {
      name: 'Daye Bensa', country: 'Ethiopia', tastingNotes: ['peach', ' ', 'jasmine'],
      sourceUrl: 'https://shop.example.com/p/daye',
    }));

    const info = await fetchCoffeeInfo('https://shop.example.com/p/daye');

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/coffee-info?url=https%3A%2F%2Fshop.example.com%2Fp%2Fdaye',
      { headers: { Authorization: 'Bearer token-1' } },
    );
    expect(info).toMatchObject({
      name: 'Daye Bensa',
      country: 'Ethiopia',
      tastingNotes: ['peach', 'jasmine'],
      sourceUrl: 'https://shop.example.com/p/daye',
    });
  });

  it('adds https to a pasted address that has none, and upgrades http', async () => {
    fetchMock.mockImplementation(async () => reply(200, { name: 'A' }));
    await fetchCoffeeInfo(' shop.example.com/p/a ');
    await fetchCoffeeInfo('http://shop.example.com/p/b');
    expect(fetchMock.mock.calls[0][0]).toContain(encodeURIComponent('https://shop.example.com/p/a'));
    expect(fetchMock.mock.calls[1][0]).toContain(encodeURIComponent('https://shop.example.com/p/b'));
  });

  it.each(['', 'hello there', 'coffee', 'ftp://shop.example.com/a', 'javascript:alert(1)'])(
    'rejects %j without calling the server',
    async (text) => {
      await expect(fetchCoffeeInfo(text)).rejects.toThrow("That doesn't look like a web link.");
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('asks the person to sign in when there is no session or the server says so', async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    await expect(fetchCoffeeInfo('https://shop.example.com/a')).rejects.toThrow('Sign in again and retry.');
    expect(fetchMock).not.toHaveBeenCalled();

    getSession.mockResolvedValue({ data: { session: { access_token: 'old' } } });
    fetchMock.mockResolvedValue(reply(401, { error: 'Please sign in again.' }));
    await expect(fetchCoffeeInfo('https://shop.example.com/a')).rejects.toThrow('Sign in again and retry.');
  });

  it('says the page could not be read for unreadable pages and bad replies', async () => {
    const message = "Couldn't read that page. You can type the details in yourself.";
    fetchMock.mockResolvedValueOnce(reply(422, { error: "Couldn't read that page." }));
    await expect(fetchCoffeeInfo('https://shop.example.com/a')).rejects.toThrow(message);
    fetchMock.mockResolvedValueOnce(new Response('<html>', { status: 200 }));
    await expect(fetchCoffeeInfo('https://shop.example.com/a')).rejects.toThrow(message);
  });

  it('tells a lost connection and a missing setup apart from an unreadable page', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    await expect(fetchCoffeeInfo('https://shop.example.com/a')).rejects.toThrow("Couldn't connect. Check your internet and try again.");
    fetchMock.mockResolvedValueOnce(reply(500, { error: "Link reading isn't set up yet." }));
    await expect(fetchCoffeeInfo('https://shop.example.com/a')).rejects.toThrow("Reading links isn't switched on yet.");
  });
});
