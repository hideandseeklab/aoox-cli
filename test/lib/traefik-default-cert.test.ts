import {expect} from 'chai'

import {manifestExistsAnywhere, RegistryCheckError} from '../../src/lib/registry-check.js'
import {type CertPeek, isTraefikDefaultCert, servedByTraefikDefault, traefikDefaultMessage} from '../../src/lib/traefik-default-cert.js'

const DEFAULT_CERT = {
  subject: {CN: '0f1e2d3c.4b5a6978.traefik.default'},
  subjectaltname: 'DNS:0f1e2d3c.4b5a6978.traefik.default',
}

const peekDefault = async () => DEFAULT_CERT

async function withFetchError(run: () => Promise<void>) {
  const original = globalThis.fetch
  globalThis.fetch = (async () => {
    const cause = Object.assign(new Error('self-signed certificate; try --use-system-ca'), {code: 'DEPTH_ZERO_SELF_SIGNED_CERT'})
    throw new TypeError('fetch failed', {cause})
  }) as unknown as typeof fetch
  try {
    await run()
  } finally {
    globalThis.fetch = original
  }
}

async function rejection(peek: CertPeek): Promise<RegistryCheckError> {
  let caught: unknown
  await withFetchError(async () => {
    try {
      await manifestExistsAnywhere(["https://reg.example.com"], {repo: "x", tag: "1"}, peek)
    } catch (error) {
      caught = error
    }
  })
  expect(caught).to.be.instanceOf(RegistryCheckError)
  return caught as RegistryCheckError
}

