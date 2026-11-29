const { app, BrowserWindow, dialog, ipcMain, net, protocol, session, shell } = require('electron')
const { pathToFileURL } = require('node:url')
const fs = require('node:fs/promises')
const path = require('node:path')

const DEV_URL = process.env.VITE_DEV_SERVER_URL || (!app.isPackaged ? 'http://127.0.0.1:5173' : null)
const MAX_TEXT_BYTES = 40 * 1024 * 1024
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
const DATA_FILE = () => path.join(app.getPath('userData'), 'iptv-desktop-data.json')
let mainWindow = null
let saveQueue = Promise.resolve()
const streamHeaderOverrides = new Map()

function sanitizedHeaders(source) {
  const result = {}
  if (!source || typeof source !== 'object') return result
  for (const [name, value] of Object.entries(source)) {
    if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name) || typeof value !== 'string' || /[\r\n]/.test(value)) continue
    if (['host', 'content-length', 'connection', 'transfer-encoding'].includes(name.toLowerCase())) continue
    result[name] = value
  }
  return result
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      codeCache: true,
    },
  },
  {
    scheme: 'stream',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      codeCache: true,
    },
  },
])

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
}

async function registerAppProtocol() {
  const distRoot = path.join(__dirname, 'dist')
  protocol.handle('app', async (request) => {
    try {
      const url = new URL(request.url)
      if (url.host !== 'bundle') return new Response('Not found', { status: 404 })
      const relative = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname).replace(/^\/+/, '')
      const filePath = path.resolve(distRoot, relative)
      if (!filePath.startsWith(`${path.resolve(distRoot)}${path.sep}`)) {
        return new Response('Forbidden', { status: 403 })
      }
      const body = await fs.readFile(filePath)
      return new Response(body, {
        headers: { 'Content-Type': CONTENT_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream' },
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567'

function encodeHost(host) {
  const bytes = new TextEncoder().encode(host)
  let buffer = 0
  let bits = 0
  let output = ''
  for (const byte of bytes) {
    buffer = ((buffer << 8) | byte) & 0xffffffff
    bits += 8
    while (bits >= 5) {
      output += BASE32[(buffer >>> (bits - 5)) & 31]
      bits -= 5
      buffer &= (1 << bits) - 1
    }
  }
  if (bits > 0) output += BASE32[(buffer << (5 - bits)) & 31]
  return output
}

function decodeHost(value) {
  let buffer = 0
  let bits = 0
  const bytes = []
  for (const character of value) {
    const index = BASE32.indexOf(character)
    if (index < 0) throw new Error('Host di streaming non valido')
    buffer = ((buffer << 5) | index) & 0xffffffff
    bits += 5
    if (bits >= 8) {
      bits -= 8
      bytes.push((buffer >>> bits) & 255)
      buffer &= (1 << bits) - 1
    }
  }
  return new TextDecoder().decode(Uint8Array.from(bytes))
}

function proxiedUrl(rawUrl) {
  const url = new URL(rawUrl)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return rawUrl
  return `stream://${url.protocol.slice(0, -1)}.${encodeHost(url.host)}${url.pathname}${url.search}`
}

function streamTarget(requestUrl) {
  const proxy = new URL(requestUrl)
  const separator = proxy.hostname.indexOf('.')
  const scheme = separator > 0 ? proxy.hostname.slice(0, separator) : ''
  const encodedHost = separator > 0 ? proxy.hostname.slice(separator + 1) : ''
  if (!['http', 'https'].includes(scheme) || !encodedHost || proxy.port) {
    throw new Error(`URL di streaming non valido: ${requestUrl}`)
  }
  const host = decodeHost(encodedHost)
  return `${scheme}://${host}${proxy.pathname}${proxy.search}`
}

function responseHeaders(sourceHeaders, target) {
  const headers = new Headers()
  const blocked = new Set([
    'connection',
    'keep-alive',
    'proxy-authenticate',
    'proxy-authorization',
    'te',
    'trailer',
    'transfer-encoding',
    'upgrade',
    'content-length',
    'content-encoding',
    'content-security-policy',
    'cross-origin-opener-policy',
    'cross-origin-embedder-policy',
    'cross-origin-resource-policy',
  ])
  sourceHeaders.forEach((value, key) => {
    if (!blocked.has(key.toLowerCase())) headers.set(key, value)
  })
  headers.set('Access-Control-Allow-Origin', '*')
  headers.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges')
  if (target.pathname.toLowerCase().endsWith('.m3u8')) {
    headers.set('Content-Type', 'application/vnd.apple.mpegurl')
    headers.set('Cache-Control', 'no-store')
  }
  return headers
}

async function registerStreamProtocol() {
  protocol.handle('stream', async (request) => {
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': request.headers.get('access-control-request-headers') || '*',
          'Access-Control-Max-Age': '600',
        },
      })
    }
    try {
      const targetUrl = streamTarget(request.url)
      const target = new URL(targetUrl)
      if (!['GET', 'HEAD'].includes(request.method)) {
        return new Response('Metodo non consentito', { status: 405 })
      }

      const headers = new Headers(request.headers)
      const customUserAgent = headers.get('x-iptv-user-agent')
      const customReferer = headers.get('x-iptv-referrer')
      const encodedHeaders = headers.get('x-iptv-headers')
      ;['host', 'origin', 'x-iptv-user-agent', 'x-iptv-referrer', 'x-iptv-headers'].forEach((name) => headers.delete(name))
      if (customUserAgent) headers.set('User-Agent', customUserAgent)
      if (customReferer) headers.set('Referer', customReferer)
      if (encodedHeaders) {
        try {
          const custom = JSON.parse(Buffer.from(encodedHeaders, 'base64').toString('utf8'))
          for (const [name, value] of Object.entries(sanitizedHeaders(custom))) headers.set(name, value)
        } catch {
          console.warn('Header M3U non validi ignorati')
        }
      } else {
        for (const [name, value] of Object.entries(streamHeaderOverrides.get(target.host) || {})) headers.set(name, value)
      }

      const upstream = await fetchNode(targetUrl, {
        method: request.method,
        headers: Object.fromEntries(headers),
        redirect: 'manual',
        signal: AbortSignal.timeout(30_000),
      })
      const outputHeaders = responseHeaders(upstream.headers, target)
      if ([301, 302, 303, 307, 308].includes(upstream.status)) {
        const location = upstream.headers.get('location')
        if (location) {
          outputHeaders.set('Location', proxiedUrl(new URL(location, targetUrl).href))
        }
      }
      return new Response(request.method === 'HEAD' ? null : upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: outputHeaders,
      })
    } catch (error) {
      console.error('Stream proxy error:', error)
      return new Response(`Impossibile caricare il flusso: ${error.message}`, {
        status: 502,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })
    }
  })
}

async function readLimitedText(resource, label) {
  if (!resource.body) throw new Error(`${label}: risposta vuota`)
  const reader = resource.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let size = 0
  let text = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_TEXT_BYTES) {
      await reader.cancel()
      throw new Error(`${label}: il file supera il limite di 40 MB`)
    }
    text += decoder.decode(value, { stream: true })
  }
  text += decoder.decode()
  if (!text.trim()) throw new Error(`${label}: il contenuto è vuoto`)
  return text
}

