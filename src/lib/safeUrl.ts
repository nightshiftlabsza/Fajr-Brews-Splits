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

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b, c] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

export function isPrivateAddress(ip: string): boolean {
  const address = ip.toLowerCase();
  if (!address.includes(':')) return isPrivateIpv4(address);
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(address);
  if (mapped) return isPrivateIpv4(mapped[1]);
  return address === '::' || address === '::1' || /^f[cd]/.test(address) || /^fe[89ab]/.test(address) || address.startsWith('::ffff:');
}

type FetchFn = typeof fetch;

interface DnsAnswer {
  type: number;
  data: string;
}

async function lookup(host: string, type: 'A' | 'AAAA', fetchFn: FetchFn, signal?: AbortSignal): Promise<DnsAnswer[] | null> {
  const response = await fetchFn(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, {
    headers: { Accept: 'application/dns-json' },
    signal,
  });
  if (!response.ok) return null;
  const body = (await response.json()) as { Status?: number; Answer?: DnsAnswer[] };
  return body.Status === 0 || body.Status === 3 ? (body.Answer ?? []) : null;
}

// Workers have no DNS API, so ask Cloudflare's DNS-over-HTTPS service. Any lookup failure counts as unsafe.
export async function resolvesToPublicAddress(host: string, fetchFn: FetchFn, signal?: AbortSignal): Promise<boolean> {
  try {
    const results = await Promise.all([lookup(host, 'A', fetchFn, signal), lookup(host, 'AAAA', fetchFn, signal)]);
    if (results.some((answers) => answers === null)) return false;
    const addresses = results.flatMap((answers) => answers ?? []).filter((answer) => answer.type === 1 || answer.type === 28);
    return addresses.length > 0 && addresses.every((answer) => !isPrivateAddress(answer.data));
  } catch {
    return false;
  }
}
