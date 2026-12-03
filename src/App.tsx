import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CalendarDays,
  Check,
  ChevronDown,
  CircleAlert,
  LayoutList,
  LoaderCircle,
  Menu,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Star,
  X,
} from 'lucide-react'
import type { AppData, Channel, EpgSource, NewEpgInput, NewPlaylistInput, Playlist } from './types'
import { parseM3u } from './lib/m3u'
import { epgKey, groupProgrammes, parseXmltv } from './lib/epg'
import { createId, emptyData, normalizeData } from './lib/storage'
import { isPlaylistRefreshDue } from './lib/refresh'
import { Sidebar, type LibraryView } from './components/Sidebar'
import { Player } from './components/Player'
import { ChannelList } from './components/ChannelList'
import { SourceDialog } from './components/SourceDialog'
import { GuideDialog } from './components/GuideDialog'
import { SettingsDialog } from './components/SettingsDialog'

type ModalName = 'playlist' | 'epg' | 'settings' | null
type Toast = { type: 'success' | 'error' | 'info'; message: string }

function defaultName(input: NewPlaylistInput | NewEpgInput): string {
  if (input.fileName) return input.fileName.replace(/\.[^.]+$/, '')
  if (input.url) {
    try { return new URL(input.url).hostname.replace(/^www\./, '') } catch { return 'Nuova sorgente' }
  }
  return 'Nuova sorgente'
}

async function fetchRemoteText(url: string): Promise<string> {
  const response = await window.iptv.fetchText(url)
  if (!response.ok) throw new Error(response.error)
  return response.content
}

