import {
  createHash,
  randomBytes,
  randomUUID,
  scrypt as scryptCallback,
  timingSafeEqual,
} from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { lookup } from 'node:dns'
import { createServer } from 'node:http'
import { isIP } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import http from 'node:http'
import https from 'node:https'
import ipaddr from 'ipaddr.js'

const port = Number(process.env.PORT ?? 3001)
const dataPath = join(dirname(fileURLToPath(import.meta.url)), 'data', 'monitors.json')
const authDataPath = join(dirname(fileURLToPath(import.meta.url)), 'data', 'auth.json')
const responseTimeDegradedThresholdMs = 2000
const maxChecksPerMonitor = 5000
const sessionLifetimeMs = 30 * 24 * 60 * 60 * 1000
const passwordHashBytes = 64
const scrypt = promisify(scryptCallback)
const monitors = await loadMonitors()
const authData = await loadAuthData()
const scheduledChecks = new Map()
const checksInFlight = new Set()
const authAttempts = new Map()
let writes = Promise.resolve()
let authWrites = Promise.resolve()

class ClientError extends Error {
  constructor(message, statusCode = 400) {
    super(message)
    this.statusCode = statusCode
  }
}

async function loadMonitors() {
  try {
    const contents = await readFile(dataPath, 'utf8')
    const saved = JSON.parse(contents)
    if (!Array.isArray(saved)) throw new Error('Monitor store has an invalid format')
    return saved
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

async function persistMonitors() {
  const snapshot = JSON.stringify(monitors, null, 2)
  writes = writes.catch(() => undefined).then(async () => {
    await mkdir(dirname(dataPath), { recursive: true })
    const temporaryPath = `${dataPath}.tmp`
    await writeFile(temporaryPath, snapshot, 'utf8')
    await rename(temporaryPath, dataPath)
  })
  return writes
}

async function loadAuthData() {
  try {
    const contents = await readFile(authDataPath, 'utf8')
    const saved = JSON.parse(contents)
    if (!Array.isArray(saved.users) || !Array.isArray(saved.sessions)) {
      throw new Error('Authentication store has an invalid format')
    }
    return saved
  } catch (error) {
    if (error.code === 'ENOENT') return { users: [], sessions: [] }
    throw error
  }
}

async function persistAuthData() {
  authWrites = authWrites.catch(() => undefined).then(async () => {
    await mkdir(dirname(authDataPath), { recursive: true })
    const temporaryPath = `${authDataPath}.tmp`
    await writeFile(temporaryPath, JSON.stringify(authData, null, 2), 'utf8')
    await rename(temporaryPath, authDataPath)
  })
  return authWrites
}

function safeUser(user) {
  return { id: user.id, name: user.name, email: user.email, isAdmin: isAdminEmail(user.email) }
}

function isAdminEmail(email) {
  const allowedEmails = (process.env.WATCHTOWER_ADMIN_EMAILS ?? '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean)
  return allowedEmails.includes(email.toLowerCase())
}

function normalizeEmail(value) {
  const email = String(value ?? '').trim().toLowerCase()
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ClientError('Enter a valid email address.')
  }
  return email
}

function parseCookies(request) {
  const cookies = new Map()
  for (const part of (request.headers.cookie ?? '').split(';')) {
    const separator = part.indexOf('=')
    if (separator > 0) {
      try {
        cookies.set(part.slice(0, separator).trim(), decodeURIComponent(part.slice(separator + 1).trim()))
      } catch {
        continue
      }
    }
  }
  return cookies
}

function hashSessionToken(token) {
  return createHash('sha256').update(token).digest('hex')
}

async function createSession(user, response) {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = Date.now() + sessionLifetimeMs
  authData.sessions = authData.sessions.filter((session) => session.expiresAt > Date.now())
  authData.sessions.push({
    tokenHash: hashSessionToken(token),
    userId: user.id,
    expiresAt,
  })
  await persistAuthData()
  const secure = process.env.WATCHTOWER_COOKIE_SECURE === 'true'
    || (process.env.WATCHTOWER_COOKIE_SECURE !== 'false' && process.env.NODE_ENV === 'production')
  response.setHeader(
    'Set-Cookie',
    `watchtower_session=${encodeURIComponent(token)}; HttpOnly; SameSite=None; Path=/; Max-Age=${Math.floor(sessionLifetimeMs / 1000)}${secure ? '; Secure' : ''}`,
  )
}

function clearSessionCookie(response) {
  const secure = process.env.WATCHTOWER_COOKIE_SECURE === 'true'
    || (process.env.WATCHTOWER_COOKIE_SECURE !== 'false' && process.env.NODE_ENV === 'production')
  response.setHeader(
    'Set-Cookie',
    `watchtower_session=; HttpOnly; SameSite=None; Path=/; Max-Age=0${secure ? '; Secure' : ''}`,
  )
}

function userForRequest(request) {
  const token = parseCookies(request).get('watchtower_session')
  if (!token) return undefined
  const tokenHash = hashSessionToken(token)
  const session = authData.sessions.find((item) => item.tokenHash === tokenHash && item.expiresAt > Date.now())
  if (!session) return undefined
  return authData.users.find((user) => user.id === session.userId)
}

function requireUser(request) {
  const user = userForRequest(request)
  if (!user) throw new ClientError('Sign in to continue.', 401)
  return user
}

function requireAdmin(request) {
  const user = requireUser(request)
  if (!isAdminEmail(user.email)) throw new ClientError('Administrator access is required.', 403)
  return user
}

function checkAuthRateLimit(request) {
  const key = request.socket.remoteAddress ?? 'unknown'
  const now = Date.now()
  const attempt = authAttempts.get(key)
  if (attempt && attempt.resetAt > now && attempt.count >= 10) {
    throw new ClientError('Too many sign-in attempts. Try again in 15 minutes.', 429)
  }
  if (!attempt || attempt.resetAt <= now) {
    authAttempts.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 })
  } else {
    attempt.count += 1
  }
}

