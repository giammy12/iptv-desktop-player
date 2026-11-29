import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const electronBinary = require('electron')
const packagedExecutable = process.env.IPTV_LIVE_PACKAGED
const configRoot = process.platform === 'win32'
  ? path.join(process.env.APPDATA || path.join(homedir(), 'AppData', 'Roaming'))
  : path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), '.config'))
const dataFile = process.env.IPTV_DATA_FILE || path.join(configRoot, 'iptv-desktop-player', 'iptv-desktop-data.json')
const profile = await mkdtemp(path.join(tmpdir(), 'iptv-live-ui-'))
const debugPort = 9341
const devPort = Number(process.env.IPTV_LIVE_PORT || 5173)
const devUrl = `http://127.0.0.1:${devPort}`
const children = []
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitFor(check, label, timeout = 30_000) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    try {
      const value = await check()
      if (value) return value
    } catch {}
    await delay(150)
  }
  throw new Error(`Timeout: ${label}`)
}

function start(command, args, label, extraEnv = {}) {
  const child = spawn(command, args, {
    cwd: root,
    env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true', ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  children.push(child)
  child.stderr.on('data', (chunk) => {
    const text = chunk.toString()
    if (/error|exception|failed/i.test(text)) process.stderr.write(`[${label}] ${text}`)
  })
  return child
}

class Devtools {
  constructor(socket) {
    this.socket = socket
    this.id = 0
    this.pending = new Map()
    this.events = []
    this.console = []
    this.requests = new Map()
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data)
      if (!message.id) {
        this.events.push(message)
        if (this.events.length > 3000) this.events.shift()
        if (message.method === 'Network.requestWillBeSent') {
          this.requests.set(message.params.requestId, message.params.request.url)
        }
        if (message.method === 'Runtime.exceptionThrown') {
          this.console.push(message.params.exceptionDetails?.text || 'Eccezione renderer')
        }
        if (message.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(message.params.type)) {
          this.console.push(message.params.args.map((arg) => arg.value || arg.description || '').join(' '))
        }
        return
      }
      const pending = this.pending.get(message.id)
      if (!pending) return
      this.pending.delete(message.id)
      if (message.error) pending.reject(new Error(message.error.message))
      else pending.resolve(message.result)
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
  const data = JSON.parse(await readFile(dataFile, 'utf8'))
  const chosen = []
  const add = (channel, label) => {
    if (channel && !chosen.some((item) => item.id === channel.id)) chosen.push({ ...channel, label })
  }
  const requested = process.env.IPTV_LIVE_NAMES?.split(',').map((name) => name.trim()).filter(Boolean)
  if (requested?.length) {
    for (const name of requested) add(data.channels.find((channel) => channel.name === name), 'richiesto')
  } else {
    for (const extension of ['m3u8', 'mpd', 'htm']) {
      data.channels.filter((channel) => channel.url.split('?')[0].toLowerCase().endsWith(`.${extension}`)).slice(0, 4).forEach((channel) => add(channel, extension))
    }
    for (const name of ['Rai 1', 'Sky TG24', 'DAZN 1', 'DAZN 1 (VODAFONE)']) {
      add(data.channels.find((channel) => channel.name === name), 'special')
    }
  }

  if (process.env.IPTV_LIVE_FORCE_SHAKA === '1') {
    const ids = new Set(chosen.map((channel) => channel.id))
    for (const channel of data.channels) {
      if (ids.has(channel.id) && channel.url.split('?')[0].toLowerCase().endsWith('.mpd')) {
        channel.clearKeys = { '11111111111111111111111111111111': '22222222222222222222222222222222' }
      }
    }
  }

  await mkdir(profile, { recursive: true })
  if (!packagedExecutable) {
    start(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', String(devPort), '--strictPort'], 'Vite')
    await waitFor(async () => (await fetch(devUrl)).ok, 'avvio Vite')
  }
  const launchArgs = packagedExecutable
    ? [`--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`]
    : ['.', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`]
  start(packagedExecutable || electronBinary, launchArgs, 'Electron', packagedExecutable ? {} : { VITE_DEV_SERVER_URL: devUrl })
  const target = await waitFor(async () => {
    const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()
    return targets.find((item) => item.type === 'page' && (packagedExecutable || item.url.includes(devUrl)))
  }, 'apertura Electron')
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  const cdp = new Devtools(socket)
  await cdp.send('Runtime.enable')
  await cdp.send('Page.enable')
  await cdp.send('Network.enable')
  await waitFor(() => cdp.evaluate("Boolean(document.querySelector('.app-shell'))"), 'interfaccia')
  await cdp.evaluate(`window.iptv.saveData(${JSON.stringify(data)})`)
  await cdp.send('Page.reload', { ignoreCache: true })
  await waitFor(() => cdp.evaluate("Boolean(document.querySelector('.app-shell'))"), 'ricaricamento')

  const results = []
  for (const channel of chosen) {
    const eventStart = cdp.events.length
    const nameJson = JSON.stringify(channel.name)
    await cdp.evaluate(`(() => {
      const input = document.querySelector('.global-search input');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, ${nameJson});
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`)
    await delay(250)
    const clicked = await cdp.evaluate(`(() => {
      const row = [...document.querySelectorAll('.channel-row')].find((item) => item.querySelector('.channel-copy strong')?.textContent === ${nameJson});
      if (!row) return false;
      row.querySelector('.channel-main')?.click();
      return true;
    })()`)
    if (!clicked) {
      results.push({ name: channel.name, label: channel.label, result: 'canale non trovato nella ricerca' })
      continue
    }
    const started = Date.now()
    let outcome = null
    while (Date.now() - started < 20_000) {
      outcome = await cdp.evaluate(`(() => ({
        heading: document.querySelector('.player-channel h1')?.textContent || '',
        error: document.querySelector('.video-error p')?.textContent || '',
        web: Boolean(document.querySelector('.web-fallback-view')),
        readyState: document.querySelector('video')?.readyState || 0,
        currentTime: document.querySelector('video')?.currentTime || 0,
        width: document.querySelector('video')?.videoWidth || 0,
      }))()`)
      if (outcome.error || outcome.web || (outcome.heading === channel.name && outcome.readyState >= 2 && outcome.currentTime > 0)) break
      await delay(250)
    }
    const network = cdp.events.slice(eventStart)
      .filter((event) => event.method === 'Network.loadingFailed' || event.method === 'Network.responseReceived')
      .slice(-12)
      .map((event) => {
        const data = event.params
        if (event.method === 'Network.loadingFailed') {
          const requestUrl = cdp.requests.get(data.requestId) || ''
          let safeUrl = ''
          try {
            const parsed = new URL(requestUrl)
            safeUrl = `${parsed.host}${parsed.pathname}`
          } catch {}
          return { failed: data.errorText, type: data.type, blocked: data.blockedReason || null, url: safeUrl }
        }
        try {
          const url = new URL(data.response.url)
          return { status: data.response.status, host: url.host, path: url.pathname, type: data.type }
        } catch {
          return null
        }
      })
      .filter(Boolean)
    results.push({
      name: channel.name,
      label: channel.label,
      result: outcome?.error ? 'errore' : outcome?.web ? 'pagina web' : outcome?.width ? 'ok' : 'timeout',
      error: outcome?.error || null,
      width: outcome?.width || 0,
      seconds: Math.round((Date.now() - started) / 100) / 10,
      network,
      console: cdp.console.slice(-15),
    })
    console.log(JSON.stringify(results.at(-1)))
  }

  console.log('\nRIEPILOGO')
  console.log(JSON.stringify(results, null, 2))
  socket.close()
} finally {
  for (const child of children.reverse()) child.kill()
  await rm(profile, { recursive: true, force: true }).catch(() => {})
}
