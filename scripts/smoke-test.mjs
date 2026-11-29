import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const electronBinary = require('electron')
const packagedExecutable = process.env.IPTV_SMOKE_PACKAGED
const temporary = await mkdtemp(path.join(tmpdir(), 'iptv-desktop-smoke-'))
const profile = path.join(temporary, 'profile')
const debugPort = 9337
const devPort = Number(process.env.IPTV_SMOKE_PORT || 5173)
const devUrl = `http://127.0.0.1:${devPort}`
const children = []
let mediaServer
let redirectServer
let redirectPort = 0
const browserErrors = []
const browserWarnings = []
const requests = []
const redirectTargetRequests = []
const processLogs = new Map()
let cdp

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))

async function waitFor(check, label, timeout = 30_000) {
  const started = Date.now()
  let lastError
  while (Date.now() - started < timeout) {
    try {
      const result = await check()
      if (result) return result
    } catch (error) {
      lastError = error
    }
    await delay(150)
  }
  throw new Error(`Timeout: ${label}${lastError ? ` (${lastError.message})` : ''}`)
}

function start(command, args, label, extraEnv = {}) {
  const child = spawn(command, args, {
    cwd: root,
    env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true', ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  children.push(child)
  let output = ''
  child.stdout.on('data', (chunk) => { output += chunk.toString(); processLogs.set(label, output.slice(-6000)) })
  child.stderr.on('data', (chunk) => { output += chunk.toString(); processLogs.set(label, output.slice(-6000)) })
  child.on('exit', (code) => {
    if (code && code !== 0) console.error(`${label} output:\n${output}`)
  })
  return child
}

class Devtools {
  constructor(socket) {
    this.socket = socket
    this.id = 0
    this.pending = new Map()
    this.events = []
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data)
      if (message.id) {
        const pending = this.pending.get(message.id)
        if (!pending) return
        this.pending.delete(message.id)
        if (message.error) pending.reject(new Error(message.error.message))
        else pending.resolve(message.result)
      } else {
        this.events.push(message)
        if (message.method === 'Runtime.exceptionThrown') {
          browserErrors.push(message.params.exceptionDetails.text || 'Renderer exception')
        }
        if (message.method === 'Runtime.consoleAPICalled') {
          const text = message.params.args.map((argument) => argument.value || argument.description || '').join(' ')
          if (message.params.type === 'error') browserErrors.push(text || 'Console error')
          else if (message.params.type === 'warning') browserWarnings.push(text || 'Console warning')
        }
      }
    })
  }

  send(method, params = {}) {
    const id = ++this.id
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'Evaluation failed')
    return result.result.value
  }
}

