import { describe, expect, it } from 'vitest'
import { parseM3u } from '../src/lib/m3u'

describe('parseM3u', () => {
  it('legge attributi, gruppi con virgole e header VLC', () => {
    const playlist = `#EXTM3U
#EXTINF:-1 tvg-id="rai1.it" tvg-name="Rai 1" tvg-logo="https://example.com/logo.png" group-title="Generali, Italia",Rai 1 HD
#EXTVLCOPT:http-user-agent=MyPlayer/1.0
#EXTVLCOPT:http-referrer=https://example.com/
https://stream.example.com/rai1/index.m3u8
`
    const channels = parseM3u(playlist, 'list-1')
    expect(channels).toHaveLength(1)
    expect(channels[0]).toMatchObject({
      name: 'Rai 1 HD',
      tvgId: 'rai1.it',
      group: 'Generali, Italia',
      userAgent: 'MyPlayer/1.0',
      referrer: 'https://example.com/',
      url: 'https://stream.example.com/rai1/index.m3u8',
    })
  })

  it('risolve URL relativi e header separati da pipe', () => {
    const playlist = `#EXTM3U
#EXTINF:-1 group-title="Sport",Sport TV
live/sport.m3u8|User-Agent=Desktop|Referer=https://provider.example/
`
    const [channel] = parseM3u(playlist, 'list-2', 'https://provider.example/tv/list.m3u')
    expect(channel.url).toBe('https://provider.example/tv/live/sport.m3u8')
    expect(channel.userAgent).toBe('Desktop')
    expect(channel.referrer).toBe('https://provider.example/')
  })

  it('legge header KODIPROP, EXTHTTP e chiavi ClearKey', () => {
    const playlist = `#EXTM3U
#EXTINF:-1 group-title="DAZN",DAZN 1
#KODIPROP:inputstream.adaptive.stream_headers=user-agent=OTT Navigator&Referer=https://www.dazn.com/
#KODIPROP:inputstream.adaptive.license_type=clearkey
#KODIPROP:inputstream.adaptive.license_key=a974502d020258969d4ef9a5c8f05f25:82ddcb9e157f50bb151144413d62101c
https://example.com/live/manifest.mpd
#EXTINF:-1,Canale con EXTHTTP
#EXTHTTP:{"User-Agent":"Custom Agent","Origin":"https://example.com"}
https://example.com/other.m3u8
`
    const channels = parseM3u(playlist, 'headers')
    expect(channels[0].headers).toMatchObject({ 'user-agent': 'OTT Navigator', Referer: 'https://www.dazn.com/' })
    expect(channels[0].userAgent).toBe('OTT Navigator')
    expect(channels[0].referrer).toBe('https://www.dazn.com/')
    expect(channels[0].clearKey).toEqual({
      keyId: 'a974502d020258969d4ef9a5c8f05f25',
      key: '82ddcb9e157f50bb151144413d62101c',
    })
    expect(channels[1].headers).toMatchObject({ 'User-Agent': 'Custom Agent', Origin: 'https://example.com' })
  })

  it('estrae più coppie ClearKey dalla stessa stringa', () => {
    const playlist = `#EXTM3U
#EXTINF:-1,Multi key
#KODIPROP:inputstream.adaptive.license_type=clearkey
#KODIPROP:inputstream.adaptive.license_key=11111111111111111111111111111111:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa,22222222222222222222222222222222:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb|User-Agent=Test
https://example.com/multi.mpd
`
    const [channel] = parseM3u(playlist, 'multi')
    expect(channel.clearKeys).toEqual({
      '11111111111111111111111111111111': 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      '22222222222222222222222222222222': 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    })
    expect(channel.clearKey?.keyId).toBe('11111111111111111111111111111111')
  })

  it('usa il tipo manifest dichiarato nella lista', () => {
    const playlist = `#EXTM3U
#EXTINF:-1,Canale DASH
#KODIPROP:inputstream.adaptive.manifest_type=mpd
#KODIPROP:inputstream.adaptive.file_type=mpd
https://example.com/without-extension
#EXTINF:-1,Canale HLS
#KODIPROP:inputstream.adaptive.manifest_type=hls
https://example.com/another-stream
`
    const channels = parseM3u(playlist, 'types')
    expect(channels[0].manifestType).toBe('dash')
    expect(channels[1].manifestType).toBe('hls')
  })

  it('supporta EXTGRP e genera ID stabili', () => {
    const content = '#EXTM3U\n#EXTINF:-1,Canale\n#EXTGRP:Documentari\nhttps://example.com/live.m3u8\n'
    const first = parseM3u(content, 'stable')
    const second = parseM3u(content, 'stable')
    expect(first[0].group).toBe('Documentari')
    expect(first[0].id).toBe(second[0].id)
  })

  it('rifiuta file vuoti o non M3U', () => {
    expect(() => parseM3u('{}', 'empty')).toThrow('M3U')
    expect(() => parseM3u('#EXTM3U\n#EXTINF:-1,Canale\n', 'empty')).toThrow('Nessun canale')
  })
})
