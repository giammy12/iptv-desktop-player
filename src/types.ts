export type SourceType = 'url' | 'file'

export interface Playlist {
  id: string
  name: string
  type: SourceType
  url?: string
  fileName?: string
  channelCount: number
  lastUpdated?: string
  lastRefreshAttempt?: string
}

export interface Channel {
  id: string
  playlistId: string
  name: string
  url: string
  logo?: string
  group: string
  tvgId?: string
  tvgName?: string
  userAgent?: string
  referrer?: string
  headers?: Record<string, string>
  manifestType?: 'dash' | 'hls' | 'mpegts' | 'native'
  clearKey?: { keyId: string; key: string }
  clearKeys?: Record<string, string>
  position: number
}

export interface Programme {
  channel: string
  start: string
  stop: string
  title: string
  description?: string
}

export interface EpgSource {
  id: string
  name: string
  type: SourceType
  url?: string
  fileName?: string
  programmes: Programme[]
  lastUpdated?: string
}

export interface AppData {
  version: 1
  playlists: Playlist[]
  channels: Channel[]
  favorites: string[]
  epgSources: EpgSource[]
  activeEpgId: string | null
}

export interface NewPlaylistInput {
  type: SourceType
  name?: string
  url?: string
  fileName?: string
  content?: string
}

export interface NewEpgInput {
  type: SourceType
  name?: string
  url?: string
  fileName?: string
  content?: string
}

export type FetchTextResult =
  | { ok: true; content: string }
  | { ok: false; error: string }

export type StreamFormat = 'hls' | 'dash' | 'mpegts' | 'native' | 'html' | 'unknown' | 'unsupported'

export interface StreamProbeResult {
  format: StreamFormat
  finalUrl?: string
  contentType?: string
  referrer?: string
  error?: string
}

export interface DesktopApi {
  loadData: () => Promise<AppData | null>
  saveData: (data: AppData) => Promise<void>
  fetchText: (url: string) => Promise<FetchTextResult>
  probeStream: (url: string, options?: { userAgent?: string; referrer?: string; headers?: Record<string, string> }) => Promise<StreamProbeResult>
  setStreamHeaders: (url: string, headers: Record<string, string>) => Promise<void>
  pickM3u: () => Promise<{ name: string; content: string } | null>
  pickEpg: () => Promise<{ name: string; content: string } | null>
}
