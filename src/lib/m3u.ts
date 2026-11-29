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

function parseHeaderString(value?: string): Attributes {
  const headers: Attributes = {}
  if (!value) return headers
  for (const part of value.split('&')) {
    const separator = part.indexOf('=')
    if (separator <= 0) continue
    const name = part.slice(0, separator).trim()
    let headerValue = part.slice(separator + 1).trim()
    try {
      headerValue = decodeURIComponent(headerValue.replace(/\+/g, ' '))
    } catch {
      // Mantiene il valore originale se la codifica non è valida.
    }
    if (name && !/[\r\n]/.test(headerValue)) headers[name] = headerValue
  }
  return headers
}

function parseClearKey(value?: string): Record<string, string> {
  const keys: Record<string, string> = {}
  if (!value) return keys
  const matches = value.matchAll(/([a-f0-9]{32})\s*:\s*([a-f0-9]{32})/gi)
  for (const match of matches) keys[match[1].toLowerCase()] = match[2].toLowerCase()
  return keys
}

function resolveStreamUrl(value: string, baseUrl?: string): { url: string; attributes: Attributes } {
  const pipeIndex = value.indexOf('|')
  const cleanValue = (pipeIndex >= 0 ? value.slice(0, pipeIndex) : value).trim()
  const url = baseUrl ? new URL(cleanValue, baseUrl).href : cleanValue
  const attributes: Attributes = {}
  if (pipeIndex >= 0) {
    for (const part of value.slice(pipeIndex + 1).split('|')) {
      const separator = part.indexOf('=')
      if (separator > 0) attributes[part.slice(0, separator).trim().toLowerCase()] = part.slice(separator + 1).trim()
    }
  }
  return { url, attributes }
}

export function parseM3u(content: string, playlistId: string, baseUrl?: string): Channel[] {
  const text = content.replace(/^\uFEFF/, '')
  if (!/^#EXTM3U/im.test(text)) throw new Error('Il file non è una playlist M3U valida')
  const lines = text.split(/\r?\n/)
  const channels: Channel[] = []
  let pending: {
    name: string
    url?: string
    attributes: Attributes
    options: Attributes
  } | null = null

  const pushPending = () => {
    if (!pending?.url) return
    const resolved = resolveStreamUrl(pending.url, baseUrl)
    const options = { ...pending.options, ...resolved.attributes }
    const headers: Attributes = {}
    if (options.exthttp) {
      try {
        const parsed = JSON.parse(options.exthttp)
        if (parsed && typeof parsed === 'object') {
          for (const [header, headerValue] of Object.entries(parsed)) {
            if (typeof headerValue === 'string' && !/[\r\n]/.test(headerValue)) headers[header] = headerValue
          }
        }
      } catch {
        // Ignora un blocco EXTHTTP malformato.
      }
    }
    Object.assign(headers, {
      ...parseHeaderString(options['kodi.inputstream.adaptive.stream_headers']),
      ...parseHeaderString(options['kodi.inputstream.adaptive.manifest_headers']),
    })
    for (const [name, headerValue] of Object.entries(resolved.attributes)) {
      if (['user-agent', 'referer', 'referrer', 'origin', 'cookie', 'authorization'].includes(name.toLowerCase())) {
        headers[name] = headerValue
      }
    }
    if (options['http-origin']) headers.Origin = options['http-origin']
    const headerValue = (name: string) => Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1]
    const declaredType = (options['kodi.inputstream.adaptive.file_type'] || options['kodi.inputstream.adaptive.manifest_type'] || '').toLowerCase()
    const manifestType = ['mpd', 'dash'].includes(declaredType)
      ? 'dash'
      : ['m3u8', 'hls'].includes(declaredType)
        ? 'hls'
        : ['ts', 'mpegts', 'm2ts'].includes(declaredType)
          ? 'mpegts'
          : ['mp4', 'webm'].includes(declaredType)
            ? 'native'
            : undefined
    const licenseType = options['kodi.inputstream.adaptive.license_type']?.toLowerCase()
    const parsedClearKey = licenseType === 'clearkey' || licenseType === 'org.w3.clearkey'
      ? parseClearKey(options['kodi.inputstream.adaptive.license_key'])
      : {}
    const firstClearKey = Object.entries(parsedClearKey)[0]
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
      userAgent: options['http-user-agent'] || options['user-agent'] || headerValue('user-agent') || forcedUserAgent,
      referrer: options['http-referrer'] || options['referer'] || options['referrer'] || headerValue('referer'),
      headers: Object.keys(headers).length > 0 ? headers : undefined,
      manifestType,
      clearKey: firstClearKey ? { keyId: firstClearKey[0], key: firstClearKey[1] } : undefined,
      clearKeys: Object.keys(parsedClearKey).length > 0 ? parsedClearKey : undefined,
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
      pending = { name, attributes: parseAttributes(metadata), options: {} }
    } else if (line.toUpperCase().startsWith('#EXTGRP:') && pending) {
      pending.attributes['group-title'] = line.slice(8).trim()
    } else if (line.toUpperCase().startsWith('#EXTVLCOPT:') && pending) {
      const option = line.slice(11)
      const separator = option.indexOf('=')
      if (separator > 0) pending.options[option.slice(0, separator).trim().toLowerCase()] = option.slice(separator + 1).trim()
    } else if (line.toUpperCase().startsWith('#KODIPROP:') && pending) {
      const option = line.slice(10)
      const separator = option.indexOf('=')
      if (separator > 0) pending.options[`kodi.${option.slice(0, separator).trim()}`] = option.slice(separator + 1).trim()
    } else if (line.toUpperCase().startsWith('#EXTHTTP:') && pending) {
      pending.options.exthttp = line.slice(9).trim()
    } else if (!line.startsWith('#')) {
      if (!pending) pending = { name: '', attributes: {}, options: {} }
      pending.url = line
      pushPending()
    }
  }
  pushPending()
  if (channels.length === 0) throw new Error('Nessun canale trovato nella playlist')
  return channels
}