export default function App() {
  const [data, setData] = useState<AppData>({ ...emptyData })
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [view, setView] = useState<LibraryView>('all')
  const [activePlaylistId, setActivePlaylistId] = useState('all')
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [now, setNow] = useState(Date.now())
  const [modal, setModal] = useState<ModalName>(null)
  const [guideOpen, setGuideOpen] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [toast, setToast] = useState<Toast | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const dataRef = useRef(data)
  const refreshPlaylistRef = useRef<(playlist: Playlist, options?: { silent?: boolean }) => Promise<void>>(async () => {})
  const refreshingPlaylists = useRef(new Set<string>())

  const notify = useCallback((message: string, type: Toast['type'] = 'success') => {
    setToast({ message, type })
  }, [])

  useEffect(() => {
    let active = true
    window.iptv.loadData()
      .then((stored) => {
        if (!active) return
        const normalized = normalizeData(stored)
        setData(normalized)
        setSelectedChannelId(normalized.channels[0]?.id || null)
        setLoaded(true)
      })
      .catch((error) => {
        if (!active) return
        setLoadError(error instanceof Error ? error.message : 'Impossibile caricare i dati')
        setLoaded(true)
      })
    return () => { active = false }
  }, [])

  useEffect(() => {
    dataRef.current = data
  }, [data])

  useEffect(() => {
    if (!loaded) return
    const timer = window.setTimeout(() => {
      window.iptv.saveData(data).catch(() => notify('Impossibile salvare i dati sul dispositivo', 'error'))
    }, 500)
    return () => window.clearTimeout(timer)
  }, [data, loaded, notify])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 4200)
    return () => window.clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    setSelectedChannelId((current) => data.channels.some((channel) => channel.id === current) ? current : data.channels[0]?.id || null)
  }, [data.channels])

  const favorites = useMemo(() => new Set(data.favorites), [data.favorites])
  const filteredChannels = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase('it')
    return data.channels.filter((channel) => {
      if (activePlaylistId !== 'all' && channel.playlistId !== activePlaylistId) return false
      if (view === 'favorites' && !favorites.has(channel.id)) return false
      if (normalized && !`${channel.name} ${channel.group} ${channel.tvgId || ''}`.toLocaleLowerCase('it').includes(normalized)) return false
      return true
    })
  }, [activePlaylistId, data.channels, favorites, query, view])

  const selectedChannel = data.channels.find((channel) => channel.id === selectedChannelId)
  const activeEpg = data.epgSources.find((source) => source.id === data.activeEpgId)
  const programmesByChannel = useMemo(() => groupProgrammes(activeEpg?.programmes || []), [activeEpg])
  const selectedProgrammes = selectedChannel ? programmesByChannel.get(epgKey(selectedChannel)) : undefined
  const activePlaylist = data.playlists.find((playlist) => playlist.id === activePlaylistId)

  const toggleFavorite = useCallback((id: string) => {
    setData((current) => ({
      ...current,
      favorites: current.favorites.includes(id) ? current.favorites.filter((favorite) => favorite !== id) : [...current.favorites, id],
    }))
  }, [])

  const moveChannel = useCallback((direction: number) => {
    if (filteredChannels.length === 0) return
    const currentIndex = filteredChannels.findIndex((channel) => channel.id === selectedChannelId)
    const nextIndex = (currentIndex + direction + filteredChannels.length) % filteredChannels.length
    setSelectedChannelId(filteredChannels[nextIndex].id)
  }, [filteredChannels, selectedChannelId])

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const editing = target?.closest('input, textarea, select, [contenteditable="true"]')
      if (event.key === '/' && !editing && !modal && !guideOpen) {
        event.preventDefault()
        searchRef.current?.focus()
      }
      if (event.altKey && event.key === 'ArrowRight') {
        event.preventDefault()
        moveChannel(1)
      }
      if (event.altKey && event.key === 'ArrowLeft') {
        event.preventDefault()
        moveChannel(-1)
      }
      if (event.code === 'Space' && !editing && !target?.closest('button, a') && !modal && !guideOpen) {
        event.preventDefault()
        window.dispatchEvent(new Event('iptv:toggle-play'))
      }
      if (event.key === 'Escape') {
        setSidebarOpen(false)
        setGuideOpen(false)
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [guideOpen, modal, moveChannel])

  const getSourceText = async (input: NewPlaylistInput | NewEpgInput): Promise<string> => {
    if (input.type === 'url') return fetchRemoteText(input.url!)
    if (!input.content) throw new Error('Contenuto del file mancante')
    return input.content
  }

  const addPlaylist = async (input: NewPlaylistInput) => {
    const id = createId()
    const content = await getSourceText(input)
    const channels = parseM3u(content, id, input.url)
    const playlist: Playlist = {
      id,
      name: input.name || defaultName(input),
      type: input.type,
      url: input.url,
      fileName: input.fileName,
      channelCount: channels.length,
      lastUpdated: new Date().toISOString(),
    }
    setData((current) => ({ ...current, playlists: [...current.playlists, playlist], channels: [...current.channels, ...channels] }))
    setSelectedChannelId(channels[0].id)
    setActivePlaylistId(id)
    setView('all')
    setQuery('')
    notify(`${channels.length.toLocaleString('it-IT')} canali caricati correttamente`)
  }

  const refreshPlaylist = async (playlist: Playlist, options: { silent?: boolean } = {}) => {
    if (!playlist.url || refreshingPlaylists.current.has(playlist.id)) return
    refreshingPlaylists.current.add(playlist.id)
    if (!options.silent) setRefreshing(true)
    setData((current) => ({
      ...current,
      playlists: current.playlists.map((item) => item.id === playlist.id
        ? { ...item, lastRefreshAttempt: new Date().toISOString() }
        : item),
    }))
    try {
      const content = await fetchRemoteText(playlist.url)
      if (!dataRef.current.playlists.some((item) => item.id === playlist.id)) return
      const channels = parseM3u(content, playlist.id, playlist.url)
      const ids = new Set(channels.map((channel) => channel.id))
      setData((current) => ({
        ...current,
        playlists: current.playlists.map((item) => item.id === playlist.id
          ? { ...item, channelCount: channels.length, lastUpdated: new Date().toISOString() }
          : item),
        channels: [...current.channels.filter((channel) => channel.playlistId !== playlist.id), ...channels],
        favorites: current.favorites.filter((id) => !current.channels.some((channel) => channel.id === id && channel.playlistId === playlist.id) || ids.has(id)),
      }))
      notify(
        options.silent ? `Playlist aggiornata automaticamente: ${playlist.name}` : 'Playlist aggiornata',
        options.silent ? 'info' : 'success',
      )
    } catch (error) {
      if (options.silent) {
        console.error('Automatic playlist refresh failed:', playlist.name, error)
      } else {
        notify(error instanceof Error ? error.message : 'Aggiornamento non riuscito', 'error')
      }
    } finally {
      refreshingPlaylists.current.delete(playlist.id)
      if (!options.silent) setRefreshing(false)
    }
  }
  refreshPlaylistRef.current = refreshPlaylist

  useEffect(() => {
    if (!loaded) return
    let running = false
    const checkDuePlaylists = async () => {
      if (running) return
      running = true
      try {
        const due = dataRef.current.playlists.filter((playlist) => isPlaylistRefreshDue(playlist))
        for (const playlist of due) {
          await refreshPlaylistRef.current(playlist, { silent: true })
        }
      } finally {
        running = false
      }
    }
    const initialTimer = window.setTimeout(() => void checkDuePlaylists(), 5_000)
    const hourlyTimer = window.setInterval(() => void checkDuePlaylists(), 60 * 60 * 1000)
    const handleOnline = () => void checkDuePlaylists()
    const handleFocus = () => void checkDuePlaylists()
    window.addEventListener('online', handleOnline)
    window.addEventListener('focus', handleFocus)
    return () => {
      window.clearTimeout(initialTimer)
      window.clearInterval(hourlyTimer)
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('focus', handleFocus)
    }
  }, [loaded])

  const deletePlaylist = (playlist: Playlist) => {
    if (!window.confirm(`Eliminare “${playlist.name}” e i suoi canali dall’app?`)) return
    setData((current) => {
      const removed = new Set(current.channels.filter((channel) => channel.playlistId === playlist.id).map((channel) => channel.id))
      return {
        ...current,
        playlists: current.playlists.filter((item) => item.id !== playlist.id),
        channels: current.channels.filter((channel) => channel.playlistId !== playlist.id),
        favorites: current.favorites.filter((id) => !removed.has(id)),
      }
    })
    if (activePlaylistId === playlist.id) setActivePlaylistId('all')
    notify('Playlist eliminata', 'info')
  }

  const addEpg = async (input: NewEpgInput) => {
    const content = await getSourceText(input)
    const programmes = parseXmltv(content)
    const source: EpgSource = {
      id: createId(),
      name: input.name || defaultName(input),
      type: input.type,
      url: input.url,
      fileName: input.fileName,
      programmes,
      lastUpdated: new Date().toISOString(),
    }
    setData((current) => ({ ...current, epgSources: [...current.epgSources, source], activeEpgId: source.id }))
    notify(programmes.length > 0 ? `${programmes.length.toLocaleString('it-IT')} programmi caricati` : 'Guida caricata, ma non contiene programmi', programmes.length > 0 ? 'success' : 'info')
  }

  const refreshEpg = async () => {
    if (!activeEpg || activeEpg.type !== 'url' || refreshing) return
    setRefreshing(true)
    try {
      const content = await fetchRemoteText(activeEpg.url!)
      const programmes = parseXmltv(content)
      setData((current) => ({
        ...current,
        epgSources: current.epgSources.map((source) => source.id === activeEpg.id ? { ...source, programmes, lastUpdated: new Date().toISOString() } : source),
      }))
      notify('Guida EPG aggiornata')
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Aggiornamento EPG non riuscito', 'error')
    } finally {
      setRefreshing(false)
    }
  }

  const deleteEpg = (id: string) => {
    const source = data.epgSources.find((item) => item.id === id)
    if (!source || !window.confirm(`Eliminare la guida “${source.name}”?`)) return
    setData((current) => {
      const sources = current.epgSources.filter((item) => item.id !== id)
      return { ...current, epgSources: sources, activeEpgId: current.activeEpgId === id ? sources[0]?.id || null : current.activeEpgId }
    })
    notify('Guida EPG eliminata', 'info')
  }

  const resetData = () => {
    setData({ ...emptyData })
    setSelectedChannelId(null)
    setActivePlaylistId('all')
    setView('all')
    setQuery('')
    notify('Dati dell’app ripristinati', 'info')
  }

  if (!loaded) {
    return <div className="app-loading"><span className="brand-mark"><Radio size={24} /></span><LoaderCircle className="spin" size={22} /><p>Preparazione di IPTV Desktop…</p></div>
  }

  if (loadError) {
    return <div className="app-loading"><CircleAlert size={34} /><h1>Impossibile avviare l’app</h1><p>{loadError}</p><button className="button button--primary" onClick={() => window.location.reload()}>Riprova</button></div>
  }

  const title = view === 'favorites' ? 'Preferiti' : activePlaylist?.name || 'Tutti i canali'

  return (
    <div className="app-shell">
      <Sidebar
        data={data}
        open={sidebarOpen}
        view={view}
        activePlaylistId={activePlaylistId}
        activeEpgId={data.activeEpgId}
        onClose={() => setSidebarOpen(false)}
        onViewChange={(nextView) => { setView(nextView); setSidebarOpen(false) }}
        onPlaylistChange={(id) => { setActivePlaylistId(id); setView('all'); setSidebarOpen(false) }}
        onEpgChange={(id) => { setData((current) => ({ ...current, activeEpgId: id })); setSidebarOpen(false) }}
        onAddPlaylist={() => { setSidebarOpen(false); setModal('playlist') }}
        onAddEpg={() => { setSidebarOpen(false); setModal('epg') }}
        onRefreshPlaylist={(playlist) => void refreshPlaylist(playlist)}
        onDeletePlaylist={deletePlaylist}
        onDeleteEpg={deleteEpg}
        onSettings={() => { setSidebarOpen(false); setModal('settings') }}
      />

      <div className="app-main">
        <header className="topbar">
          <button className="icon-button mobile-menu" onClick={() => setSidebarOpen(true)} aria-label="Apri menu"><Menu size={21} /></button>
          <div className="topbar-title"><span>Libreria</span><ChevronDown size={13} /><strong>{title}</strong></div>
          <div className="global-search">
            <Search size={17} />
            <input ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Cerca canali, gruppi…" aria-label="Cerca canali" />
            {query ? <button onClick={() => setQuery('')} aria-label="Cancella ricerca"><X size={15} /></button> : <kbd>/</kbd>}
          </div>
          <div className="topbar-actions">
            <div className="epg-select"><CalendarDays size={16} /><select aria-label="Guida EPG attiva" value={data.activeEpgId || ''} onChange={(event) => setData((current) => ({ ...current, activeEpgId: event.target.value || null }))}><option value="">Nessuna EPG</option>{data.epgSources.map((source) => <option value={source.id} key={source.id}>{source.name}</option>)}</select></div>
            {activeEpg?.type === 'url' && <button className="icon-button" onClick={() => void refreshEpg()} disabled={refreshing} aria-label="Aggiorna EPG" title="Aggiorna EPG"><RefreshCw className={refreshing ? 'spin' : ''} size={17} /></button>}
            <button className="button button--secondary guide-button" onClick={() => setGuideOpen(true)}><CalendarDays size={16} /><span>Guida TV</span></button>
            <button className="button button--primary" onClick={() => setModal('playlist')}><Plus size={17} /><span>Aggiungi lista</span></button>
          </div>
        </header>

        <main className="content">
          <div className="library-heading">
            <div><h2>{title}</h2><p>{filteredChannels.length.toLocaleString('it-IT')} {filteredChannels.length === 1 ? 'canale' : 'canali'}{query ? ` per “${query}”` : ''}</p></div>
            <div className="library-heading-meta">{activeEpg ? <span className="epg-connected"><Check size={13} />EPG collegata</span> : <button onClick={() => setModal('epg')}><Plus size={13} />Collega EPG</button>}<span><LayoutList size={14} />Elenco</span></div>
          </div>

          <div className="workspace">
            <Player
              channel={selectedChannel}
              favorite={selectedChannel ? favorites.has(selectedChannel.id) : false}
              programmes={selectedProgrammes}
              now={now}
              onToggleFavorite={toggleFavorite}
              onPrevious={() => moveChannel(-1)}
              onNext={() => moveChannel(1)}
            />
            <section className="channel-panel">
              <header className="channel-panel-header"><div><Radio size={17} /><strong>Canali</strong></div><span>{filteredChannels.length.toLocaleString('it-IT')}</span></header>
              <ChannelList
                channels={filteredChannels}
                selectedId={selectedChannelId || undefined}
                favorites={favorites}
                programmesByChannel={programmesByChannel}
                now={now}
                onSelect={(channel) => setSelectedChannelId(channel.id)}
                onToggleFavorite={toggleFavorite}
              />
              {data.channels.length === 0 && <button className="channel-panel-add" onClick={() => setModal('playlist')}><Plus size={16} />Importa la tua prima playlist</button>}
            </section>
          </div>
        </main>
      </div>

      {modal === 'playlist' && <SourceDialog kind="playlist" onClose={() => setModal(null)} onAdd={addPlaylist} />}
      {modal === 'epg' && <SourceDialog kind="epg" onClose={() => setModal(null)} onAdd={addEpg} />}
      {modal === 'settings' && <SettingsDialog data={data} onClose={() => setModal(null)} onReset={resetData} />}
      {guideOpen && <GuideDialog channels={data.channels} programmesByChannel={programmesByChannel} now={now} onClose={() => setGuideOpen(false)} onAddEpg={() => { setGuideOpen(false); setModal('epg') }} onSelectChannel={(channel: Channel) => setSelectedChannelId(channel.id)} />}

      {toast && <div className={`toast toast--${toast.type}`} role="status">{toast.type === 'error' ? <CircleAlert size={18} /> : toast.type === 'success' ? <Check size={18} /> : <Star size={18} />}<span>{toast.message}</span><button onClick={() => setToast(null)} aria-label="Chiudi notifica"><X size={15} /></button></div>}
    </div>
  )
}
