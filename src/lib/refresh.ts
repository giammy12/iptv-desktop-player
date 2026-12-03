import type { Playlist } from '../types'

export const DAILY_REFRESH_MS = 24 * 60 * 60 * 1000
export const FAILED_REFRESH_RETRY_MS = 60 * 60 * 1000

export function isPlaylistRefreshDue(playlist: Playlist, now = Date.now()): boolean {
  if (playlist.type !== 'url' || !playlist.url) return false
  const lastSuccess = playlist.lastUpdated ? Date.parse(playlist.lastUpdated) : Number.NaN
  if (Number.isFinite(lastSuccess) && now - lastSuccess < DAILY_REFRESH_MS) return false
  const lastAttempt = playlist.lastRefreshAttempt ? Date.parse(playlist.lastRefreshAttempt) : Number.NaN
  if (Number.isFinite(lastAttempt) && now - lastAttempt < FAILED_REFRESH_RETRY_MS) return false
  return true
}
