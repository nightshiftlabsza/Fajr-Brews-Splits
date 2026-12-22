import { describe, expect, it } from 'vitest';
import { parseSafeUrl } from './safeUrl';

describe('parseSafeUrl', () => {
  it('accepts a normal https link', () => {
    expect(parseSafeUrl('https://dakcoffeeroasters.co.za/product/cream-donut/')?.hostname).toBe('dakcoffeeroasters.co.za');
    expect(parseSafeUrl('https://shop.example.com:443/products/x')).not.toBeNull();
  });

  it.each([
    ['http link', 'http://example.com/a'],
    ['no link', ''],
    ['not a link', 'cream donut'],
    ['other port', 'https://example.com:8443/a'],
    ['username and password', 'https://user:pass@example.com/a'],
    ['username only', 'https://user@example.com/a'],
    ['no dot in name', 'https://intranet/a'],
    ['localhost', 'https://localhost/a'],
    ['localhost with dot', 'https://localhost./a'],
    ['sub-localhost', 'https://app.localhost/a'],
    ['.local', 'https://printer.local/a'],
    ['.internal', 'https://db.internal/a'],
    ['ipv4', 'https://127.0.0.1/a'],
    ['private ipv4', 'https://10.0.0.5/a'],
    ['short ipv4', 'https://127.1/a'],
    ['whole-number ipv4', 'https://2130706433/a'],
    ['hex ipv4', 'https://0x7f.0.0.1/a'],
    ['ipv6', 'https://[::1]/a'],
    ['ipv6 mapped', 'https://[::ffff:10.0.0.5]/a'],
    ['file link', 'file:///etc/passwd'],
  ])('rejects %s', (_label, link) => {
    expect(parseSafeUrl(link)).toBeNull();
  });
});