function networkErrorMessage(error) {
  const code = error?.cause?.code || error?.code || ''
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(code)) {
    return 'Impossibile risolvere l’indirizzo del server. Controlla l’URL e la connessione a Internet, poi riprova.'
  }
  if (['UND_ERR_CONNECT_TIMEOUT', 'ETIMEDOUT', 'TimeoutError', 'AbortError'].includes(code) || error?.name === 'TimeoutError' || error?.name === 'AbortError') {
    return 'Il server non ha risposto in tempo. Verifica che l’indirizzo sia raggiungibile e riprova.'
  }
  if (['ECONNREFUSED', 'ECONNRESET', 'UND_ERR_SOCKET', 'ENETUNREACH', 'EHOSTUNREACH'].includes(code)) {
    return 'Connessione al server non riuscita. Controlla la rete o chiedi al provider se il servizio è attivo.'
  }
  const cause = String(error?.cause?.message || '').toLowerCase()
  if (cause.includes('certificate') || cause.includes('cert')) {
    return 'Il certificato HTTPS del server non è valido o è scaduto.'
  }
  return 'Download della playlist non riuscito. Controlla l’URL e la connessione, poi riprova.'
}

function canRetry(error) {
  const code = error?.cause?.code || error?.code || ''
  return ['ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT', 'ETIMEDOUT', 'ECONNRESET', 'TimeoutError', 'AbortError']
    .includes(code) || ['TimeoutError', 'AbortError'].includes(error?.name)
}