try {
  await mkdir(profile, { recursive: true })
  console.log('Preparazione del segmento HLS di prova…')
  const segment = process.env.IPTV_SMOKE_SEGMENT
    ? await readFile(process.env.IPTV_SMOKE_SEGMENT)
    : Buffer.from(await (async () => {
        const response = await fetch('https://test-streams.mux.dev/x36xhzz/url_2/url_526/193039199_mp4_h264_aac_ld_7.ts', {
          signal: AbortSignal.timeout(30_000),
        })
        if (!response.ok) throw new Error(`Segmento di prova: HTTP ${response.status}`)
        return response.arrayBuffer()
      })())

  mediaServer = createServer((request, response) => {
    const pathname = new URL(request.url, 'http://localhost').pathname
    requests.push({ pathname, userAgent: request.headers['user-agent'], referer: request.headers.referer, host: request.headers.host })
    if (request.method === 'OPTIONS') {
      response.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': request.headers['access-control-request-headers'] || '*',
        'Access-Control-Max-Age': '600',
      })
      response.end()
      return
    }
    if (pathname === '/list.m3u') {
      response.writeHead(200, { 'Content-Type': 'audio/x-mpegurl' })
      response.end('#EXTM3U\n#EXTINF:-1 group-title="Test",Canale nella lista\nhttp://127.0.0.1/live.ts\n')
      return
    }
    if (pathname === '/relinker/no-extension') {
      response.writeHead(302, { Location: '/hls/manifest' })
      response.end()
      return
    }
    if (pathname === '/live.ts') {
      if (request.headers['x-ts-header'] !== 'ok') {
        response.writeHead(403).end('Header MPEG-TS mancante')
        return
      }
      response.writeHead(200, { 'Content-Type': 'video/mp2t', 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' })
      response.write(segment)
      const timer = setInterval(() => {
        if (!response.destroyed) response.write(segment)
      }, 1000)
      response.on('close', () => clearInterval(timer))
      return
    }
    const requiresReferrer = pathname !== '/hls/manifest' && pathname !== '/redirect-segment.ts'
    if (request.headers['user-agent'] !== 'SmokeAgent/1.0'
      || request.headers['x-smoke-header'] !== 'ok'
      || (requiresReferrer && request.headers.referer !== 'https://smoke.example/')) {
      response.writeHead(403).end('Header personalizzati mancanti')
      return
    }
    if (pathname === '/redirect-playback.m3u8') {
      response.writeHead(302, { Location: `http://127.0.0.1:${redirectPort}/redirect-target.m3u8` })
      response.end()
      return
    }
    if (pathname === '/nested/media.m3u8' || pathname === '/hls/manifest') {
      if (pathname === '/hls/manifest' && request.headers.cookie !== 'smoke=ok') {
        response.writeHead(403).end('Cookie mancante')
        return
      }
      const segmentPath = pathname === '/hls/manifest' ? '/redirect-segment.ts' : '/segment.ts'
      response.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' })
      response.end(`#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:10\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:10.000,\n${segmentPath}\n#EXT-X-ENDLIST\n`)
      return
    }
    if (pathname === '/segment.ts' || pathname === '/redirect-segment.ts') {
      const range = request.headers.range?.match(/bytes=(\d+)-(\d*)/)
      if (range) {
        const start = Number(range[1])
        const end = range[2] ? Math.min(Number(range[2]), segment.length - 1) : segment.length - 1
        response.writeHead(206, {
          'Content-Type': 'video/mp2t',
          'Content-Length': end - start + 1,
          'Content-Range': `bytes ${start}-${end}/${segment.length}`,
          'Accept-Ranges': 'bytes',
        })
        response.end(segment.subarray(start, end + 1))
      } else {
        response.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': segment.length, 'Accept-Ranges': 'bytes' })
        response.end(segment)
      }
      return
    }
    response.writeHead(404).end()
  })
  await new Promise((resolve) => mediaServer.listen(0, '127.0.0.1', resolve))
  const mediaPort = mediaServer.address().port

  redirectServer = createServer((request, response) => {
    const pathname = new URL(request.url, 'http://localhost').pathname
    redirectTargetRequests.push({
      pathname,
      host: request.headers.host,
      userAgent: request.headers['user-agent'],
      referer: request.headers.referer,
      cookie: request.headers.cookie,
      smokeHeader: request.headers['x-smoke-header'],
    })
    const headersOk = request.headers['user-agent'] === 'SmokeAgent/1.0'
      && request.headers.referer === 'https://smoke.example/'
      && request.headers.cookie === 'smoke=ok'
      && request.headers['x-smoke-header'] === 'ok'
      && request.headers.host === 'redirect.example'
    if (!headersOk) {
      response.writeHead(403).end('Header mancanti dopo il redirect')
      return
    }
    if (pathname === '/redirect-target.m3u8') {
      response.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' })
      response.end('#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:10\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:10.000,\n/redirect-target.ts\n#EXT-X-ENDLIST\n')
      return
    }
    if (pathname === '/redirect-target.ts') {
      response.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': segment.length })
      response.end(segment)
      return
    }
    response.writeHead(404).end()
  })
  await new Promise((resolve) => redirectServer.listen(0, '127.0.0.1', resolve))
  redirectPort = redirectServer.address().port

  if (!packagedExecutable) {
    start(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', String(devPort), '--strictPort'], 'Vite')
    await waitFor(async () => (await fetch(devUrl)).ok, 'avvio di Vite')
  }

  const electronArgs = packagedExecutable
    ? [`--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`]
    : ['.', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`]
  start(packagedExecutable || electronBinary, electronArgs, 'Electron', packagedExecutable ? {} : { VITE_DEV_SERVER_URL: devUrl })
  const target = await waitFor(async () => {
    const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()
    return targets.find((item) => item.type === 'page' && (packagedExecutable || item.url.includes(devUrl)))
  }, 'apertura di Electron')
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  cdp = new Devtools(socket)
  await cdp.send('Runtime.enable')
  await cdp.send('Page.enable')
  await waitFor(() => cdp.evaluate("Boolean(document.querySelector('.app-shell'))"), 'caricamento interfaccia')

  const downloadedPlaylist = await cdp.evaluate(`window.iptv.fetchText(${JSON.stringify(`http://127.0.0.1:${mediaPort}/list.m3u`)})`)
  if (!downloadedPlaylist.ok || !downloadedPlaylist.content.includes('Canale nella lista')) {
    throw new Error(`IPC download playlist fallito: ${JSON.stringify(downloadedPlaylist)}`)
  }

  const data = {
    version: 1,
    playlists: [{ id: 'smoke-list', name: 'Playlist smoke test', type: 'url', url: `http://127.0.0.1:${mediaPort}/list.m3u`, channelCount: 1, lastUpdated: new Date().toISOString() }],
    channels: [{
      id: 'smoke-channel', playlistId: 'smoke-list', name: 'Canale smoke test',
      url: `http://127.0.0.1:${mediaPort}/nested/media.m3u8`, group: 'Test', position: 0,
      userAgent: 'SmokeAgent/1.0', referrer: 'https://smoke.example/', headers: { 'X-Smoke-Header': 'ok' },
    }],
    favorites: ['smoke-channel'],
    epgSources: [],
    activeEpgId: null,
  }
  await cdp.evaluate(`window.iptv.saveData(${JSON.stringify(data)})`)
  await cdp.send('Page.reload', { ignoreCache: true })
  await waitFor(() => cdp.evaluate("document.querySelector('.player-channel h1')?.textContent === 'Canale smoke test'"), 'caricamento canale')
  await waitFor(() => cdp.evaluate("document.querySelector('video')?.readyState >= 2 && document.querySelector('video')?.currentTime > 0"), 'riproduzione video', 30_000)

  const result = await cdp.evaluate(`({
    title: document.querySelector('.player-channel h1')?.textContent,
    favorite: Boolean(document.querySelector('.player-heading-actions .is-favorite')),
    readyState: document.querySelector('video')?.readyState,
    currentTime: document.querySelector('video')?.currentTime,
    videoWidth: document.querySelector('video')?.videoWidth,
    videoHeight: document.querySelector('video')?.videoHeight,
    apiAvailable: Boolean(window.iptv),
  })`)
  const validRequests = requests.filter((request) => request.pathname === '/nested/media.m3u8' || request.pathname === '/segment.ts')
  if (validRequests.length < 2) throw new Error(`Richiese HLS insufficienti: ${JSON.stringify(requests)}`)
  if (!result.favorite || !result.apiAvailable || result.videoWidth <= 0) throw new Error(`Verifica UI fallita: ${JSON.stringify(result)}`)

  const redirectData = {
    ...data,
    playlists: [{ id: 'redirect-list', name: 'Redirect HLS smoke test', type: 'url', url: `http://127.0.0.1:${mediaPort}/relinker/no-extension`, channelCount: 1 }],
    channels: [{
      id: 'redirect-channel', playlistId: 'redirect-list', name: 'Canale senza estensione',
      url: `http://127.0.0.1:${mediaPort}/relinker/no-extension`, group: 'Test', position: 0,
      userAgent: 'SmokeAgent/1.0',
      headers: { 'X-Smoke-Header': 'ok', Host: 'redirect.example', Cookie: 'smoke=ok' },
    }],
    favorites: [],
  }
  await cdp.evaluate(`window.iptv.saveData(${JSON.stringify(redirectData)})`)
  await cdp.send('Page.reload', { ignoreCache: true })
  await waitFor(() => cdp.evaluate("document.querySelector('.player-channel h1')?.textContent === 'Canale senza estensione'"), 'caricamento canale senza estensione')
  await waitFor(() => cdp.evaluate("document.querySelector('video')?.readyState >= 2 && document.querySelector('video')?.currentTime > 0"), 'riproduzione HLS da redirect', 30_000)
  const redirectResult = await cdp.evaluate(`({
    title: document.querySelector('.player-channel h1')?.textContent,
    readyState: document.querySelector('video')?.readyState,
    currentTime: document.querySelector('video')?.currentTime,
    videoWidth: document.querySelector('video')?.videoWidth,
    videoHeight: document.querySelector('video')?.videoHeight,
    error: document.querySelector('.video-error p')?.textContent,
  })`)
  if (!redirectResult.videoWidth || redirectResult.error) throw new Error(`Riproduzione HLS da redirect fallita: ${JSON.stringify(redirectResult)}`)
  const redirectRequests = requests.filter((request) => request.host === 'redirect.example')
  if (redirectRequests.length < 2) throw new Error(`Header Host non applicato alle richieste HLS: ${JSON.stringify(requests)}`)
  if (redirectRequests.some((request) => request.referer)) throw new Error(`Referer locale non rimosso: ${JSON.stringify(redirectRequests)}`)

  const playbackRedirectData = {
    ...data,
    playlists: [{ id: 'playback-redirect-list', name: 'Playback redirect smoke test', type: 'url', url: `http://127.0.0.1:${mediaPort}/redirect-playback.m3u8`, channelCount: 1 }],
    channels: [{
      id: 'playback-redirect-channel', playlistId: 'playback-redirect-list', name: 'Canale redirect in playback',
      url: `http://127.0.0.1:${mediaPort}/redirect-playback.m3u8`, group: 'Test', position: 0,
      userAgent: 'SmokeAgent/1.0', referrer: 'https://smoke.example/',
      headers: { 'X-Smoke-Header': 'ok', Host: 'redirect.example', Cookie: 'smoke=ok' },
    }],
    favorites: [],
  }
  await cdp.evaluate(`window.iptv.saveData(${JSON.stringify(playbackRedirectData)})`)
  await cdp.send('Page.reload', { ignoreCache: true })
  await waitFor(() => cdp.evaluate("document.querySelector('.player-channel h1')?.textContent === 'Canale redirect in playback'"), 'caricamento redirect in playback')
  await waitFor(() => cdp.evaluate("document.querySelector('video')?.readyState >= 2 && document.querySelector('video')?.currentTime > 0"), 'riproduzione con redirect', 30_000)
  const playbackRedirectResult = await cdp.evaluate(`({
    title: document.querySelector('.player-channel h1')?.textContent,
    readyState: document.querySelector('video')?.readyState,
    currentTime: document.querySelector('video')?.currentTime,
    videoWidth: document.querySelector('video')?.videoWidth,
    videoHeight: document.querySelector('video')?.videoHeight,
    error: document.querySelector('.video-error p')?.textContent,
  })`)
  if (!playbackRedirectResult.videoWidth || playbackRedirectResult.error) {
    throw new Error(`Riproduzione con redirect fallita: ${JSON.stringify(playbackRedirectResult)}`)
  }
  if (redirectTargetRequests.length < 2) {
    throw new Error(`Richieste al server di redirect insufficienti: ${JSON.stringify(redirectTargetRequests)}`)
  }
  const redirectManifest = redirectTargetRequests.find((request) => request.pathname === '/redirect-target.m3u8')
  if (!redirectManifest
    || redirectManifest.userAgent !== 'SmokeAgent/1.0'
    || redirectManifest.referer !== 'https://smoke.example/'
    || redirectManifest.cookie !== 'smoke=ok'
    || redirectManifest.smokeHeader !== 'ok'
    || redirectManifest.host !== 'redirect.example') {
    throw new Error(`Header non propagati al redirect: ${JSON.stringify(redirectTargetRequests)}`)
  }

  let mpegtsResult = null
  if (process.env.IPTV_SMOKE_MPEGTS === '1') {
    const mpegtsData = {
      ...data,
      playlists: [{ id: 'ts-list', name: 'MPEG-TS smoke test', type: 'url', url: `http://127.0.0.1:${mediaPort}/live.ts`, channelCount: 1 }],
      channels: [{
        id: 'ts-channel', playlistId: 'ts-list', name: 'Canale MPEG-TS',
        url: `http://127.0.0.1:${mediaPort}/live.ts`, group: 'Test', position: 0,
        headers: { 'X-Ts-Header': 'ok' },
      }],
      favorites: [],
    }
    await cdp.evaluate(`window.iptv.saveData(${JSON.stringify(mpegtsData)})`)
    await cdp.send('Page.reload', { ignoreCache: true })
    await waitFor(() => cdp.evaluate("document.querySelector('.player-channel h1')?.textContent === 'Canale MPEG-TS'"), 'caricamento canale MPEG-TS')
    await waitFor(() => cdp.evaluate("document.querySelector('video')?.readyState >= 2 && document.querySelector('video')?.currentTime > 0"), 'riproduzione MPEG-TS', 30_000)
    mpegtsResult = await cdp.evaluate(`({
      readyState: document.querySelector('video')?.readyState,
      currentTime: document.querySelector('video')?.currentTime,
      videoWidth: document.querySelector('video')?.videoWidth,
      videoHeight: document.querySelector('video')?.videoHeight,
      error: document.querySelector('.video-error p')?.textContent,
    })`)
    if (!mpegtsResult.videoWidth || mpegtsResult.error) throw new Error(`Riproduzione MPEG-TS fallita: ${JSON.stringify(mpegtsResult)}`)
  }

  let dashResult = null
  if (process.env.IPTV_SMOKE_DASH_URL) {
    const dashData = {
      ...data,
      playlists: [{ id: 'dash-list', name: 'DASH smoke test', type: 'url', url: process.env.IPTV_SMOKE_DASH_URL, channelCount: 1 }],
      channels: [{
        id: 'dash-channel', playlistId: 'dash-list', name: 'Canale DASH',
        url: process.env.IPTV_SMOKE_DASH_URL, group: 'Test', position: 0,
      }],
      favorites: [],
    }
    const clearKey = process.env.IPTV_SMOKE_CLEARKEY?.split(':')
    if (clearKey?.[0] && clearKey[1]) {
      dashData.channels[0].clearKeys = { [clearKey[0].trim()]: clearKey[1].trim() }
    }
    await cdp.evaluate(`window.iptv.saveData(${JSON.stringify(dashData)})`)
    await cdp.send('Page.reload', { ignoreCache: true })
    await waitFor(() => cdp.evaluate("document.querySelector('.player-channel h1')?.textContent === 'Canale DASH'"), 'caricamento canale DASH')
    await waitFor(() => cdp.evaluate("document.querySelector('video')?.readyState >= 2 && document.querySelector('video')?.currentTime > 0"), 'riproduzione DASH', 45_000)
    dashResult = await cdp.evaluate(`({
      readyState: document.querySelector('video')?.readyState,
      currentTime: document.querySelector('video')?.currentTime,
      videoWidth: document.querySelector('video')?.videoWidth,
      videoHeight: document.querySelector('video')?.videoHeight,
      error: document.querySelector('.video-error p')?.textContent,
    })`)
    if (!dashResult.videoWidth || dashResult.error) throw new Error(`Riproduzione DASH fallita: ${JSON.stringify(dashResult)}`)
  }

  let webResult = null
  if (process.env.IPTV_SMOKE_WEB_URL) {
    const webData = {
      ...data,
      playlists: [{ id: 'web-list', name: 'Web smoke test', type: 'url', url: process.env.IPTV_SMOKE_WEB_URL, channelCount: 1 }],
      channels: [{
        id: 'web-channel', playlistId: 'web-list', name: 'Canale web',
        url: process.env.IPTV_SMOKE_WEB_URL, group: 'Test', position: 0,
      }],
      favorites: [],
    }
    await cdp.evaluate(`window.iptv.saveData(${JSON.stringify(webData)})`)
    await cdp.send('Page.reload', { ignoreCache: true })
    await waitFor(() => cdp.evaluate("document.querySelector('.player-channel h1')?.textContent === 'Canale web'"), 'caricamento canale web')
    await waitFor(() => cdp.evaluate("document.querySelector('video')?.currentTime > 0 || Boolean(document.querySelector('.web-fallback-view'))"), 'estrazione o fallback web', 45_000)
    webResult = await cdp.evaluate(`({
      mode: document.querySelector('.web-fallback-view') ? 'webview' : 'stream',
      currentTime: document.querySelector('video')?.currentTime,
      videoWidth: document.querySelector('video')?.videoWidth,
      error: document.querySelector('.video-error p')?.textContent,
    })`)
    if (webResult.error || (!webResult.currentTime && webResult.mode !== 'webview')) {
      throw new Error(`Canale web non riprodotto: ${JSON.stringify(webResult)}`)
    }
  }

  if (browserErrors.length > 0) throw new Error(`Errori nel renderer: ${browserErrors.join(' | ')}`)

  console.log('Smoke test superato')
  console.log(JSON.stringify({ ...result, redirect: redirectResult, playbackRedirect: playbackRedirectResult, mpegts: mpegtsResult, dash: dashResult, web: webResult, requests: validRequests }, null, 2))
  socket.close()
} catch (error) {
  const state = cdp ? await cdp.evaluate(`(() => {
    const video = document.querySelector('video');
    return {
      heading: document.querySelector('.player-channel h1')?.textContent,
      error: document.querySelector('.video-error p')?.textContent,
      loading: Boolean(document.querySelector('.video-overlay')),
      video: video ? { readyState: video.readyState, networkState: video.networkState, currentTime: video.currentTime, paused: video.paused, error: video.error?.message, src: video.src } : null,
      resources: performance.getEntriesByType('resource').map(entry => entry.name).filter(name => name.startsWith('stream:')),
    };
  })()`).catch(() => null) : null
  console.error('Diagnostica smoke test:')
  console.error(JSON.stringify({ state, requests, browserErrors, browserWarnings, electronLog: processLogs.get('Electron') }, null, 2))
  throw error
} finally {
  for (const child of children.reverse()) child.kill()
  if (mediaServer?.listening) await new Promise((resolve) => mediaServer.close(resolve))
  if (redirectServer?.listening) await new Promise((resolve) => redirectServer.close(resolve))
  await rm(temporary, { recursive: true, force: true }).catch(() => {})
}
