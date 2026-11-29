import { describe, expect, it } from 'vitest'
import { toStreamUrl } from '../src/lib/storage'

describe('toStreamUrl', () => {
  it('preserva protocollo, host, percorso e query', () => {
    const proxied = toStreamUrl('https://example.com:8443/live/show.m3u8?token=abc')
    expect(proxied).toMatch(/^stream:\/\/https\.[a-z2-7]+\/live\/show\.m3u8\?token=abc$/)
    expect(new URL('/segment.ts', proxied).pathname).toBe('/segment.ts')
  })

  it('lasccia invariati gli URL non HTTP', () => {
    expect(toStreamUrl('file:///C:/tv/live.m3u8')).toBe('file:///C:/tv/live.m3u8')
    expect(toStreamUrl('non-un-url')).toBe('non-un-url')
  })
})
