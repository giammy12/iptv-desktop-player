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

  it('preferisce gli header inputstream.adaptive e gestisce Host, EXTHTTP e UA tra virgolette', () => {
    const playlist = `#EXTM3U
#EXTINF:-1,Canale adaptive
#KODIPROP:InputStream.Adaptive.Stream_Headers=user-agent=AdaptiveAgent&Host=live.example.com&Referer=https://ref.example/
#EXTVLCOPT:http-user-agent="Mozilla/5.0 (Linux; Android 9; AFTKA Build/PS7702.4965N; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/136.0.7103.125 Mobile Safari/537.36"
#EXTHTTP:{"Cookie":"a=b; c=d","Origin":"https://example.com"}
https://example.com/live.m3u8
`
    const [channel] = parseM3u(playlist, 'adaptive')
    expect(channel.userAgent).toBe('AdaptiveAgent')
    expect(channel.referrer).toBe('https://ref.example/')
    expect(channel.headers).toMatchObject({
      'user-agent': 'AdaptiveAgent',
      Host: 'live.example.com',
      Referer: 'https://ref.example/',
      Cookie: 'a=b; c=d',
      Origin: 'https://example.com',
    })
  })

  it('rimuove le virgolette dallo user agent EXTVLCOPT', () => {
    const playlist = `#EXTM3U
#EXTINF:-1,Canale VLC
#EXTVLCOPT:http-user-agent="Mozilla/5.0 (Linux; Android 9; AFTKA Build/PS7702.4965N; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/136.0.7103.125 Mobile Safari/537.36"
#EXTVLCOPT:http-referrer="https://example.com/"
https://example.com/live.m3u8
`
    const [channel] = parseM3u(playlist, 'vlc')
    expect(channel.userAgent).toBe('Mozilla/5.0 (Linux; Android 9; AFTKA Build/PS7702.4965N; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/136.0.7103.125 Mobile Safari/537.36')
    expect(channel.referrer).toBe('https://example.com/')
    expect(channel.headers).toMatchObject({ 'User-Agent': channel.userAgent, Referer: 'https://example.com/' })
  })

  it('accetta una playlist che inizia con EXTINF senza intestazione EXTM3U', () => {
    const playlist = `#EXTINF:-1,Canale senza intestazione
#EXTVLCOPT:http-user-agent=Agent
https://example.com/live.m3u8
`
    const [channel] = parseM3u(playlist, 'no-header')
    expect(channel.name).toBe('Canale senza intestazione')
    expect(channel.userAgent).toBe('Agent')
  })

  it('gestisce EXTM3U anche se arriva dopo EXTINF', () => {
    const playlist = `#EXTINF:-1,Canale
#EXTM3U
#KODIPROP:inputstream.adaptive.license_type=clearkey
#KODIPROP:inputstream.adaptive.license_key=11111111111111111111111111111111:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
https://example.com/live.mpd
`
    const [channel] = parseM3u(playlist, 'header-late')
    expect(channel.clearKey).toEqual({
      keyId: '11111111111111111111111111111111',
      key: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    })
  })

  it('applica le opzioni scritte prima di EXTINF al canale successivo', () => {
    const playlist = `#EXTM3U
#KODIPROP:inputstream.adaptive.license_type=clearkey
#KODIPROP:inputstream.adaptive.license_key=00f9f3c0783536b8ce4a30a01a52e082:e926f7d45af4f7d154c990eae6a2d937
#EXTINF:-1 tvg-id="Canale.5.it" group-title="TIVUSAT",Canale 5
https://live03p-col.msf.cdn.mediaset.net/live/ch-c5/c5-dash-widevine.isml/manifest.mpd
`
    const [channel] = parseM3u(playlist, 'leading-options')
    expect(channel.name).toBe('Canale 5')
    expect(channel.clearKey).toEqual({
      keyId: '00f9f3c0783536b8ce4a30a01a52e082',
      key: 'e926f7d45af4f7d154c990eae6a2d937',
    })
    expect(channel.clearKeys).toEqual({
      '00f9f3c0783536b8ce4a30a01a52e082': 'e926f7d45af4f7d154c990eae6a2d937',
    })
  })

  it('legge più chiavi ClearKey da un oggetto JSON', () => {
    const playlist = `#EXTM3U
#EXTINF:-1,Canale ClearKey JSON
#KODIPROP:inputstream.adaptive.license_type=clearkey
#KODIPROP:inputstream.adaptive.license_key={"01018590ee8718d526c3da96f22216fc":"b0cddac881058d9cc5e057dbac7ed826","0102259b1109135dc496194857380cf8":"0eec99deb59dc6991c6c7cea4c41a64a","0105514f047e00d36707f85733467540":"0bce29919b693f9499d4ac95819d41df","01000c556114ed472c4affc91caf1bac":"76b1c243b54f48913970a922b17c2c7e"}
https://example.com/clear.mpd
`
    const [channel] = parseM3u(playlist, 'clearkey-json')
    expect(channel.clearKeys).toEqual({
      '01018590ee8718d526c3da96f22216fc': 'b0cddac881058d9cc5e057dbac7ed826',
      '0102259b1109135dc496194857380cf8': '0eec99deb59dc6991c6c7cea4c41a64a',
      '0105514f047e00d36707f85733467540': '0bce29919b693f9499d4ac95819d41df',
      '01000c556114ed472c4affc91caf1bac': '76b1c243b54f48913970a922b17c2c7e',
    })
    expect(channel.clearKey).toEqual({
      keyId: '01018590ee8718d526c3da96f22216fc',
      key: 'b0cddac881058d9cc5e057dbac7ed826',
    })
  })

  it('legge le chiavi ClearKey url-encoded e gli header dopo il pipe', () => {
    const playlist = `#EXTM3U
#EXTINF:-1,Canale ClearKey headers
#KODIPROP:inputstream.adaptive.license_type=clearkey
#KODIPROP:inputstream.adaptive.license_key=11111111111111111111111111111111:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa%7CUser-Agent=LicenseAgent&Referer=https://license.example/
https://example.com/clear.mpd
`
    const [channel] = parseM3u(playlist, 'clearkey-headers')
    expect(channel.clearKeys).toEqual({ '11111111111111111111111111111111': 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' })
    expect(channel.userAgent).toBe('LicenseAgent')
    expect(channel.referrer).toBe('https://license.example/')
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
