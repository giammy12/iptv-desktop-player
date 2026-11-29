import { useEffect, useMemo, useState } from 'react'
import { Play, Star } from 'lucide-react'
import type { Channel, Programme } from '../types'
import { currentProgramme, epgKey } from '../lib/epg'
import { formatTime } from '../lib/format'
import { ChannelLogo } from './ChannelLogo'

interface ChannelListProps {
  channels: Channel[]
  selectedId?: string
  favorites: Set<string>
  programmesByChannel: Map<string, Programme[]>
  now: number
  onSelect: (channel: Channel) => void
  onToggleFavorite: (id: string) => void
}

export function ChannelList({
  channels,
  selectedId,
  favorites,
  programmesByChannel,
  now,
  onSelect,
  onToggleFavorite,
}: ChannelListProps) {
  const [visibleCount, setVisibleCount] = useState(150)
  useEffect(() => setVisibleCount(150), [channels])

  const groups = useMemo(() => {
    const result = new Map<string, Channel[]>()
    for (const channel of channels) {
      const list = result.get(channel.group)
      if (list) list.push(channel)
      else result.set(channel.group, [channel])
    }
    return [...result.entries()]
  }, [channels])

  const groupCounts = useMemo(() => new Map(groups.map(([group, items]) => [group, items.length])), [groups])

  const visibleGroups = useMemo(() => {
    let remaining = visibleCount
    const result: Array<[string, Channel[]]> = []
    for (const [group, items] of groups) {
      if (remaining <= 0) break
      const visible = items.slice(0, remaining)
      result.push([group, visible])
      remaining -= visible.length
    }
    return result
  }, [groups, visibleCount])

  if (channels.length === 0) {
    return (
      <div className="channel-list-empty">
        <span className="empty-icon"><Play size={24} /></span>
        <strong>Nessun canale trovato</strong>
        <p>Prova a modificare la ricerca o i filtri selezionati.</p>
      </div>
    )
  }

  return (
    <div className="channel-list-scroll">
      {visibleGroups.map(([group, items]) => (
        <section className="channel-group" key={group}>
          <div className="channel-group-title">
            <span>{group}</span>
            <span>{groupCounts.get(group)}</span>
          </div>
          {items.map((channel) => {
            const current = currentProgramme(programmesByChannel.get(epgKey(channel)), now)
            const isFavorite = favorites.has(channel.id)
            return (
              <div className={`channel-row ${selectedId === channel.id ? 'is-selected' : ''}`} key={channel.id}>
                <button className="channel-main" onClick={() => onSelect(channel)} title={`Riproduci ${channel.name}`}>
                  <span className="channel-number">{String(channel.position + 1).padStart(2, '0')}</span>
                  <ChannelLogo name={channel.name} src={channel.logo} size="small" />
                  <span className="channel-copy">
                    <strong>{channel.name}</strong>
                    <span className={current ? 'has-epg' : ''}>
                      {current ? (
                        <><span className="live-dot" />{current.title} · {formatTime(current.start)}</>
                      ) : channel.group}
                    </span>
                  </span>
                  <Play className="channel-play-icon" size={15} fill="currentColor" />
                </button>
                <button
                  className={`favorite-button ${isFavorite ? 'is-favorite' : ''}`}
                  onClick={() => onToggleFavorite(channel.id)}
                  aria-label={isFavorite ? `Rimuovi ${channel.name} dai preferiti` : `Aggiungi ${channel.name} ai preferiti`}
                  title={isFavorite ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti'}
                >
                  <Star size={16} fill={isFavorite ? 'currentColor' : 'none'} />
                </button>
              </div>
            )
          })}
        </section>
      ))}
      {visibleCount < channels.length && (
        <button className="load-more" onClick={() => setVisibleCount((count) => count + 150)}>
          Mostra altri canali <span>{channels.length - visibleCount} rimanenti</span>
        </button>
      )}
    </div>
  )
}
