import {isIP} from 'node:net'
import tls from 'node:tls'

import {type DnsComparison, PUBLIC_RESOLVER} from './stale-dns.js'

/** The parts of a peer certificate that matter here (a subset of `tls.PeerCertificate`). */
export interface PeerCertLike {
  subject?: {CN?: string | string[]}
  subjectaltname?: string
}

/** Reads the certificate a server presents; `null` when it cannot be read. Never throws. */
export type CertPeek = (host: string, port: number) => Promise<null | PeerCertLike>

/** Certificate errors that can come from a proxy serving a certificate nobody issued for the name. */
const CERT_ERROR_CODES = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
])

const TRAEFIK_DEFAULT = /\.traefik\.default$/i

export const isCertErrorCode = (code: string): boolean => CERT_ERROR_CODES.has(code)

/** True for Traefik's built-in certificate: its subject CN or a SAN is `<hash>.<hash>.traefik.default`. */
export function isTraefikDefaultCert(cert: null | PeerCertLike | undefined): boolean {
  if (!cert) return false
  const names: string[] = [cert.subject?.CN ?? []].flat()
  for (const part of (cert.subjectaltname ?? '').split(',')) {
    const match = /^\s*DNS:(.+)$/i.exec(part)
    if (match) names.push(match[1].trim())
  }

  return names.some((name) => TRAEFIK_DEFAULT.test(name.trim()))
}

/**
 * Handshake only to read the certificate; verification is off because it already
 * failed and nothing is ever written to the socket. Short timeout, never throws.
 */
export function peekCertificate(host: string, port: number, timeoutMs = 3000): Promise<null | PeerCertLike> {
  return new Promise((resolve) => {
    let socket: tls.TLSSocket | undefined
    const finish = (value: null | PeerCertLike) => {
      socket?.destroy()
      resolve(value)
    }

    try {
      socket = tls.connect({
        host,
        port,
        // Verification is skipped on purpose: this socket only reads the certificate names (see above).
        rejectUnauthorized: false,
        servername: isIP(host) === 0 ? host : undefined,
      })
    } catch {
      resolve(null)
      return
    }

    socket.setTimeout(timeoutMs, () => finish(null))
    socket.once('error', () => finish(null))
    socket.once('secureConnect', () => {
      const cert = socket?.getPeerCertificate()
      finish(cert && Object.keys(cert).length > 0 ? cert : null)
    })
  })
}

/**
 * Is a failed https request to `url` explained by Traefik's default certificate?
 * Probes only for certificate error codes on an https URL; any probe failure = false.
 */
export async function servedByTraefikDefault(
  url: string,
  errorCode: string,
  peek: CertPeek = peekCertificate,
): Promise<boolean> {
  if (!isCertErrorCode(errorCode)) return false
  try {
    const target = new URL(url)
    if (target.protocol !== 'https:') return false
    const host = target.hostname.replaceAll(/^\[|\]$/g, '')
    return isTraefikDefaultCert(await peek(host, target.port ? Number(target.port) : 443))
  } catch {
    return false
  }
}

export interface TraefikMessageOptions {
  /** Answer of the public DNS comparison; `null` when it was off, skipped or not run (no 1.1.1.1 query was sent). */
  dns?: DnsComparison | null
  platform?: NodeJS.Platform
}

/** How to flush the local DNS cache, as a phrase that follows "flush it:" / "(...)". `null` = no known command. */
export function flushCommand(platform: NodeJS.Platform): null | string {
  switch (platform) {
    case 'darwin': {
      return 'run `sudo dscacheutil -flushcache; sudo killall -HUP mDNSResponder`'
    }

    case 'linux': {
      return 'run `resolvectl flush-caches` (if your system uses systemd-resolved)'
    }

    case 'win32': {
      return 'run `ipconfig /flushdns` in PowerShell as Administrator'
    }

    default: {
      return null
    }
  }
}

const list = (addresses: string[]): string => (addresses.length > 0 ? addresses.join(', ') : 'nothing')

export function traefikDefaultMessage(host: string, options: TraefikMessageOptions = {}): string {
  const {dns = null, platform = process.platform} = options
  const flush = flushCommand(platform)
  const main = `The registry at ${host} is still served by the proxy's default certificate (no Let's Encrypt certificate for ${host} yet). Check that the proxy runs with a Let's Encrypt email (Settings -> Domain), that ${host} points to this server with DNS only (not Cloudflare-proxied), and that port 80 is reachable; then save the registry domain again. --force only skips this check: docker push will fail with the same certificate error.`
  const note = `Note: to detect this, aoox asked the public resolver ${PUBLIC_RESOLVER} (Cloudflare) for ${host}.
To turn this check off, run: aoox config set public-dns-check off`

  if (dns?.stale) {
    const how = flush ? `Flush it: ${flush}, or wait for the record's TTL to expire.` : "Flush your system's DNS cache, or wait for the record's TTL to expire."
    return `${main}

Your computer resolves ${host} to ${list(dns.local)}, but public DNS (${PUBLIC_RESOLVER}) answers ${list(dns.public)}.
Your local DNS cache is probably stale (e.g. after switching Cloudflare between DNS only and Proxied).
${how}

${note}`
  }

  const short = flush
    ? `If you recently changed this domain's DNS, your computer may still use the old address: flush the DNS cache (${flush}) or wait for the TTL.`
    : `If you recently changed this domain's DNS, your computer may still use the old address: flush your system's DNS cache or wait for the TTL.`
  return dns ? `${main}

${short}

${note}` : `${main}

${short}`
}