describe('traefik default certificate', () => {
describe('isTraefikDefaultCert', () => {
  it('matches the CN or a SAN ending in .traefik.default', () => {
    expect(isTraefikDefaultCert(DEFAULT_CERT)).to.equal(true)
    expect(isTraefikDefaultCert({subject: {CN: 'x.traefik.default'}})).to.equal(true)
    expect(isTraefikDefaultCert({subject: {CN: 'other'}, subjectaltname: 'DNS:a.com, DNS:h.h.TRAEFIK.DEFAULT'})).to.equal(true)
  })

  it('rejects other certificates and missing data', () => {
    expect(isTraefikDefaultCert({subject: {CN: 'reg.example.com'}, subjectaltname: 'DNS:reg.example.com'})).to.equal(false)
    expect(isTraefikDefaultCert({subject: {CN: 'traefik.default.example.com'}})).to.equal(false)
    expect(isTraefikDefaultCert({})).to.equal(false)
    expect(isTraefikDefaultCert(null)).to.equal(false)
  })
})

describe('servedByTraefikDefault', () => {
  it('is true for a certificate error plus the default cert', async () => {
    expect(await servedByTraefikDefault('https://r.example.com', 'DEPTH_ZERO_SELF_SIGNED_CERT', peekDefault)).to.equal(true)
  })

  it('passes host and port to the probe', async () => {
    let seen = ''
    await servedByTraefikDefault('https://r.example.com:5443', 'SELF_SIGNED_CERT_IN_CHAIN', async (h, p) => {
      seen = `${h}:${p}`
      return null
    })
    expect(seen).to.equal('r.example.com:5443')
  })

  it('is false for non-certificate errors, http urls, other certs and probe failures', async () => {
    expect(await servedByTraefikDefault('https://r.example.com', 'ECONNREFUSED', peekDefault)).to.equal(false)
    expect(await servedByTraefikDefault('http://r.example.com', 'DEPTH_ZERO_SELF_SIGNED_CERT', peekDefault)).to.equal(false)
    expect(
      await servedByTraefikDefault('https://r.example.com', 'DEPTH_ZERO_SELF_SIGNED_CERT', async () => ({subject: {CN: 'ca'}})),
    ).to.equal(false)
    expect(
      await servedByTraefikDefault('https://r.example.com', 'DEPTH_ZERO_SELF_SIGNED_CERT', async () => {
        throw new Error('boom')
      }),
    ).to.equal(false)
    expect(await servedByTraefikDefault('not a url', 'DEPTH_ZERO_SELF_SIGNED_CERT', peekDefault)).to.equal(false)
  })
})

describe('manifestExistsAnywhere with a self-signed registry', () => {
  it("names the proxy default certificate and drops the --use-system-ca hint", async () => {
    const err = await rejection(async () => DEFAULT_CERT)
    expect(err.traefikDefault).to.equal(true)
    expect(err.message).to.contain("reg.example.com is still served by the proxy")
    expect(err.message).to.contain("DNS only")
    expect(err.message).to.not.contain("use-system-ca")
  })

  it("keeps the old message for another certificate", async () => {
    const err = await rejection(async () => ({subject: {CN: "My CA"}}))
    expect(err.traefikDefault).to.equal(false)
    expect(err.message).to.contain("could not reach the registry at https://reg.example.com (self-signed certificate")
  })
})

describe('traefikDefaultMessage and the public DNS check', () => {
  const stale = {local: ['104.21.1.1'], public: ['203.0.113.10'], stale: true}
  const same = {local: ['203.0.113.10'], public: ['203.0.113.10'], stale: false}

  it('stale: names both answers, the flush command and the 1.1.1.1 note', () => {
    const m = traefikDefaultMessage('reg.example.com', {dns: stale, platform: 'win32'})
    expect(m).to.contain('is still served by the proxy')
    expect(m).to.contain('Your computer resolves reg.example.com to 104.21.1.1, but public DNS (1.1.1.1) answers 203.0.113.10.')
    expect(m).to.contain('Your local DNS cache is probably stale')
    expect(m).to.contain('Flush it: run `ipconfig /flushdns` in PowerShell as Administrator, or wait for the record')
    expect(m).to.contain('aoox asked the public resolver 1.1.1.1 (Cloudflare) for reg.example.com')
    expect(m).to.contain('aoox config set public-dns-check off')
  })

  it('not stale: short line plus the note', () => {
    const m = traefikDefaultMessage('reg.example.com', {dns: same, platform: 'darwin'})
    expect(m).to.not.contain('Your computer resolves')
    expect(m).to.contain('sudo dscacheutil -flushcache; sudo killall -HUP mDNSResponder')
    expect(m).to.contain('aoox asked the public resolver')
  })

  it('off or not run: short line only, no 1.1.1.1 note', () => {
    const m = traefikDefaultMessage('reg.example.com', {dns: null, platform: 'linux'})
    expect(m).to.contain('resolvectl flush-caches')
    expect(m).to.contain('systemd-resolved')
    expect(m).to.not.contain('1.1.1.1')
    expect(m).to.not.contain('Note:')
  })

  it('unknown platform falls back to a generic hint', () => {
    expect(traefikDefaultMessage('r.example.com', {platform: 'freebsd'})).to.contain("flush your system's DNS cache or wait")
    expect(traefikDefaultMessage('r.example.com', {dns: stale, platform: 'freebsd'})).to.contain("Flush your system's DNS cache, or wait")
  })

  it('manifestExistsAnywhere calls the DNS check only when given, and only for the traefik cert', async () => {
    let calls: string[] = []
    const dnsCheck = async (host: string) => {
      calls.push(host)
      return stale
    }

    await withFetchError(async () => {
      const run = async (peek: CertPeek, check?: typeof dnsCheck) => {
        try {
          await manifestExistsAnywhere(['https://reg.example.com'], {repo: 'x', tag: '1'}, peek, check)
        } catch (error) {
          return error as RegistryCheckError
        }

        throw new Error('expected a rejection')
      }

      const withDns = await run(peekDefault, dnsCheck)
      expect(withDns.message).to.contain('public DNS (1.1.1.1) answers 203.0.113.10')
      expect(calls).to.deep.equal(['reg.example.com'])

      calls = []
      const off = await run(peekDefault)
      expect(off.message).to.not.contain('1.1.1.1')
      expect(calls).to.deep.equal([])

      const other = await run(async () => ({subject: {CN: 'other'}}), dnsCheck)
      expect(other.traefikDefault).to.equal(false)
      expect(calls).to.deep.equal([])
    })
  })

  it('a DNS check that throws still gives the plain message', async () => {
    await withFetchError(async () => {
      let err: RegistryCheckError | undefined
      try {
        await manifestExistsAnywhere(['https://reg.example.com'], {repo: 'x', tag: '1'}, peekDefault, async () => {
          throw new Error('boom')
        })
      } catch (error) {
        err = error as RegistryCheckError
      }

      expect(err?.traefikDefault).to.equal(true)
      expect(err?.message).to.not.contain('1.1.1.1')
    })
  })
})
})
