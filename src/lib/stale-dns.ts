import dns from 'node:dns/promises'
import {isIP} from 'node:net'

export const PUBLIC_RESOLVER = '1.1.1.1'

/** What the two resolvers answered for one host. `stale` = both answered and share no address. */
export interface DnsComparison {
  local: string[]
  public: string[]
  stale: boolean
}

export interface DnsDeps {
  /** Addresses from the operating system's resolver (empty on failure). */
  local: (host: string) => Promise<string[]>
  /** Addresses from the public resolver (empty on failure). */
  public: (host: string) => Promise<string[]>
}

const normalize = (addresses: string[]): string[] => [...new Set(addresses.map((a) => a.toLowerCase()))].sort()

/** Overlap means the cache is fine; with nothing to compare against it is never "stale". */
export function compareAddresses(local: string[], publicAddresses: string[]): DnsComparison {
  const l = normalize(local)
  const p = normalize(publicAddresses)
  const stale = l.length > 0 && p.length > 0 && !l.some((a) => p.includes(a))
  return {local: l, public: p, stale}
}

export const isLocalName = (host: string): boolean => isIP(host) !== 0 || host.toLowerCase() === 'localhost'

const osLookup = async (host: string): Promise<string[]> => {
  const rows = await dns.lookup(host, {all: true})
  return rows.map((row) => row.address)
}

async function publicLookup(host: string): Promise<string[]> {
  const resolver = new dns.Resolver({timeout: 2000, tries: 1})
  resolver.setServers([PUBLIC_RESOLVER])
  const [v4, v6] = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)])
  return [...(v4.status === 'fulfilled' ? v4.value : []), ...(v6.status === 'fulfilled' ? v6.value : [])]
}

const safe = async (run: () => Promise<string[]>, budgetMs: number): Promise<string[]> => {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      run().catch(() => [] as string[]),
      new Promise<string[]>((resolve) => {
        timer = setTimeout(() => resolve([]), budgetMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * Compares the OS resolver with 1.1.1.1 for `host`. Returns `null` without any query for an IP
 * literal or `localhost`. Never throws; a failed lookup gives an empty list (so never "stale").
 */
export async function checkPublicDns(
  host: string,
  deps?: DnsDeps,
  budgetMs = 4000,
): Promise<DnsComparison | null> {
  if (isLocalName(host)) return null
  const resolvers = deps ?? {local: osLookup, public: publicLookup}
  const [local, publicAddresses] = await Promise.all([safe(() => resolvers.local(host), budgetMs), safe(() => resolvers.public(host), budgetMs)])
  return compareAddresses(local, publicAddresses)
}
