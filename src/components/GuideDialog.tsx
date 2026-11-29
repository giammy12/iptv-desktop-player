import { useMemo, useState } from 'react'
import { CalendarDays, Clock, Plus, Search, Tv } from 'lucide-react'
import type { Channel, Programme } from '../types'
import { currentProgramme, epgKey } from '../lib/epg'
import { formatDay, formatTime } from '../lib/format'
import { Modal } from './Modal'

interface GuideDialogProps {
  channels: Channel[]
  programmesByChannel: Map<string, Programme[]>
  now: number
  onClose: () => void
  onAddEpg: () => void
  onSelectChannel: (channel: Channel) => void
}

export function GuideDialog({ channels, programmesByChannel, now, onClose, onAddEpg, onSelectChannel }: GuideDialogProps) {
  const [query, setQuery] = useState('')
  const entries = useMemo(() => {
    const horizon = now + 12 * 60 * 60_000
    const result = channels.flatMap((channel) =>
      (programmesByChannel.get(epgKey(channel)) || [])
        .filter((programme) => Date.parse(programme.stop) > now && Date.parse(programme.start) < horizon)
        .slice(0, 12)
        .map((programme) => ({ channel, programme })),
    )
    const normalized = query.trim().toLowerCase()
    return result
      .filter(({ channel, programme }) => !normalized || `${channel.name} ${programme.title}`.toLowerCase().includes(normalized))
      .sort((a, b) => a.programme.start.localeCompare(b.programme.start))
      .slice(0, 300)
  }, [channels, programmesByChannel, now, query])

  const days = useMemo(() => {
    const grouped = new Map<string, typeof entries>()
    for (const entry of entries) {
      const day = formatDay(entry.programme.start)
      const list = grouped.get(day)
      if (list) list.push(entry)
      else grouped.set(day, [entry])
    }
    return [...grouped.entries()]
  }, [entries])

  return (
    <Modal title="Guida TV" description="Programmi in onda e prossimi appuntamenti, fino a 12 ore." onClose={onClose} wide>
      <div className="guide-toolbar">
        <div className="input-with-icon"><Search size={17} /><input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Cerca un programma o un canale…" /></div>
        <span>{entries.length} programmi</span>
      </div>
      <div className="guide-content">
        {entries.length === 0 ? (
          <div className="guide-empty">
            <span className="empty-icon"><CalendarDays size={26} /></span>
            <strong>{programmesByChannel.size === 0 ? 'Nessuna guida EPG attiva' : 'Nessun programma trovato'}</strong>
            <p>{programmesByChannel.size === 0 ? 'Aggiungi una guida XMLTV. I canali vengono associati tramite tvg-id.' : 'Prova con un’altra ricerca oppure aggiorna la guida EPG.'}</p>
            {programmesByChannel.size === 0 && <button className="button button--primary" onClick={onAddEpg}><Plus size={16} />Aggiungi guida EPG</button>}
          </div>
        ) : days.map(([day, items]) => (
          <section className="guide-day" key={day}>
            <h3>{day}</h3>
            <div className="guide-timeline">
              {items.map(({ channel, programme }) => {
                const live = currentProgramme([programme], now) !== undefined
                return (
                  <button className={`guide-event ${live ? 'is-live' : ''}`} key={`${channel.id}-${programme.channel}-${programme.start}`} onClick={() => { onSelectChannel(channel); onClose() }}>
                    <span className="guide-time">{formatTime(programme.start)}<small>{formatTime(programme.stop)}</small></span>
                    <span className="guide-event-card">
                      <span className="guide-event-top"><strong>{programme.title}</strong>{live && <span className="live-badge"><span />IN ONDA</span>}</span>
                      <span className="guide-event-channel"><Tv size={13} />{channel.name}</span>
                      {programme.description && <span className="guide-description">{programme.description}</span>}
                    </span>
                    <Clock size={15} className="guide-duration" />
                  </button>
                )
              })}
            </div>
          </section>
        ))}
      </div>
    </Modal>
  )
}