function clearAuthRateLimit(request) {
  authAttempts.delete(request.socket.remoteAddress ?? 'unknown')
}

async function hashPassword(password, salt) {
  return (await scrypt(password, salt, passwordHashBytes, { N: 16384, r: 8, p: 1 })).toString('hex')
}

async function authenticate(request, response, input, registering) {
  checkAuthRateLimit(request)
  const email = normalizeEmail(input.email)
  const password = String(input.password ?? '')
  if (password.length < 12 || password.length > 128) {
    if (registering) throw new ClientError('Password must be between 12 and 128 characters.')
  }

  let user = authData.users.find((item) => item.email === email)
  if (registering) {
    const name = String(input.name ?? '').trim()
    if (name.length < 2 || name.length > 80) {
      throw new ClientError('Name must be between 2 and 80 characters.')
    }
    if (password.length < 12 || password.length > 128) {
      throw new ClientError('Password must be between 12 and 128 characters.')
    }
    if (user) throw new ClientError('An account with that email already exists.', 409)
    const salt = randomBytes(16).toString('hex')
    user = {
      id: randomUUID(),
      name,
      email,
      passwordSalt: salt,
      passwordHash: await hashPassword(password, salt),
      createdAt: new Date().toISOString(),
    }
    if (authData.users.length === 0) {
      for (const monitor of monitors) {
        if (!monitor.ownerId) monitor.ownerId = user.id
      }
      await persistMonitors()
    }
    authData.users.push(user)
    await persistAuthData()
  } else {
    if (password.length < 1 || password.length > 128) {
      throw new ClientError('Email or password is incorrect.', 401)
    }
    if (!user) {
      await hashPassword(password, randomBytes(16).toString('hex'))
      throw new ClientError('Email or password is incorrect.', 401)
    }
    const actualHash = await hashPassword(password, user.passwordSalt)
    const expected = Buffer.from(user.passwordHash, 'hex')
    const actual = Buffer.from(actualHash, 'hex')
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      throw new ClientError('Email or password is incorrect.', 401)
    }
  }

  clearAuthRateLimit(request)
  await createSession(user, response)
  return safeUser(user)
}

