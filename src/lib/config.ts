import {chmod, mkdir, readFile, writeFile} from 'node:fs/promises'
import {dirname, join} from 'node:path'

/**
 * What `aoox login` stores. The token is a platform API token (`aoox_…`)
 * created in the panel under Settings → Account; it acts as its owner.
 * `url` is always the **API** base URL (what requests go to; files written
 * by older versions hold exactly this). `webUrl` is the dashboard address
 * the user logged in with — absent in old files.
 */
export interface CliConfig {
  token: string
  url: string
  webUrl?: string
}

export const CONFIG_FILE = 'config.json'

/** Lives in oclif's own config dir (`dirname` in package.json → `aoox`). */
export function configPath(configDir: string): string {
  return join(configDir, CONFIG_FILE)
}

/** Trailing slashes would double up once request paths are appended. */
export function normalizeUrl(url: string): string {
  return url.trim().replace(/\/+$/, '')
}

export async function readConfig(configDir: string): Promise<CliConfig | null> {
  const path = configPath(configDir)
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }

  try {
    const parsed = JSON.parse(raw) as Partial<CliConfig>
    if (!parsed.url || !parsed.token) return null
    return {
      token: parsed.token,
      url: normalizeUrl(parsed.url),
      ...(parsed.webUrl ? {webUrl: normalizeUrl(parsed.webUrl)} : {}),
    }
  } catch {
    throw new Error(`Config is corrupt (not valid JSON): ${path}`)
  }
}

export async function writeConfig(configDir: string, config: CliConfig): Promise<string> {
  const path = configPath(configDir)
  await mkdir(dirname(path), {recursive: true})
  // Login rewrites the credentials but keeps the user's settings.
  const raw = await readRawConfig(configDir)
  const settings = isRecord(raw.settings) ? {settings: raw.settings} : {}
  await writeFile(path, `${JSON.stringify({...config, ...settings}, null, 2)}\n`, {mode: 0o600})
  // The mode above only applies when the file is created, so an existing
  // file keeps its old permissions — tighten it explicitly. Windows ACLs
  // do not map onto POSIX modes, so a failure here is not worth reporting.
  try {
    await chmod(path, 0o600)
  } catch {
    /* ignore */
  }

  return path
}

/** Names of the `aoox config` settings and the values each accepts. */
export const SETTING_KEYS = ['public-dns-check'] as const
export type SettingKey = (typeof SETTING_KEYS)[number]

export interface CliSettings {
  /** Compare the local DNS answer with public DNS (1.1.1.1) when the registry certificate is Traefik's default. */
  publicDnsCheck: boolean
}

export const DEFAULT_SETTINGS: CliSettings = {publicDnsCheck: true}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The whole file as stored (credentials and settings alike); `{}` when missing or unreadable. */
async function readRawConfig(configDir: string): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = JSON.parse(await readFile(configPath(configDir), 'utf8'))
    return isRecord(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/** Never throws: a missing, corrupt or odd file just means the defaults. */
export async function readSettings(configDir: string): Promise<CliSettings> {
  const raw = await readRawConfig(configDir)
  const stored = isRecord(raw.settings) ? raw.settings : {}
  return {publicDnsCheck: typeof stored.publicDnsCheck === 'boolean' ? stored.publicDnsCheck : DEFAULT_SETTINGS.publicDnsCheck}
}

export function parseSettingValue(key: string, value: string): {error: string} | {publicDnsCheck: boolean} {
  if (key !== 'public-dns-check') {
    return {error: `Unknown setting "${key}". Available: ${SETTING_KEYS.join(', ')}.`}
  }

  const v = value.trim().toLowerCase()
  if (v === 'on') return {publicDnsCheck: true}
  if (v === 'off') return {publicDnsCheck: false}
  return {error: `Invalid value "${value}" for ${key}. Use on or off.`}
}

/** Merges one setting into the file; credentials and other keys stay as they are. */
export async function writeSettings(configDir: string, settings: Partial<CliSettings>): Promise<string> {
  const path = configPath(configDir)
  const raw = await readRawConfig(configDir)
  const current = isRecord(raw.settings) ? raw.settings : {}
  await mkdir(dirname(path), {recursive: true})
  await writeFile(path, `${JSON.stringify({...raw, settings: {...current, ...settings}}, null, 2)}
`, {mode: 0o600})
  try {
    await chmod(path, 0o600)
  } catch {
    /* ignore */
  }

  return path
}

export class MissingCredentialsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MissingCredentialsError'
  }
}

export interface CredentialInput {
  /** Stored config, or null when the user has never logged in. */
  file: CliConfig | null
  /** From `--token` / `AOOX_TOKEN`. */
  token?: string
  /** From `--url` / `AOOX_URL`. */
  url?: string
}

/**
 * Flags and environment win over the stored config, per field — except that
 * a stored token is never sent to a *different* panel than the one it was
 * saved for: pointing `--url` somewhere else without passing a token would
 * hand that host a working credential.
 */
export function resolveCredentials({file, token, url}: CredentialInput): CliConfig {
  const resolvedUrl = normalizeUrl(url ?? file?.url ?? '')
  if (!resolvedUrl) {
    throw new MissingCredentialsError('No panel URL yet. Run `aoox login` first.')
  }

  let resolvedToken = token?.trim()
  if (!resolvedToken && file) {
    const sameHost = !url || normalizeUrl(url) === normalizeUrl(file.url)
    if (sameHost) resolvedToken = file.token
  }

  if (!resolvedToken) {
    throw new MissingCredentialsError(
      url && file
        ? `No token for ${resolvedUrl} (the stored token belongs to ${normalizeUrl(file.url)}). Pass --token, or log in to that URL.`
        : 'No API token yet. Run `aoox login` first.',
    )
  }

  return {token: resolvedToken, url: resolvedUrl}
}