async function fetchText(rawUrl) {
  const url = new URL(rawUrl)
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Sono supportati solo indirizzi HTTP o HTTPS')
  }
  let response
  let lastError
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      response = await fetchNetwork(url, {
        redirect: 'follow',
        cache: 'no-store',
        signal: AbortSignal.timeout(25_000),
        headers: { Accept: 'application/x-mpegurl, application/vnd.apple.mpegurl, text/plain, application/xml, text/xml, */*' },
      })
      break
    } catch (error) {
      lastError = error
      if (attempt === 1 && canRetry(error)) {
        await new Promise((resolve) => setTimeout(resolve, 700))
        continue
      }
      throw new Error(networkErrorMessage(error))
    }
  }
  if (!response) throw new Error(networkErrorMessage(lastError))
  if (!response.ok) throw new Error(`Il server ha risposto con HTTP ${response.status}. Controlla che il link della playlist sia ancora valido.`)
  return readLimitedText(response, 'La risorsa remota')
}

function findMediaUrl(body, baseUrl) {
  const decoded = body
    .replace(/\\u0026/gi, '&')
    .replace(/\\\//g, '/')
    .replace(/&amp;/gi, '&')
  const candidates = decoded.match(/(?:https?:\/\/|\/\/)[^\s"'`<>\\]+/gi) || []
  for (const candidate of candidates) {
    const cleaned = candidate.replace(/[),;]+$/, '')
    if (!/\.(m3u8|mpd)(?:[?#]|$)|relinker|manifest|playlist/i.test(cleaned)) continue
    try {
      const resolved = new URL(cleaned, baseUrl)
      if (['http:', 'https:'].includes(resolved.protocol) && resolved.href !== baseUrl) return resolved.href
    } catch {
      // Ignora URL non validi trovati nella pagina.
    }
  }
  return null
}

function fetchWithRetry(transport, url, options, attempts = 2) {
  return (async () => {
    let lastError
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        return await transport(url, options)
      } catch (error) {
        lastError = error
        if (attempt < attempts && canRetry(error)) {
          await new Promise((resolve) => setTimeout(resolve, 300))
          continue
        }
        throw error
      }
    }
    throw lastError
  })()
}

function fetchNetwork(url, options, attempts = 2) {
  return fetchWithRetry(net.fetch.bind(net), url, options, attempts)
}

function fetchNode(url, options, attempts = 2) {
  return fetchWithRetry(fetch, url, options, attempts)
}

async function probeStream(rawUrl, options = {}, depth = 0) {
  try {
    const url = new URL(rawUrl)
    if (!['http:', 'https:'].includes(url.protocol)) {
      return { format: 'unsupported', error: 'Sono supportati solo flussi HTTP o HTTPS' }
    }
    const headers = {
      Accept: 'application/dash+xml, application/x-mpegurl, application/vnd.apple.mpegurl, video/*, */*',
    }
    if (options.headers && typeof options.headers === 'object') {
      for (const [name, value] of Object.entries(options.headers)) {
        if (typeof value === 'string' && !/[\r\n]/.test(value) && !['host', 'content-length'].includes(name.toLowerCase())) headers[name] = value
      }
    }
    const userAgent = options.userAgent || url.searchParams.get('forceUserAgent') || undefined
    if (typeof userAgent === 'string' && userAgent) headers['User-Agent'] = userAgent.slice(0, 500)
    if (typeof options.referrer === 'string' && options.referrer) headers.Referer = options.referrer.slice(0, 2000)
    const response = await fetchNetwork(url, {
      redirect: 'follow',
      cache: 'no-store',
      headers,
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) {
      return { format: 'unknown', error: `Il flusso ha risposto con HTTP ${response.status}` }
    }
    const contentType = (response.headers.get('content-type') || '').toLowerCase()
    const finalPath = new URL(response.url).pathname.toLowerCase()
    let body = ''
    if (response.body && !contentType.startsWith('video/') && !contentType.startsWith('audio/')) {
      const reader = response.body.getReader()
      const decoder = new TextDecoder('utf-8')
      let received = 0
      while (received < 131_072) {
        const { done, value } = await reader.read()
        if (done) break
        received += value.byteLength
        body += decoder.decode(value, { stream: true })
      }
      await reader.cancel().catch(() => {})
      body += decoder.decode()
    }
    if (contentType.includes('dash+xml') || finalPath.endsWith('.mpd') || /<MPD[\s>]/i.test(body)) {
      return { format: 'dash', finalUrl: response.url, contentType, referrer: options.referrer }
    }
    if (contentType.includes('mpegurl') || finalPath.endsWith('.m3u8') || /^#EXTM3U/i.test(body.trim())) {
      return { format: 'hls', finalUrl: response.url, contentType, referrer: options.referrer }
    }
    if (contentType.includes('mp2t')) {
      return { format: 'mpegts', finalUrl: response.url, contentType, referrer: options.referrer }
    }
    if (contentType.startsWith('video/') || /\.(mp4|webm|ogg|ogv)$/i.test(finalPath)) {
      return { format: 'native', finalUrl: response.url, contentType }
    }
    if (contentType.includes('text/html') || /<html[\s>]/i.test(body)) {
      const embedded = findMediaUrl(body, response.url)
      if (embedded && depth < 2) {
        return probeStream(embedded, { ...options, userAgent, referrer: response.url }, depth + 1)
      }
      return { format: 'html', finalUrl: response.url, referrer: response.url, contentType }
    }
    return { format: 'unknown', finalUrl: response.url, contentType, error: 'Formato del flusso non riconosciuto' }
  } catch (error) {
    return { format: 'unknown', error: networkErrorMessage(error) }
  }
}

async function readData() {
  try {
    const raw = await fs.readFile(DATA_FILE(), 'utf8')
    const data = JSON.parse(raw)
    if (!data || data.version !== 1 || !Array.isArray(data.playlists) || !Array.isArray(data.channels)) {
      throw new Error('Formato dati non riconosciuto')
    }
    return data
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Unable to read app data:', error)
    return null
  }
}

async function saveData(data) {
  const file = DATA_FILE()
  const temporary = `${file}.tmp`
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(temporary, JSON.stringify(data), 'utf8')
  await fs.rename(temporary, file)
}

function safeExternalUrl(rawUrl) {
  try {
    const url = new URL(rawUrl)
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null
  } catch {
    return null
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1050,
    minHeight: 680,
    show: false,
    backgroundColor: '#090b10',
    autoHideMenuBar: true,
    title: 'IPTV Desktop',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: true,
    },
  })

  mainWindow.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    delete webPreferences.preload
    webPreferences.nodeIntegration = false
    webPreferences.contextIsolation = true
    webPreferences.sandbox = true
    if (!safeExternalUrl(params.src)) event.preventDefault()
  })

  mainWindow.webContents.on('did-attach-webview', (_event, guest) => {
    guest.setWindowOpenHandler(({ url }) => {
      const safeUrl = safeExternalUrl(url)
      if (safeUrl) void shell.openExternal(safeUrl)
      return { action: 'deny' }
    })
    guest.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  })

  mainWindow.once('ready-to-show', () => mainWindow?.show())
  mainWindow.on('closed', () => { mainWindow = null })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const safeUrl = safeExternalUrl(url)
    if (safeUrl) void shell.openExternal(safeUrl)
    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const isDev = DEV_URL && url.startsWith(DEV_URL)
    const isAppFile = !DEV_URL && url.startsWith('app://bundle/')
    if (!isDev && !isAppFile) {
      event.preventDefault()
      const safeUrl = safeExternalUrl(url)
      if (safeUrl) void shell.openExternal(safeUrl)
    }
  })

  mainWindow.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  mainWindow.webContents.session.setPermissionCheckHandler(() => false)

  if (DEV_URL) void mainWindow.loadURL(DEV_URL)
  else void mainWindow.loadURL('app://bundle/index.html')
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  app.whenReady().then(async () => {
    await registerAppProtocol()
    await registerStreamProtocol()
    if (process.platform === 'win32') app.setAppUserModelId('app.iptv.desktop.player')

    session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
      const requestHeaders = details.requestHeaders
      for (const name of Object.keys(requestHeaders)) {
        const normalized = name.toLowerCase()
        if (normalized === 'origin' || normalized.startsWith('sec-fetch-') || normalized.startsWith('sec-ch-ua')) {
          delete requestHeaders[name]
        }
      }
      try {
        const overrides = streamHeaderOverrides.get(new URL(details.url).host)
        if (overrides) {
          for (const [name, value] of Object.entries(overrides)) requestHeaders[name] = value
        } else {
          for (const name of Object.keys(requestHeaders)) {
            if (name.toLowerCase() === 'referer') delete requestHeaders[name]
          }
        }
      } catch {
        // URL non valido: nessun override.
      }
      callback({ requestHeaders })
    })
    session.defaultSession.webRequest.onHeadersReceived({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
      const responseHeaders = { ...(details.responseHeaders || {}) }
      for (const name of Object.keys(responseHeaders)) {
        const normalized = name.toLowerCase()
        if (normalized === 'access-control-allow-origin'
          || normalized === 'access-control-expose-headers'
          || normalized === 'access-control-allow-credentials') {
          delete responseHeaders[name]
        }
      }
      responseHeaders['Access-Control-Allow-Origin'] = ['*']
      responseHeaders['Access-Control-Expose-Headers'] = ['Content-Length, Content-Range, Accept-Ranges']
      callback({ responseHeaders })
    })

    ipcMain.handle('data:load', () => readData())
    ipcMain.handle('data:save', (_event, data) => {
      saveQueue = saveQueue.catch(() => {}).then(() => saveData(data))
      return saveQueue
    })
    ipcMain.handle('source:fetch-text', async (_event, rawUrl) => {
      try {
        return { ok: true, content: await fetchText(rawUrl) }
      } catch (error) {
        return { ok: false, error: error?.message || 'Download della playlist non riuscito' }
      }
    })
    ipcMain.handle('stream:probe', (_event, rawUrl, options) => probeStream(rawUrl, options))
    ipcMain.handle('stream:set-headers', (_event, rawUrl, headers) => {
      try {
        const url = new URL(rawUrl)
        if (!['http:', 'https:'].includes(url.protocol)) return
        const sanitized = sanitizedHeaders(headers)
        if (Object.keys(sanitized).length > 0) streamHeaderOverrides.set(url.host, sanitized)
        else streamHeaderOverrides.delete(url.host)
      } catch {
        // Ignora richieste di header associate a URL non validi.
      }
    })
    ipcMain.handle('source:pick-m3u', async () => {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Importa playlist M3U',
        filters: [
          { name: 'Playlist M3U', extensions: ['m3u', 'm3u8'] },
          { name: 'Tutti i file', extensions: ['*'] },
        ],
        properties: ['openFile'],
      })
      if (result.canceled || !result.filePaths[0]) return null
      const filePath = result.filePaths[0]
      const stat = await fs.stat(filePath)
      if (stat.size > MAX_TEXT_BYTES) throw new Error('La playlist supera il limite di 40 MB')
      return { name: path.basename(filePath), content: await fs.readFile(filePath, 'utf8') }
    })
    ipcMain.handle('source:pick-epg', async () => {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Importa guida EPG XMLTV',
        filters: [
          { name: 'Guida XMLTV', extensions: ['xml', 'xmltv'] },
          { name: 'Tutti i file', extensions: ['*'] },
        ],
        properties: ['openFile'],
      })
      if (result.canceled || !result.filePaths[0]) return null
      const filePath = result.filePaths[0]
      const stat = await fs.stat(filePath)
      if (stat.size > MAX_TEXT_BYTES) throw new Error('La guida EPG supera il limite di 40 MB')
      const content = await fs.readFile(filePath, 'utf8')
      if (path.extname(filePath).toLowerCase() === '.gz') {
        throw new Error('I file XMLTV compressi .gz non sono supportati in questa versione')
      }
      return { name: path.basename(filePath), content }
    })

    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
