import { useCallback, useEffect, useRef, useState } from 'react'
import {
  CircleAlert,
  Globe2,
  LoaderCircle,
  Maximize,
  Pause,
  Play,
  Radio,
  RotateCcw,
  SkipBack,
  SkipForward,
  Star,
  Volume2,
  VolumeX,
} from 'lucide-react'
import type { Channel, Programme } from '../types'
import { currentProgramme, nextProgramme } from '../lib/epg'
import { formatTime } from '../lib/format'

import { detectStreamFormat, forcedUserAgent } from '../lib/stream'
import { ChannelLogo } from './ChannelLogo'

interface PlayerProps {
  channel?: Channel
  favorite: boolean
  programmes?: Programme[]
  now: number
  onToggleFavorite: (id: string) => void
  onPrevious: () => void
  onNext: () => void
}

interface ShakaErrorDetail {
  code?: number
  category?: number
  severity?: number
  data?: unknown[]
  message?: string
}

interface ShakaPlayer {
  attach: (element: HTMLMediaElement) => Promise<void>
  configure: (config: Record<string, unknown>) => void
  load: (url: string) => Promise<unknown>
  destroy: () => Promise<void>
  addEventListener: (type: string, listener: (event: { detail?: ShakaErrorDetail }) => void) => void
}

interface ShakaNamespace {
  Player: new () => ShakaPlayer
  polyfill?: { installAll?: () => void }
}

const SHAKA_CATEGORIES: Record<number, string> = {
  1: 'rete',
  3: 'media',
  4: 'manifest',
  5: 'streaming',
  6: 'DRM',
  7: 'player',
  9: 'storage',
}

function shakaErrorMessage(error: unknown): string {
  const detail = error && typeof error === 'object' ? error as ShakaErrorDetail : {}
  const code = Number(detail.code) || 0
  const category = Number(detail.category) || 0
  const data = Array.isArray(detail.data) ? detail.data : []
  let explanation = ''

  if (code === 1001) {
    explanation = `Il server ha risposto HTTP ${String(data[1] ?? 'sconosciuto')}.`
  } else if (code === 1010) {
    explanation = 'Tentativi di download esauriti.'
  } else if (code === 1011) {
    explanation = 'Un segmento video richiesto non esiste.'
  } else if ([1002, 1003, 1005, 1006, 1007].includes(code)) {
    explanation = 'Errore di rete durante il download.'
  } else if ([6000, 6001, 6010, 6012, 6020].includes(code)) {
    explanation = 'Il canale è cifrato e non espone un sistema DRM/ClearKey utilizzabile.'
  } else if ([6002, 6003, 6004, 6005, 6006, 6007, 6008].includes(code)) {
    explanation = 'Inizializzazione DRM o richiesta di licenza non riuscita.'
  } else if ([4000, 4001, 4002, 4008, 4015, 4016, 4017, 4032, 4036].includes(code)) {
    explanation = 'Manifest non valido, non riconosciuto o non supportato.'
  } else if ([4025, 4026, 4040].includes(code)) {
    explanation = 'Codec o formato HLS non supportato.'
  } else if (code === 3016) {
    explanation = 'Il decoder video ha rifiutato il flusso.'
  } else if (code === 3024) {
    explanation = 'Riproduzione bloccata dalle restrizioni del browser.'
  }

  const details = [
    explanation || detail.message || 'Errore di riproduzione.',
    code ? `codice ${code}` : '',
    category ? `categoria ${SHAKA_CATEGORIES[category] || category}` : '',
  ].filter(Boolean)
  return `Shaka: ${details.join(' · ')}`
}

const probeCache = new Map<string, ReturnType<typeof window.iptv.probeStream>>()

function cachedProbe(url: string, options: Parameters<typeof window.iptv.probeStream>[1]) {
  const key = `${url}\n${JSON.stringify(options || {})}`
  const cached = probeCache.get(key)
  if (cached) return cached
  const request = window.iptv.probeStream(url, options)
  probeCache.set(key, request)
  return request
}