function normalizeUrl(value) {
  const input = String(value ?? '').trim()
  if (!input) throw new ClientError('Website URL is required.')
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(input) && !/^https?:\/\//i.test(input)) {
    throw new ClientError('Only HTTP and HTTPS websites can be monitored.')
  }
  const withProtocol = /^https?:\/\//i.test(input) ? input : `https://${input}`
  const url = new URL(withProtocol)
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new ClientError('Only HTTP and HTTPS websites can be monitored.')
  }
  if (!url.hostname || url.username || url.password) {
    throw new ClientError('Enter a valid public website URL without credentials.')
  }
  return url.toString()
}

function isPublicAddress(address) {
  try {
    const parsed = ipaddr.parse(address)
    if (parsed.kind() === 'ipv6' && parsed.isIPv4MappedAddress()) {
      return parsed.toIPv4Address().range() === 'unicast'
    }
    return parsed.range() === 'unicast'
  } catch {
    return false
  }
}

function publicDnsLookup(hostname, options, callback) {
  lookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
    if (error) {
      callback(error)
      return
    }
    if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
      callback(new Error('The website resolves to a private or reserved network address.'))
      return
    }
    if (options?.all) callback(null, addresses)
    else callback(null, addresses[0].address, addresses[0].family)
  })
}

function validateTarget(url) {
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('The website redirected to an unsupported protocol.')
  }
  const ipVersion = isIP(url.hostname)
  if (ipVersion && !isPublicAddress(url.hostname)) {
    throw new Error('Private and reserved network addresses cannot be monitored.')
  }
}

function requestOnce(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http
    const startedAt = performance.now()
    const req = transport.request(
      url,
      {
        method: 'GET',
        headers: {
          'User-Agent': 'Watchtower/1.0 (+website availability monitor)',
          Accept: '*/*',
        },
        lookup: publicDnsLookup,
      },
      (response) => {
        const result = {
          statusCode: response.statusCode ?? 0,
          responseTime: Math.max(1, Math.round(performance.now() - startedAt)),
          location: response.headers.location,
        }
        response.destroy()
        resolve(result)
      },
    )

    const timeout = setTimeout(() => {
      req.destroy(new Error(`Request timed out after ${timeoutMs} ms.`))
    }, timeoutMs)
    req.once('error', reject)
    req.once('close', () => clearTimeout(timeout))
    req.end()
  })
}

async function checkUrl(input, timeoutMs) {
  let url = new URL(input)
  for (let redirects = 0; redirects <= 5; redirects += 1) {
    validateTarget(url)
    const result = await requestOnce(url, timeoutMs)
    if (![301, 302, 303, 307, 308].includes(result.statusCode) || !result.location) {
      return result
    }
    if (redirects === 5) throw new Error('The website redirected too many times.')
    url = new URL(result.location, url)
  }
  throw new Error('Unable to complete the website check.')
}

function uptimeFor(monitor, hours) {
  const since = Date.now() - hours * 60 * 60 * 1000
  const checks = monitor.checks.filter((check) => new Date(check.timestamp).getTime() >= since)
  if (!checks.length) return monitor.checks.length ? 0 : 100
  const available = checks.filter((check) => check.status === 'Operational' || check.status === 'Degraded').length
  return Number(((available / checks.length) * 100).toFixed(2))
}

