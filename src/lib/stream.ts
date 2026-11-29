import type { StreamFormat } from '../types'

export function forcedUserAgent(rawUrl: string): string | undefined {
  try {
    return new URL(rawUrl).searchParams.get('forceUserAgent')?.trim() || undefined
  } catch {
    return undefined
  }
}

export function detectStreamFormat(rawUrl: string): StreamFormat | 'unsupported' {
  try {
    const url = new URL(rawUrl)
    const pathname = url.pathname.toLowerCase()
    if (pathname.endsWith('.mpd')) return 'dash'
    if (pathname.endsWith('.m3u8')) return 'hls'
    if (/\.(mp4|webm|ogg|ogv)$/.test(pathname)) return 'native'
    if (/\.(html?|jsp|aspx?)$/.test(pathname)) return 'html'
    if (/\.(ts|mpegts|m2ts)$/.test(pathname)) return 'mpegts'
    return 'unknown'
  } catch {
    return 'unsupported'
  }
}
