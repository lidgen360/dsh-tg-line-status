/**
 * Host half of the Telegram line status widget.
 *
 * Serves one JSON snapshot on `GET /dsh-tg/status` for the browser widget:
 * whether the bridge bot answers the Bot API, how fast, and which chats the
 * bridge already knows. The answer is cached briefly so an open page polling
 * the widget never turns into a Bot API flood.
 * @module @local/tg-line-status
 */
import { readFile, stat } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { homedir } from 'node:os'
import { join } from 'node:path'

const execFileAsync = promisify(execFile)

/** Loader plugin name used in diagnostics. */
export const name = 'tg-line-status'

/** The widget needs a browser transport to answer on. */
export const inject = ['webServer']

/** Route the widget polls. */
const STATUS_PATH = '/dsh-tg/status'

/** Bridge credentials and durable state, written by the bridge itself. */
const TOKEN_FILE = join(homedir(), '.dsh', 'secrets', 'telegram-bridge', 'token')
const STATE_FILE = join(homedir(), '.dsh', 'state', 'telegram-bridge', 'state.json')

/** Snapshot freshness window; a burst of pollers shares one Bot API probe. */
const CACHE_MS = 10_000

/** A probe that hangs longer than this counts as a dead line. */
const PROBE_TIMEOUT_MS = 15_000

/**
 * Read one small text file, treating every failure as "absent".
 * @param {string} path - file to read.
 * @returns {Promise<string>} trimmed contents, or an empty string.
 */
const readText = async path => {
  try {
    return (await readFile(path, 'utf8')).trim()
  } catch {
    return ''
  }
}

/**
 * Read durable bridge state, treating every failure as "absent".
 * @param {string} path - JSON file to read.
 * @returns {Promise<object | undefined>} parsed value, or undefined.
 */
const readJson = async path => {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return undefined
  }
}

/** One cached snapshot for the widget. */
let cache = { at: 0, value: undefined }

/**
 * Ask the Bot API for the bot identity and time the round trip.
 * @param {string} token - bridge bot token.
 * @returns {Promise<{ok: boolean, latencyMs: number, bot?: object, error?: string}>} probe outcome.
 */
const probeBot = async token => {
  const started = Date.now()
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
    const body = await response.json().catch(() => undefined)
    const latencyMs = Date.now() - started
    if (body?.ok !== true) {
      const reason = typeof body?.description === 'string' ? body.description : `HTTP ${response.status}`
      return { ok: false, latencyMs, error: reason }
    }
    const bot = body.result ?? {}
    return { ok: true, latencyMs, bot: { id: bot.id, username: bot.username, firstName: bot.first_name } }
  } catch (error) {
    return { ok: false, latencyMs: Date.now() - started, error: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Build the widget snapshot from the bridge files plus one Bot API probe.
 * @returns {Promise<object>} JSON-serializable snapshot.
 */
/** Жив ли MTProto-релей (@leadmanager360): systemd-юнит tim-relay. */
const probeRelay = async () => {
  try {
    const { stdout } = await execFileAsync('systemctl', ['is-active', 'tim-relay'], { timeout: 5_000 })
    return { active: stdout.trim() === 'active' }
  } catch (error) {
    return { active: false, error: error instanceof Error ? error.message : String(error) }
  }
}

const collect = async () => {
  const token = await readText(TOKEN_FILE)
  const state = await readJson(STATE_FILE)
  const chats = state?.chats && typeof state.chats === 'object' ? Object.keys(state.chats) : []

  let lastActivityAt
  try {
    const info = await stat(STATE_FILE)
    lastActivityAt = info.mtimeMs
  } catch {
    lastActivityAt = undefined
  }

  const snapshot = {
    checkedAt: Date.now(),
    configured: token.length > 0,
    chats: { total: chats.length, ids: chats },
    offset: typeof state?.offset === 'number' ? state.offset : undefined,
    lastAnnounceAt: typeof state?.lastAnnounce === 'number' ? state.lastAnnounce : undefined,
    lastStateWriteAt: lastActivityAt,
  }

  if (token.length === 0) {
    return { ...snapshot, ok: false, error: 'token file is missing' }
  }
  const relay = await probeRelay()
  // Одна проба может попасть на джиттер Xray: второй заход через полсекунды.
  let bot = await probeBot(token)
  if (bot.ok !== true) {
    await new Promise(resolve => setTimeout(resolve, 300))
    const retry = await probeBot(token)
    if (retry.ok === true) bot = retry
  }
  // Линия считается живой только когда живы обе половины: Bot API моста и MTProto-релей.
  const ok = bot.ok === true && relay.active === true
  const error = bot.ok !== true
    ? bot.error
    : relay.active !== true
      ? 'MTProto-релей tim-relay не активен'
      : undefined
  return { ...snapshot, ...bot, relay, ok, ...(error === undefined ? {} : { error }) }
}

/**
 * Serve the cached snapshot, refreshing it when it is older than {@link CACHE_MS}.
 * @returns {Promise<object>} the snapshot to serialize.
 */
const snapshot = async () => {
  const now = Date.now()
  if (cache.value !== undefined && now - cache.at < CACHE_MS) return cache.value
  const value = await collect()
  cache = { at: now, value }
  return value
}

/**
 * Write one JSON response with no-store caching.
 * @param {import('node:http').ServerResponse} res - response to own.
 * @param {number} status - HTTP status code.
 * @param {object} payload - JSON body.
 */
const sendJson = (res, status, payload) => {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

/**
 * Mount the status route for the lifetime of this plugin row.
 * @param {object} ctx - Cordis Host context.
 */
export const apply = ctx => {
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: STATUS_PATH,
        handler: async (req, res) => {
          if (req.method !== 'GET' && req.method !== 'HEAD') {
            sendJson(res, 405, { ok: false, error: 'method not allowed' })
            return
          }
          try {
            sendJson(res, 200, await snapshot())
          } catch (error) {
            sendJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
          }
        },
      }),
    'tg-line-status: status route',
  )
}
