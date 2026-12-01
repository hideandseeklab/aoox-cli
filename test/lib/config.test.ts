import {expect} from 'chai'
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

import {MissingCredentialsError, normalizeUrl, parseSettingValue, readConfig, readSettings, resolveCredentials, writeConfig, writeSettings} from '../../src/lib/config.js'

describe('config lib', () => {
  describe('normalizeUrl', () => {
    it('drops trailing slashes and surrounding space', () => {
      expect(normalizeUrl(' https://panel.test/// ')).to.equal('https://panel.test')
      expect(normalizeUrl('http://localhost:3001')).to.equal('http://localhost:3001')
    })
  })

  describe('resolveCredentials', () => {
    const file = {token: 'aoox_stored', url: 'https://panel.test'}

    it('uses the stored config when nothing is passed', () => {
      expect(resolveCredentials({file})).to.deep.equal(file)
    })

    it('lets flags and environment win per field', () => {
      expect(resolveCredentials({file, token: 'aoox_flag'})).to.deep.equal({
        token: 'aoox_flag',
        url: 'https://panel.test',
      })
    })

    it('reuses the stored token when the url points at the same panel', () => {
      expect(resolveCredentials({file, url: 'https://panel.test/'})).to.deep.equal(file)
    })

    it('refuses to send the stored token to a different panel', () => {
      expect(() => resolveCredentials({file, url: 'https://evil.test'})).to.throw(
        MissingCredentialsError,
        /No token for https:\/\/evil.test/,
      )
    })

    it('still accepts a different panel when a token comes with it', () => {
      expect(resolveCredentials({file, token: 'aoox_other', url: 'https://evil.test'})).to.deep.equal({
        token: 'aoox_other',
        url: 'https://evil.test',
      })
    })

    it('asks for login when there is nothing at all', () => {
      expect(() => resolveCredentials({file: null})).to.throw(MissingCredentialsError, /panel URL/)
      expect(() => resolveCredentials({file: null, url: 'https://panel.test'})).to.throw(
        MissingCredentialsError,
        /API token/,
      )
    })
  })

  describe('readConfig', () => {
    it('reads an old file (API url only) and a new one with webUrl', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'aoox-cfg-'))
      try {
        await writeFile(join(dir, 'config.json'), JSON.stringify({token: 'aoox_a', url: 'http://localhost:3001/'}))
        expect(await readConfig(dir)).to.deep.equal({token: 'aoox_a', url: 'http://localhost:3001'})
        await writeFile(
          join(dir, 'config.json'),
          JSON.stringify({token: 'aoox_a', url: 'https://api.x.test', webUrl: 'https://x.test/'}),
        )
        expect(await readConfig(dir)).to.deep.equal({token: 'aoox_a', url: 'https://api.x.test', webUrl: 'https://x.test'})
      } finally {
        await rm(dir, {force: true, recursive: true})
      }
    })
  })

describe('settings in the config file', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'aoox-cfg-'))
  })

  afterEach(async () => {
    await rm(dir, {force: true, recursive: true})
  })

  it('defaults to on when there is no file or the file is corrupt', async () => {
    expect((await readSettings(dir)).publicDnsCheck).to.equal(true)
    await writeFile(join(dir, 'config.json'), '{nope')
    expect((await readSettings(dir)).publicDnsCheck).to.equal(true)
  })

  it('set keeps the token and url, and login keeps the setting', async () => {
    await writeConfig(dir, {token: 'aoox_x', url: 'https://p.test'})
    await writeSettings(dir, {publicDnsCheck: false})
    const stored = JSON.parse(await readFile(join(dir, 'config.json'), 'utf8'))
    expect(stored.token).to.equal('aoox_x')
    expect(stored.url).to.equal('https://p.test')
    expect((await readSettings(dir)).publicDnsCheck).to.equal(false)
    expect(await readConfig(dir)).to.deep.equal({token: 'aoox_x', url: 'https://p.test'})

    await writeConfig(dir, {token: 'aoox_y', url: 'https://p.test'})
    expect((await readSettings(dir)).publicDnsCheck).to.equal(false)
    expect((await readConfig(dir))?.token).to.equal('aoox_y')
  })

  it('works before any login', async () => {
    await writeSettings(dir, {publicDnsCheck: false})
    expect(await readConfig(dir)).to.equal(null)
    expect((await readSettings(dir)).publicDnsCheck).to.equal(false)
  })

  it('validates keys and values', () => {
    expect(parseSettingValue('public-dns-check', 'OFF')).to.deep.equal({publicDnsCheck: false})
    expect(parseSettingValue('public-dns-check', 'on')).to.deep.equal({publicDnsCheck: true})
    expect(parseSettingValue('public-dns-check', 'maybe')).to.have.property('error')
    expect(parseSettingValue('nope', 'on')).to.have.property('error')
  })
})
})
