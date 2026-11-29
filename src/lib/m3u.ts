import type { Channel } from '../types'

interface Attributes {
  [key: string]: string
}

function parseAttributes(value: string): Attributes {
  const attributes: Attributes = {}
  const expression = /([\w-]+)=(?:"([^"]*)"|'([^']*)'|([^\s]+))/g
  let match: RegExpExecArray | null
  while ((match = expression.exec(value))) {
    attributes[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? ''
  }
  return attributes
}

function findMetadataSeparator(value: string): number {
  let quoted = false
  let quote = ''
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index]
    if ((character === '"' || character === "'") && value[index - 1] !== '\\') {
      if (quoted && character === quote) quoted = false
      else if (!quoted) {
        quoted = true
        quote = character
      }
    } else if (character === ',' && !quoted) {
      return index
    }
  }
  return -1
}

function stripQuotes(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length >= 2) {
    const first = trimmed[0]
    const last = trimmed[trimmed.length - 1]
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

function decodeHeaderValue(value: string, plusAsSpace = false): string {
  let result = stripQuotes(value)
  try {
    if (plusAsSpace) result = result.replace(/\+/g, ' ')
    if (/%[0-9a-f]{2}/i.test(result)) result = decodeURIComponent(result)
  } catch {
    // Mantiene il valore originale se la codifica non è valida.
  }
  return result
}

function setHeader(headers: Attributes, name: string, value: string): void {
  const headerName = name.trim()
  const headerValue = value.trim()
  if (!headerName || /[\r\n]/.test(headerName) || /[\r\n]/.test(headerValue)) return
  const existing = Object.keys(headers).find((key) => key.toLowerCase() === headerName.toLowerCase())
  if (existing) delete headers[existing]
  headers[headerName] = headerValue
}

function mergeHeaders(target: Attributes, source: Attributes): void {
  for (const [name, value] of Object.entries(source)) setHeader(target, name, value)
}

function parseHeaderString(value?: string): Attributes {
  const headers: Attributes = {}
  if (!value) return headers
  let input = stripQuotes(value)
  if (!input.includes('=')) {
    try {
      input = decodeURIComponent(input)
    } catch {
      // Mantiene il valore originale se la codifica non è valida.
    }
  }
  const parts = input.includes('&') ? input.split('&') : input.split('|')
  for (const part of parts) {
    const separator = part.indexOf('=')
    if (separator <= 0) continue
    const name = decodeHeaderValue(part.slice(0, separator), true)
    const headerValue = decodeHeaderValue(part.slice(separator + 1), true)
    setHeader(headers, name, headerValue)
  }
  return headers
}

function parseExthttp(value?: string): Attributes {
  const headers: Attributes = {}
  if (!value) return headers
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    try {
      parsed = JSON.parse(decodeURIComponent(value))
    } catch {
      // Ignora un blocco EXTHTTP malformato.
      return headers
    }
  }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    for (const [name, headerValue] of Object.entries(parsed)) {
      if (typeof headerValue === 'string') setHeader(headers, name, headerValue)
    }
  }
  return headers
}

function normalizeClearKey(value: string): string | undefined {
  const normalized = stripQuotes(value).replace(/^0x/i, '').replace(/-/g, '').toLowerCase()
  return /^[a-f0-9]{32}$/.test(normalized) ? normalized : undefined
}