export function Player({ channel, favorite, programmes, now, onToggleFavorite, onPrevious, onNext }: PlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const playerRef = useRef<HTMLDivElement>(null)
  const webviewHostRef = useRef<HTMLDivElement>(null)
  const shakaRef = useRef<ShakaPlayer | null>(null)
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(false)
  const [muted, setMuted] = useState(false)
  const [volume, setVolume] = useState(0.85)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [webFallbackUrl, setWebFallbackUrl] = useState<string | null>(null)

  const togglePlayback = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    if (video.paused) void video.play().catch(() => setError('Impossibile avviare la riproduzione. Premi play per riprovare.'))
    else video.pause()
  }, [])

  useEffect(() => {
    const handler = () => togglePlayback()
    window.addEventListener('iptv:toggle-play', handler)
    return () => window.removeEventListener('iptv:toggle-play', handler)
  }, [togglePlayback])

  useEffect(() => {
    const video = videoRef.current
    if (!video || !channel) return
    let disposed = false
    let shakaPlayer: ShakaPlayer | null = null

    setPlaying(false)
    setLoading(true)
    setError('')
    setWebFallbackUrl(null)
    const streamUserAgent = channel.userAgent || forcedUserAgent(channel.url)
    let streamReferrer = channel.referrer
    const streamHeaders: Record<string, string> = { ...channel.headers }
    if (streamUserAgent) streamHeaders['User-Agent'] = streamUserAgent
    if (streamReferrer) streamHeaders.Referer = streamReferrer

    const fail = (message: string) => {
      if (disposed) return
      setLoading(false)
      setError(message)
    }

    const startShaka = async (url: string, clearKeys: Record<string, string>) => {
      try {
        const imported = await import('shaka-player')
        if (disposed) return
        const shaka = ((imported as unknown as { default?: ShakaNamespace }).default || imported) as unknown as ShakaNamespace
        shaka.polyfill?.installAll?.()
        const player = new shaka.Player()
        shakaPlayer = player
        shakaRef.current = player
        await player.attach(video)
        if (disposed) return
        if (Object.keys(clearKeys).length > 0) {
          player.configure({ drm: { clearKeys } })
        }
        player.addEventListener('error', (event) => {
          console.error('Shaka playback error', event.detail)
          fail(shakaErrorMessage(event.detail))
        })
        await player.load(url)
        if (disposed) return
        setLoading(false)
        void video.play().catch(() => setPlaying(false))
      } catch (reason) {
        console.error('Shaka load error', reason)
        fail(shakaErrorMessage(reason))
      }
    }

    const startNative = (url: string) => {
      video.src = url
      void video.play().catch(() => setPlaying(false))
      setLoading(false)
    }

    const start = async () => {
      let format = channel.manifestType || detectStreamFormat(channel.url)
      let playbackUrl = channel.url
      if (format === 'unknown' || format === 'html') {
        const probe = await cachedProbe(channel.url, { userAgent: streamUserAgent, referrer: streamReferrer, headers: streamHeaders })
        if (disposed) return
        format = probe.format
        if (probe.finalUrl) playbackUrl = probe.finalUrl
        if (probe.referrer) streamReferrer = probe.referrer
        if (format === 'html') {
          setLoading(false)
          setWebFallbackUrl(playbackUrl)
          return
        }
        if (format === 'unknown' || format === 'unsupported') {
          fail(probe.error || 'Il formato di questo flusso non è riconosciuto.')
          return
        }
      }

      await window.iptv.setStreamHeaders(playbackUrl, streamHeaders)

      const clearKeys: Record<string, string> = { ...(channel.clearKeys || {}) }
      if (channel.clearKey) clearKeys[channel.clearKey.keyId] = channel.clearKey.key

      if (format === 'dash' || format === 'hls') {
        await startShaka(playbackUrl, clearKeys)
      } else if (format === 'native') {
        startNative(playbackUrl)
      } else if (format === 'mpegts') {
        fail('Shaka Player non supporta i flussi MPEG-TS diretti senza playlist HLS o DASH.')
      } else {
        fail('Questo formato video non è supportato dal player.')
      }
    }

    void start()

    return () => {
      disposed = true
      if (shakaPlayer) void shakaPlayer.destroy()
      shakaRef.current = null
      video.pause()
      video.removeAttribute('src')
      video.load()
    }
  }, [channel, attempt])

  useEffect(() => {
    if (!videoRef.current) return
    videoRef.current.volume = volume
    videoRef.current.muted = muted
  }, [muted, volume])

  useEffect(() => {
    const host = webviewHostRef.current
    if (!webFallbackUrl || !host) return
    const webview = document.createElement('webview')
    webview.setAttribute('src', webFallbackUrl)
    webview.setAttribute('webpreferences', 'contextIsolation=yes,nodeIntegration=no,sandbox=yes')
    webview.setAttribute('allowpopups', 'false')
    webview.className = 'web-fallback-view'
    host.replaceChildren(webview)
    return () => webview.remove()
  }, [webFallbackUrl])

  const fullscreen = () => {
    if (playerRef.current?.requestFullscreen) void playerRef.current.requestFullscreen()
  }

  const current = currentProgramme(programmes, now)
  const next = nextProgramme(programmes, now)

  if (!channel) {
    return (
      <section className="player-card player-card--empty">
        <div className="player-welcome">
          <span className="welcome-visual"><span className="welcome-orbit" /><Radio size={42} /></span>
          <span className="eyebrow">IL TUO PLAYER IPTV</span>
          <h1>La televisione, come vuoi tu.</h1>
          <p>Aggiungi una playlist M3U, scegli un canale e premi play.<br />Ricerca, preferiti e guida TV sono già pronti.</p>
          <div className="welcome-features"><span>SHAKA</span><span>HLS</span><span>DASH</span><span>EPG XMLTV</span></div>
        </div>
      </section>
    )
  }

  return (
    <section className="player-column">
      <div className="player-card" ref={playerRef}>
        <div className="player-heading">
          <div className="player-channel">
            <ChannelLogo name={channel.name} src={channel.logo} />
            <div><h1>{channel.name}</h1><p>{channel.group}</p></div>
          </div>
          <div className="player-heading-actions">
            <span className="live-badge"><span />{loading ? 'CONNESSIONE' : 'DIRETTA'}</span>
            <button className={`icon-button ${favorite ? 'is-favorite' : ''}`} onClick={() => onToggleFavorite(channel.id)} aria-label={favorite ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti'} title={favorite ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti'}><Star size={18} fill={favorite ? 'currentColor' : 'none'} /></button>
          </div>
        </div>

        <div className="video-stage" onDoubleClick={fullscreen}>
          <video
            ref={videoRef}
            playsInline
            autoPlay
            onClick={togglePlayback}
            onPlay={() => { setPlaying(true); setLoading(false) }}
            onPause={() => setPlaying(false)}
            onWaiting={() => setLoading(true)}
            onPlaying={() => { setPlaying(true); setLoading(false); setError('') }}
          />
          {webFallbackUrl && <div className="web-fallback" ref={webviewHostRef} />}
          {loading && !error && !webFallbackUrl && <div className="video-overlay"><LoaderCircle className="spin" size={36} /><span>Connessione al canale…</span></div>}
          {!playing && !loading && !error && !webFallbackUrl && <button className="center-play" onClick={togglePlayback} aria-label="Riproduci"><Play size={34} fill="currentColor" /></button>}
          {error && (
            <div className="video-overlay video-error">
              <CircleAlert size={38} />
              <strong>Riproduzione non disponibile</strong>
              <p>{error}</p>
              <button className="button button--primary" onClick={() => setAttempt((value) => value + 1)}><RotateCcw size={16} />Riprova</button>
            </div>
          )}
          {webFallbackUrl && (
            <div className="web-fallback-bar">
              <span><Globe2 size={14} />Contenuto web</span>
              <button onClick={fullscreen} aria-label="Schermo intero"><Maximize size={17} /></button>
            </div>
          )}
          {!webFallbackUrl && <div className="video-controls">
            <button onClick={togglePlayback} aria-label={playing ? 'Pausa' : 'Play'}>{playing ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}</button>
            <div className="transport-buttons"><button onClick={onPrevious} aria-label="Canale precedente"><SkipBack size={18} /></button><button onClick={onNext} aria-label="Canale successivo"><SkipForward size={18} /></button></div>
            <div className="volume-control">
              <button onClick={() => setMuted((value) => !value)} aria-label={muted ? 'Riattiva audio' : 'Disattiva audio'}>{muted || volume === 0 ? <VolumeX size={19} /> : <Volume2 size={19} />}</button>
              <input aria-label="Volume" type="range" min="0" max="1" step="0.05" value={muted ? 0 : volume} onChange={(event) => { setVolume(Number(event.target.value)); setMuted(false) }} />
            </div>
            <span className="player-live-label"><span />LIVE</span>
            <button onClick={fullscreen} aria-label="Schermo intero"><Maximize size={19} /></button>
          </div>}
        </div>
      </div>

      {(current || next) && (
        <div className="now-next">
          {current && <div className="programme-current"><span className="programme-time">{formatTime(current.start)}</span><div><small>IN ONDA ORA</small><strong>{current.title}</strong>{current.description && <p>{current.description}</p>}</div></div>}
          {next && <div className="programme-next"><span className="programme-time">{formatTime(next.start)}</span><div><small>A SEGUIRE</small><strong>{next.title}</strong></div></div>}
        </div>
      )}
    </section>
  )
}
