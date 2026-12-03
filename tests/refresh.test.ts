import { describe, expect, it } from 'vitest'
import { isPlaylistRefreshDue } from '../src/lib/refresh'
import type { Playlist } from '../src/types'

const base: Playlist = {
  id: 'one',
  name: 'Lista',
  type: 'url',
  url: 'https://example.com/list.m3u',
  channelCount: 10,
}

describe('isPlaylistRefreshDue', () => {
  it('scarica una lista URL mai aggiornata', () => {
    expect(isPlaylistRefreshDue(base, Date.parse('2026-12-03T12:00:00Z'))).toBe(true)
  })

  it('non riscarica prima di 24 ore', () => {
    expect(isPlaylistRefreshDue({
      ...base,
      lastUpdated: '2026-12-03T00:00:00Z',
    }, Date.parse('2026-12-03T12:00:00Z'))).toBe(false)
  })

  it('riscarica dopo 24 ore', () => {
    expect(isPlaylistRefreshDue({
      ...base,
      lastUpdated: '2026-12-02T11:00:00Z',
    }, Date.parse('2026-12-03T12:00:00Z'))).toBe(true)
  })

  it('dopo un errore riprova non prima di un’ora', () => {
    expect(isPlaylistRefreshDue({
      ...base,
      lastUpdated: '2026-12-01T00:00:00Z',
      lastRefreshAttempt: '2026-12-03T11:30:00Z',
    }, Date.parse('2026-12-03T12:00:00Z'))).toBe(false)
    expect(isPlaylistRefreshDue({
      ...base,
      lastUpdated: '2026-12-01T00:00:00Z',
      lastRefreshAttempt: '2026-12-03T10:00:00Z',
    }, Date.parse('2026-12-03T12:00:00Z'))).toBe(true)
  })

  it('ignora le playlist da file', () => {
    expect(isPlaylistRefreshDue({ ...base, type: 'file', url: undefined }, Date.now())).toBe(false)
  })
})
