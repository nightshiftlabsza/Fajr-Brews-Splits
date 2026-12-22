const BLOCKED_SUFFIXES = ['.local', '.internal'];

export function parseSafeUrl(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.port !== '') return null;
  if (url.username !== '' || url.password !== '') return null;

  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (host.startsWith('[') || !host.includes('.')) return null;
  if (host === 'localhost' || host.endsWith('.localhost')) return null;
  if (BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix))) return null;
  // The URL parser rewrites 127.1, 2130706433 and 0x7f.1 to dotted numbers, so a numeric last label means an IP address.
  if (/^\d+$/.test(host.slice(host.lastIndexOf('.') + 1))) return null;
  return url;
}
