import type { AppData } from '../types'

export const emptyData: AppData = {
  version: 1,
  playlists: [],
  channels: [],
  favorites: [],
  epgSources: [],
  activeEpgId: null,
}

export function createId(): string {
  return crypto.randomUUID()
}

export function normalizeData(value: AppData | null): AppData {
  if (!value) return { ...emptyData }
  return {
    version: 1,
    playlists: Array.isArray(value.playlists) ? value.playlists : [],
    channels: Array.isArray(value.channels) ? value.channels : [],
    favorites: Array.isArray(value.favorites) ? value.favorites : [],
    epgSources: Array.isArray(value.epgSources) ? value.epgSources.map((source) => ({ ...source, programmes: source.programmes || [] })) : [],
    activeEpgId: value.activeEpgId || null,
  }
}

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567'

function encodeHost(host: string): string {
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

export function encodeStreamHeaders(headers: Record<string, string>): string | undefined {
  if (Object.keys(headers).length === 0) return undefined
  const bytes = new TextEncoder().encode(JSON.stringify(headers))
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

export function toStreamUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return rawUrl
    return `stream://${url.protocol.slice(0, -1)}.${encodeHost(url.host)}${url.pathname}${url.search}`
  } catch {
    return rawUrl
  }
}