function relativeTime(timestamp) {
  if (!timestamp) return 'Not checked yet'
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(timestamp).getTime()) / 1000))
  if (seconds < 60) return `${seconds} seconds ago`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`
  const days = Math.floor(hours / 24)
  return `${days} day${days === 1 ? '' : 's'} ago`
}

function apiMonitor(monitor) {
  const { ownerId: _ownerId, ...publicFields } = monitor
  return {
    ...publicFields,
    lastChecked: relativeTime(monitor.lastCheckedAt),
    lastCheckedAt: monitor.lastCheckedAt,
    uptime24h: uptimeFor(monitor, 24),
    uptime7d: uptimeFor(monitor, 24 * 7),
    uptime30d: uptimeFor(monitor, 24 * 30),
    uptime: uptimeFor(monitor, 24 * 30),
    incidents: monitor.incidents.map((incident) => ({
      ...incident,
      durationMinutes: Math.max(
        0,
        Math.floor(((incident.resolvedAt ? new Date(incident.resolvedAt).getTime() : Date.now()) - new Date(incident.startedAt).getTime()) / 60000),
      ),
    })),
  }
}

function incidentTitle(status, monitor) {
  return status === 'Degraded' ? `${monitor.name} response is degraded` : `${monitor.name} is unavailable`
}

async function performCheck(monitor) {
  if (checksInFlight.has(monitor.id)) return apiMonitor(monitor)
  checksInFlight.add(monitor.id)
  try {
    const timestamp = new Date().toISOString()
    let statusCode = 0
    let responseTime = 0
    let errorMessage

    try {
      const result = await checkUrl(monitor.url, monitor.timeout)
      statusCode = result.statusCode
      responseTime = result.responseTime
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : 'The website check failed.'
    }

    const expected = monitor.expectedCodes.includes(statusCode)
    const status = !expected
      ? 'Down'
      : responseTime >= responseTimeDegradedThresholdMs
        ? 'Degraded'
        : 'Operational'
    const check = {
      id: randomUUID(),
      timestamp,
      status,
      responseTime,
      httpCode: statusCode,
      ...(errorMessage ? { error: errorMessage } : {}),
    }

    monitor.checks.push(check)
    if (monitor.checks.length > maxChecksPerMonitor) {
      monitor.checks.splice(0, monitor.checks.length - maxChecksPerMonitor)
    }
    monitor.status = status
    monitor.responseTime = responseTime
    monitor.lastCheckedAt = timestamp

    const openIncident = monitor.incidents.find((incident) => incident.status === 'Ongoing')
    if (status === 'Operational' && openIncident) {
      openIncident.status = 'Resolved'
      openIncident.resolvedAt = timestamp
      openIncident.durationMinutes = Math.max(
        1,
        Math.floor((new Date(timestamp).getTime() - new Date(openIncident.startedAt).getTime()) / 60000),
      )
    } else if (status !== 'Operational' && !openIncident) {
      monitor.incidents.unshift({
        id: randomUUID(),
        monitorId: monitor.id,
        title: incidentTitle(status, monitor),
        description: errorMessage ?? `HTTP ${statusCode} was returned; expected ${monitor.expectedCodes.join(', ')}.`,
        status: 'Ongoing',
        startedAt: timestamp,
        reason: errorMessage ?? `Unexpected HTTP status code ${statusCode}.`,
      })
    }

    await persistMonitors()
    return apiMonitor(monitor)
  } finally {
    checksInFlight.delete(monitor.id)
  }
}

function scheduleMonitor(monitor) {
  const existing = scheduledChecks.get(monitor.id)
  if (existing) clearTimeout(existing)
  if (monitor.paused) {
    scheduledChecks.delete(monitor.id)
    return
  }
  const timer = setTimeout(async () => {
    try {
      await performCheck(monitor)
    } catch (error) {
      console.error(`Scheduled check failed for ${monitor.url}:`, error)
    } finally {
      scheduleMonitor(monitor)
    }
  }, monitor.interval * 60 * 1000)
  timer.unref()
  scheduledChecks.set(monitor.id, timer)
}

async function readJson(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > 32 * 1024) throw new ClientError('Request body is too large.')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  } catch {
    throw new ClientError('Request body must contain valid JSON.')
  }
}

function validateMonitorInput(body) {
  const name = String(body.name ?? '').trim()
  if (!name || name.length > 100) throw new ClientError('Monitor name must be between 1 and 100 characters.')
  const url = normalizeUrl(body.url)
  const interval = Number(body.interval)
  if (![1, 5, 10].includes(interval)) throw new ClientError('Check interval must be 1, 5, or 10 minutes.')
  const timeout = Number(body.timeout)
  if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 30000) {
    throw new ClientError('Request timeout must be between 1,000 and 30,000 milliseconds.')
  }
  const expectedCodes = String(body.expectedCodes ?? '200')
    .split(',')
    .map((code) => Number(code.trim()))
  if (!expectedCodes.length || expectedCodes.some((code) => !Number.isInteger(code) || code < 100 || code > 599)) {
    throw new ClientError('Expected HTTP status codes must be valid codes between 100 and 599.')
  }
  const notifications = body.notifications ?? 'none'
  if (!['email', 'slack', 'sms', 'none'].includes(notifications)) {
    throw new ClientError('Choose a supported notification preference.')
  }
  return { name, url, interval, timeout, expectedCodes, notifications }
}

function sendJson(response, status, value) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  response.end(JSON.stringify(value))
}

async function handleRequest(request, response) {
  const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`)
  const pathname = url.pathname

  if (request.method === 'GET' && pathname === '/api/health') {
    sendJson(response, 200, { status: 'ok' })
    return
  }

  if (request.method === 'GET' && pathname === '/api/auth/me') {
    const user = requireUser(request)
    sendJson(response, 200, safeUser(user))
    return
  }

  if (pathname === '/api/auth/register' && request.method === 'POST') {
    if (request.headers['x-watchtower-request'] !== '1') {
      throw new ClientError('Request verification failed.', 403)
    }
    const user = await authenticate(request, response, await readJson(request), true)
    sendJson(response, 201, user)
    return
  }

  if (pathname === '/api/auth/login' && request.method === 'POST') {
    if (request.headers['x-watchtower-request'] !== '1') {
      throw new ClientError('Request verification failed.', 403)
    }
    const user = await authenticate(request, response, await readJson(request), false)
    sendJson(response, 200, user)
    return
  }

  if (pathname === '/api/auth/logout' && request.method === 'POST') {
    if (request.headers['x-watchtower-request'] !== '1') {
      throw new ClientError('Request verification failed.', 403)
    }
    const token = parseCookies(request).get('watchtower_session')
    if (token) {
      const tokenHash = hashSessionToken(token)
      authData.sessions = authData.sessions.filter((session) => session.tokenHash !== tokenHash)
      await persistAuthData()
    }
    clearSessionCookie(response)
    sendJson(response, 200, { success: true })
    return
  }

  if (pathname.startsWith('/api/auth/')) {
    sendJson(response, 404, { error: 'Authentication route not found.' })
    return
  }

  if (request.method === 'GET' && pathname === '/api/admin/clients') {
    requireAdmin(request)
    sendJson(response, 200, authData.users.map((user) => ({
      id: user.id,
      name: user.name,
      email: user.email,
      createdAt: user.createdAt,
      monitors: monitors.filter((monitor) => monitor.ownerId === user.id).map(apiMonitor),
    })))
    return
  }

  const isMutation = ['POST', 'PATCH', 'DELETE'].includes(request.method ?? '')
  if (isMutation && request.headers['x-watchtower-request'] !== '1') {
    throw new ClientError('Request verification failed.', 403)
  }

  const user = requireUser(request)

  if (request.method === 'GET' && pathname === '/api/monitors') {
    sendJson(response, 200, monitors.filter((monitor) => monitor.ownerId === user.id).map(apiMonitor))
    return
  }

  if (request.method === 'POST' && pathname === '/api/monitors') {
    const input = validateMonitorInput(await readJson(request))
    const monitor = {
      id: randomUUID(),
      ownerId: user.id,
      ...input,
      status: 'Unknown',
      responseTime: 0,
      uptime: 100,
      uptime24h: 100,
      uptime7d: 100,
      uptime30d: 100,
      lastCheckedAt: '',
      paused: false,
      favicon: input.name.charAt(0).toUpperCase(),
      checks: [],
      incidents: [],
    }
    monitors.unshift(monitor)
    await persistMonitors()
    const checked = await performCheck(monitor)
    scheduleMonitor(monitor)
    sendJson(response, 201, checked)
    return
  }

  const match = pathname.match(/^\/api\/monitors\/([^/]+)(?:\/(check))?$/)
  if (!match) {
    sendJson(response, 404, { error: 'API route not found.' })
    return
  }

  const [, id, action] = match
  const monitor = monitors.find((item) => item.id === decodeURIComponent(id) && item.ownerId === user.id)
  if (!monitor) {
    sendJson(response, 404, { error: 'Monitor not found.' })
    return
  }

  if (request.method === 'GET' && !action) {
    sendJson(response, 200, apiMonitor(monitor))
    return
  }

  if (request.method === 'POST' && action === 'check') {
    sendJson(response, 200, await performCheck(monitor))
    return
  }

  if (request.method === 'PATCH' && !action) {
    const body = await readJson(request)
    const updates = { ...monitor }
    if (typeof body.paused === 'boolean') updates.paused = body.paused
    if (body.name !== undefined) {
      const name = String(body.name).trim()
      if (!name || name.length > 100) throw new ClientError('Monitor name must be between 1 and 100 characters.')
      updates.name = name
    }
    if (body.url !== undefined) updates.url = normalizeUrl(body.url)
    if (body.interval !== undefined) {
      if (![1, 5, 10].includes(Number(body.interval))) throw new ClientError('Check interval must be 1, 5, or 10 minutes.')
      updates.interval = Number(body.interval)
    }
    if (body.timeout !== undefined) {
      if (!Number.isInteger(Number(body.timeout)) || Number(body.timeout) < 1000 || Number(body.timeout) > 30000) {
        throw new ClientError('Request timeout must be between 1,000 and 30,000 milliseconds.')
      }
      updates.timeout = Number(body.timeout)
    }
    if (body.expectedCodes !== undefined) {
      const codes = Array.isArray(body.expectedCodes) ? body.expectedCodes : String(body.expectedCodes).split(',')
      const parsed = codes.map(Number)
      if (parsed.length === 0 || parsed.some((code) => !Number.isInteger(code) || code < 100 || code > 599)) {
        throw new ClientError('Expected HTTP status codes must be valid codes between 100 and 599.')
      }
      updates.expectedCodes = parsed
    }
    if (body.notifications !== undefined) {
      if (!['email', 'slack', 'sms', 'none'].includes(body.notifications)) {
        throw new ClientError('Choose a supported notification preference.')
      }
      updates.notifications = body.notifications
    }
    Object.assign(monitor, updates)
    await persistMonitors()
    scheduleMonitor(monitor)
    const updated = body.url !== undefined && !monitor.paused ? await performCheck(monitor) : apiMonitor(monitor)
    sendJson(response, 200, updated)
    return
  }

  if (request.method === 'DELETE' && !action) {
    const timer = scheduledChecks.get(monitor.id)
    if (timer) clearTimeout(timer)
    scheduledChecks.delete(monitor.id)
    monitors.splice(monitors.indexOf(monitor), 1)
    await persistMonitors()
    sendJson(response, 200, { success: true })
    return
  }

  sendJson(response, 405, { error: 'Method not allowed.' })
}


