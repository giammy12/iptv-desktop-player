import { useCallback, useEffect, useRef, useState } from 'react'
import type { MediaPlayerClass } from 'dashjs'
import Hls, { type ErrorData } from 'hls.js'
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

interface QualityLevel {
  index: number
  height: number
  bitrate: number
}

interface MpegtsPlayer {
  attachMediaElement: (element: HTMLMediaElement) => void
  load: () => void
  play: () => Promise<void> | void
  pause: () => void
  unload: () => void
  detachMediaElement: () => void
  destroy: () => void
  on: (event: string, listener: (...args: unknown[]) => void) => void
}

interface MpegtsEngine {
  isSupported: () => boolean
  createPlayer: (source: Record<string, unknown>, config?: Record<string, unknown>) => MpegtsPlayer
  Events: { ERROR: string }
}

interface ShakaPlayer {
  attach: (element: HTMLMediaElement) => Promise<void>
  configure: (config: Record<string, unknown>) => void
  load: (url: string) => Promise<unknown>
  destroy: () => Promise<void>
  addEventListener: (type: string, listener: (event: { detail?: { message?: string; code?: number } }) => void) => void
}

interface ShakaNamespace {
  Player: new () => ShakaPlayer
  polyfill?: { installAll?: () => void }
}

function shakaErrorMessage(message: string): string {
  if (/manifest|network|http|403|404|401/i.test(message)) {
    return 'Shaka non ha potuto scaricare il manifest o la licenza ClearKey. Controlla token, rete e header.'
  }
  if (/key system|drm|clearkey|license|eme/i.test(message)) {
    return 'Il manifest o la licenza non espongono un key system ClearKey compatibile.'
  }
  return `Riproduzione ClearKey non riuscita${message ? `: ${message}` : ''}.`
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

function errorMessage(data: ErrorData): string {
  if (data.type === Hls.ErrorTypes.MEDIA_ERROR) return 'Errore di decodifica del flusso. Riprova.'
  if (data.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR) return 'Impossibile caricare la playlist HLS. Controlla URL, connessione ed eventuali restrizioni del server.'
  if (data.details === Hls.ErrorDetails.FRAG_LOAD_ERROR) return 'Impossibile scaricare un segmento video. Il server potrebbe aver rifiutato la richiesta.'
  if (data.details === Hls.ErrorDetails.MANIFEST_LOAD_TIMEOUT || data.details === Hls.ErrorDetails.FRAG_LOAD_TIMEOUT) return 'Il server non ha risposto entro il tempo massimo.'
  return 'Si è verificato un errore durante la riproduzione.'
}

function dashErrorMessage(message: string): string {
  if (/manifest|download|network|http|fetch|xhr|403|404/i.test(message)) {
    return 'Impossibile scaricare il manifest o i segmenti DASH. Il server potrebbe aver bloccato la richiesta.'
  }
  if (/codec|media_err_src_not_supported|not supported|unsupported/i.test(message)) {
    return 'Il codec di questo canale DASH non è supportato dal player.'
  }
  return 'Riproduzione DASH non riuscita. Il canale potrebbe essere offline, protetto o non compatibile.'
}

export function Player({ channel, favorite, programmes, now, onToggleFavorite, onPrevious, onNext }: PlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const playerRef = useRef<HTMLDivElement>(null)
  const webviewHostRef = useRef<HTMLDivElement>(null)
  const hlsRef = useRef<Hls | null>(null)
  const dashRef = useRef<MediaPlayerClass | null>(null)
  const shakaRef = useRef<ShakaPlayer | null>(null)
  const mpegtsRef = useRef<MpegtsPlayer | null>(null)
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(false)
  const [muted, setMuted] = useState(false)
  const [volume, setVolume] = useState(0.85)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [levels, setLevels] = useState<QualityLevel[]>([])
  const [currentLevel, setCurrentLevel] = useState(-1)
  const [audioTracks, setAudioTracks] = useState<Array<{ name?: string; lang?: string }>>([])
  const [audioTrack, setAudioTrack] = useState(0)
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
    let hls: Hls | null = null
    let dashPlayer: MediaPlayerClass | null = null
    let shakaPlayer: ShakaPlayer | null = null
    let mpegtsPlayer: MpegtsPlayer | null = null

    setPlaying(false)
    setLoading(true)
    setError('')
    setLevels([])
    setAudioTracks([])
    setCurrentLevel(-1)
    setAudioTrack(0)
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

    const startHls = (url: string) => {
      if (!Hls.isSupported()) {
        if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = url
          void video.play().catch(() => fail('Impossibile avviare la riproduzione HLS.'))
          setLoading(false)
        } else {
          fail('Questo ambiente non supporta la riproduzione HLS.')
        }
        return
      }
      hls = new Hls({
        enableWorker: true,
        backBufferLength: 90,
        manifestLoadingMaxRetry: 3,
        levelLoadingMaxRetry: 3,
        fragLoadingMaxRetry: 3,
      })
      hlsRef.current = hls
      hls.on(Hls.Events.MEDIA_ATTACHED, () => hls?.loadSource(url))
      hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
        if (disposed) return
        setLevels(data.levels.map((level, index) => ({ index, height: level.height, bitrate: level.bitrate })))
        setLoading(false)
        void video.play().catch(() => setPlaying(false))
      })
      hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
        if (!disposed) setCurrentLevel(hls && !hls.autoLevelEnabled ? data.level : -1)
      })
      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_event, data) => {
        if (!disposed) setAudioTracks(data.audioTracks)
      })
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal || disposed) return
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && hls) {
          hls.recoverMediaError()
          return
        }
        fail(errorMessage(data))
      })
      hls.attachMedia(video)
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
        player.configure({
          drm: { clearKeys },
        })
        player.addEventListener('error', (event) => {
          const message = event.detail?.message || ''
          console.error('Shaka playback error', event.detail)
          fail(shakaErrorMessage(message))
        })
        await player.load(url)
        if (disposed) return
        setLoading(false)
        void video.play().catch(() => setPlaying(false))
      } catch (reason) {
        fail(shakaErrorMessage(reason instanceof Error ? reason.message : 'errore sconosciuto'))
      }
    }

    const startDash = async (url: string) => {
      try {
        const { MediaPlayer } = await import('dashjs')
        if (disposed) return
        const player = MediaPlayer().create()
        dashPlayer = player
        dashRef.current = player
        if (channel.clearKey) {
          player.setProtectionData({
            'org.w3.clearkey': { clearkeys: { [channel.clearKey.keyId]: channel.clearKey.key } },
          })
        }
        const handleError = (event: { error?: { message?: string } }) => {
          fail(dashErrorMessage(event?.error?.message || ''))
        }
        player.on(MediaPlayer.events.STREAM_INITIALIZED, () => {
          if (disposed) return
          setLoading(false)
          void video.play().catch(() => setPlaying(false))
        })
        player.on(MediaPlayer.events.ERROR, handleError)
        player.on(MediaPlayer.events.PLAYBACK_ERROR, handleError)
        player.initialize(video, url, true)
      } catch (reason) {
        fail(`Impossibile inizializzare il player DASH: ${reason instanceof Error ? reason.message : 'errore sconosciuto'}`)
      }
    }

    const startNative = (url: string) => {
      video.src = url
      void video.play().catch(() => setPlaying(false))
      setLoading(false)
    }

    const startMpegts = async (url: string) => {
      try {
        const module = await import('mpegts.js')
        if (disposed) return
        const engine = ((module as unknown as { default?: MpegtsEngine }).default || module) as unknown as MpegtsEngine
        if (!engine.isSupported()) {
          fail('Questo ambiente non supporta la riproduzione MPEG-TS.')
          return
        }
        const player = engine.createPlayer({
          type: 'mpegts',
          isLive: true,
          cors: true,
          url,
        }, {
          enableWorker: true,
          lazyLoad: false,
          stashInitialSize: 128,
        })
        mpegtsPlayer = player
        mpegtsRef.current = player
        player.on(engine.Events.ERROR, (_type, detail, info) => {
          const errorInfo = info && typeof info === 'object' ? info as { code?: number; msg?: string } : null
          const detailText = [detail, errorInfo?.code, errorInfo?.msg].filter(Boolean).join(' · ')
          console.error('MPEG-TS playback error', detailText, info)
          fail(`Errore MPEG-TS${detailText ? `: ${detailText}` : ''}. Il canale potrebbe essere offline o non compatibile.`)
        })
        player.attachMediaElement(video)
        player.load()
        Promise.resolve(player.play()).catch(() => setPlaying(false))
      } catch (reason) {
        fail(`Impossibile avviare il player MPEG-TS: ${reason instanceof Error ? reason.message : 'errore sconosciuto'}`)
      }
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

      if (format === 'dash' && Object.keys(clearKeys).length > 0) {
        await startShaka(playbackUrl, clearKeys)
      } else if (format === 'dash') {
        await startDash(playbackUrl)
      } else if (format === 'hls') {
        startHls(playbackUrl)
      } else if (format === 'mpegts') {
        await startMpegts(playbackUrl)
      } else if (format === 'native') {
        startNative(playbackUrl)
      } else {
        fail('Questo formato video non è supportato dal player.')
      }
    }

    void start()

    return () => {
      disposed = true
      hls?.destroy()
      hlsRef.current = null
      if (dashPlayer) dashPlayer.destroy()
      dashRef.current = null
      if (shakaPlayer) void shakaPlayer.destroy()
      shakaRef.current = null
      if (mpegtsPlayer) {
        mpegtsPlayer.pause()
        mpegtsPlayer.unload()
        mpegtsPlayer.detachMediaElement()
        mpegtsPlayer.destroy()
      }
      mpegtsRef.current = null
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

  const changeQuality = (value: number) => {
    setCurrentLevel(value)
    if (hlsRef.current) hlsRef.current.currentLevel = value
  }

  const changeAudio = (value: number) => {
    setAudioTrack(value)
    if (hlsRef.current) hlsRef.current.audioTrack = value
  }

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
          <div className="welcome-features"><span>HLS</span><span>DASH</span><span>MPEG-TS</span><span>EPG XMLTV</span></div>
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
            <div className="player-selectors">
              {levels.length > 1 && <select aria-label="Qualità video" value={currentLevel} onChange={(event) => changeQuality(Number(event.target.value))}><option value={-1}>Auto</option>{levels.map((level) => <option value={level.index} key={level.index}>{level.height ? `${level.height}p` : `${Math.round(level.bitrate / 1000)} kbps`}</option>)}</select>}
              {audioTracks.length > 1 && <select aria-label="Traccia audio" value={audioTrack} onChange={(event) => changeAudio(Number(event.target.value))}>{audioTracks.map((track, index) => <option value={index} key={index}>{track.name || track.lang || `Audio ${index + 1}`}</option>)}</select>}
            </div>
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