function parseClearKey(value?: string): { keys: Record<string, string>; headers: Attributes } {
  const keys: Record<string, string> = {}
  const result = { keys, headers: {} as Attributes }
  if (!value) return result
  let input = value.trim()
  try {
    if (/%[0-9a-f]{2}/i.test(input)) input = decodeURIComponent(input)
  } catch {
    // Mantiene il valore originale se la codifica non è valida.
  }
  const pipeIndex = input.indexOf('|')
  if (pipeIndex >= 0) {
    result.headers = parseHeaderString(input.slice(pipeIndex + 1))
    input = input.slice(0, pipeIndex)
  }
  input = stripQuotes(input).replace(/\\"/g, '"')
  const jsonStart = input.indexOf('{')
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(input.slice(jsonStart))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [keyId, key] of Object.entries(parsed)) {
          if (typeof key !== 'string') continue
          const normalizedId = normalizeClearKey(keyId)
          const normalizedKey = normalizeClearKey(key)
          if (normalizedId && normalizedKey) keys[normalizedId] = normalizedKey
        }
      }
    } catch {
      // Fallback sulla lettura delle coppie keyId:key.
    }
  }
  const matches = input.matchAll(/["']?((?:0x)?[a-f0-9][a-f0-9-]{30,})["']?\s*:\s*["']?((?:0x)?[a-f0-9][a-f0-9-]{30,})["']?/gi)
  for (const match of matches) {
    const keyId = normalizeClearKey(match[1])
    const key = normalizeClearKey(match[2])
    if (keyId && key) keys[keyId] = key
  }
  return result
}

function resolveStreamUrl(value: string, baseUrl?: string): { url: string; attributes: Attributes } {
  const pipeIndex = value.indexOf('|')
  const cleanValue = (pipeIndex >= 0 ? value.slice(0, pipeIndex) : value).trim()
  const url = baseUrl ? new URL(cleanValue, baseUrl).href : cleanValue
  const attributes: Attributes = {}
  if (pipeIndex >= 0) {
    for (const part of value.slice(pipeIndex + 1).split('|')) {
      const separator = part.indexOf('=')
      if (separator <= 0) continue
      const name = decodeHeaderValue(part.slice(0, separator), true)
      if (name) attributes[name.toLowerCase()] = decodeHeaderValue(part.slice(separator + 1), true)
    }
  }
  return { url, attributes }
}

export function parseM3u(content: string, playlistId: string, baseUrl?: string): Channel[] {
  const text = content.replace(/^\uFEFF/, '')
  if (!/^[ \t]*#EXTM3U/im.test(text) && !/^[ \t]*#EXTINF:/im.test(text)) {
    throw new Error('Il file non è una playlist M3U valida')
  }
  const lines = text.split(/\r?\n/)
  const channels: Channel[] = []
  let pending: {
    name: string
    url?: string
    attributes: Attributes
    options: Attributes
  } | null = null
  let leadingOptions: Attributes = {}

  const pushPending = () => {
    if (!pending?.url) return
    const resolved = resolveStreamUrl(pending.url, baseUrl)
    const options = { ...pending.options, ...resolved.attributes }
    const licenseType = stripQuotes(String(options['kodi.inputstream.adaptive.license_type'] || '')).toLowerCase()
    const license = licenseType === 'clearkey' || licenseType === 'org.w3.clearkey'
      ? parseClearKey(options['kodi.inputstream.adaptive.license_key'])
      : { keys: {} as Record<string, string>, headers: {} as Attributes }

    const headers: Attributes = {}
    mergeHeaders(headers, parseExthttp(options.exthttp))
    const vlcHeaders: Attributes = {}
    if (options['http-user-agent']) setHeader(vlcHeaders, 'User-Agent', decodeHeaderValue(options['http-user-agent']))
    const vlcReferrer = options['http-referrer'] || options['http-referer']
    if (vlcReferrer) setHeader(vlcHeaders, 'Referer', decodeHeaderValue(vlcReferrer))
    if (options['http-origin']) setHeader(vlcHeaders, 'Origin', decodeHeaderValue(options['http-origin']))
    if (options['http-cookie']) setHeader(vlcHeaders, 'Cookie', decodeHeaderValue(options['http-cookie']))
    mergeHeaders(headers, vlcHeaders)
    mergeHeaders(headers, license.headers)
    mergeHeaders(headers, parseHeaderString(options['kodi.inputstream.adaptive.manifest_headers']))
    mergeHeaders(headers, parseHeaderString(options['kodi.inputstream.adaptive.stream_headers']))
    for (const [name, headerValue] of Object.entries(resolved.attributes)) {
      setHeader(headers, name, headerValue)
    }
    const headerValue = (name: string) => Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1]
    const declaredType = stripQuotes(String(options['kodi.inputstream.adaptive.file_type'] || options['kodi.inputstream.adaptive.manifest_type'] || '')).toLowerCase()
    const manifestType = ['mpd', 'dash'].includes(declaredType)
      ? 'dash'
      : ['m3u8', 'hls'].includes(declaredType)
        ? 'hls'
        : ['ts', 'mpegts', 'm2ts'].includes(declaredType)
          ? 'mpegts'
          : ['mp4', 'webm'].includes(declaredType)
            ? 'native'
            : undefined
    const firstClearKey = Object.entries(license.keys)[0]
    const tvgId = pending.attributes['tvg-id']?.trim() || undefined
    let fallbackName = 'Canale senza nome'
    try {
      fallbackName = decodeURIComponent(new URL(resolved.url).pathname.split('/').filter(Boolean).pop() || fallbackName)
    } catch {
      // Per URL non assoluti provenienti da file locali manteniamo il nome generico.
    }
    const name = pending.name.trim() || pending.attributes['tvg-name']?.trim() || fallbackName
    const group = pending.attributes['group-title']?.trim() || 'Senza gruppo'
    let forcedUserAgent: string | undefined
    try {
      forcedUserAgent = new URL(resolved.url).searchParams.get('forceUserAgent')?.trim() || undefined
    } catch {
      forcedUserAgent = undefined
    }
    const identity = `${resolved.url}|${tvgId || ''}|${name}|${group}`
    let hash = 2166136261
    for (let index = 0; index < identity.length; index += 1) {
      hash ^= identity.charCodeAt(index)
      hash = Math.imul(hash, 16777619)
    }
    channels.push({
      id: `${playlistId}-${(hash >>> 0).toString(36)}`,
      playlistId,
      name,
      url: resolved.url,
      logo: pending.attributes['tvg-logo']?.trim() || undefined,
      group,
      tvgId,
      tvgName: pending.attributes['tvg-name']?.trim() || undefined,
      userAgent: headerValue('user-agent') || forcedUserAgent,
      referrer: headerValue('referer') || headerValue('referrer'),
      headers: Object.keys(headers).length > 0 ? headers : undefined,
      manifestType,
      clearKey: firstClearKey ? { keyId: firstClearKey[0], key: firstClearKey[1] } : undefined,
      clearKeys: Object.keys(license.keys).length > 0 ? license.keys : undefined,
      position: channels.length,
    })
    pending = null
  }

  for (const originalLine of lines) {
    const line = originalLine.trim()
    if (!line || line.toUpperCase() === '#EXTM3U') continue
    if (line.toUpperCase().startsWith('#EXTINF:')) {
      pushPending()
      const separator = findMetadataSeparator(line)
      const metadata = separator >= 0 ? line.slice(0, separator) : line
      const name = separator >= 0 ? line.slice(separator + 1).trim() : ''
      pending = { name, attributes: parseAttributes(metadata), options: { ...leadingOptions } }
      leadingOptions = {}
    } else if (line.toUpperCase().startsWith('#EXTGRP:') && pending) {
      pending.attributes['group-title'] = line.slice(8).trim()
    } else if (line.toUpperCase().startsWith('#EXTVLCOPT:')) {
      const option = line.slice(11)
      const separator = option.indexOf('=')
      if (separator > 0) {
        const key = option.slice(0, separator).trim().toLowerCase()
        const value = option.slice(separator + 1).trim()
        if (pending) pending.options[key] = value
        else leadingOptions[key] = value
      }
    } else if (line.toUpperCase().startsWith('#KODIPROP:')) {
      const option = line.slice(10)
      const separator = option.indexOf('=')
      if (separator > 0) {
        const key = `kodi.${option.slice(0, separator).trim().toLowerCase()}`
        const value = option.slice(separator + 1).trim()
        if (pending) pending.options[key] = value
        else leadingOptions[key] = value
      }
    } else if (line.toUpperCase().startsWith('#EXTHTTP:')) {
      const value = line.slice(9).trim()
      if (pending) pending.options.exthttp = value
      else leadingOptions.exthttp = value
    } else if (!line.startsWith('#')) {
      if (!pending) {
        pending = { name: '', attributes: {}, options: { ...leadingOptions } }
        leadingOptions = {}
      }
      pending.url = line
      pushPending()
    }
  }
  pushPending()
  if (channels.length === 0) throw new Error('Nessun canale trovato nella playlist')
  return channels
}