const allowedOrigin = process.env.FRONTEND_ORIGIN

const server = createServer((request, response) => {
  const origin = request.headers.origin

  if (origin === allowedOrigin) {
    response.setHeader('Access-Control-Allow-Origin', origin)
    response.setHeader('Access-Control-Allow-Credentials', 'true')
    response.setHeader('Vary', 'Origin')
  }

  if (request.method === 'OPTIONS') {
    if (origin !== allowedOrigin) {
      response.writeHead(403)
      response.end()
      return
    }

    response.writeHead(204, {
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Watchtower-Request',
      'Access-Control-Max-Age': '86400',
    })
    response.end()
    return
  }

  void handleRequest(request, response).catch((error) => {
    console.error('API request failed:', error)

    if (!response.headersSent) {
      const status =
        error instanceof ClientError
          ? error.statusCode
          : error instanceof SyntaxError
            ? 400
            : 500

      sendJson(response, status, {
        error: error.message ?? 'Internal server error.',
      })
    } else {
      response.destroy(error)
    }
  })
})


const host = process.env.HOST ?? '0.0.0.0'
server.listen(port, host, () => {
  console.log(`Watchtower monitor API listening on http://${host}:${port}`)
})

for (const monitor of monitors) {
  if (!monitor.paused) {
    scheduleMonitor(monitor)
    void performCheck(monitor).catch((error) => {
      console.error(`Startup check failed for ${monitor.url}:`, error)
    })
  }
}
