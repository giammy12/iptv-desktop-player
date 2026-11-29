import { useState, type FormEvent } from 'react'
import { FileUp, Globe2, Link, LoaderCircle, Radio } from 'lucide-react'
import type { NewPlaylistInput, SourceType } from '../types'
import { Modal } from './Modal'

interface SourceDialogProps {
  kind: 'playlist' | 'epg'
  onClose: () => void
  onAdd: (input: NewPlaylistInput) => Promise<void>
}

export function SourceDialog({ kind, onClose, onAdd }: SourceDialogProps) {
  const [type, setType] = useState<SourceType>('url')
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [file, setFile] = useState<{ name: string; content: string } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const isPlaylist = kind === 'playlist'

  const chooseFile = async () => {
    setError('')
    try {
      const result = isPlaylist ? await window.iptv.pickM3u() : await window.iptv.pickEpg()
      if (result) setFile(result)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Impossibile leggere il file')
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    if (type === 'url') {
      try {
        const parsed = new URL(url.trim())
        if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error()
      } catch {
        setError('Inserisci un URL valido che inizi con http:// o https://')
        return
      }
    } else if (!file) {
      setError('Seleziona prima un file')
      return
    }
    setBusy(true)
    try {
      await onAdd(type === 'url'
        ? { type, url: url.trim(), name: name.trim() || undefined }
        : { type, fileName: file!.name, content: file!.content, name: name.trim() || undefined })
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Caricamento non riuscito')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={isPlaylist ? 'Aggiungi una playlist' : 'Aggiungi una guida EPG'}
      description={isPlaylist ? 'Carica una lista M3U o M3U8 per iniziare a guardare i tuoi canali.' : 'Associa una guida XMLTV ai canali tramite l’attributo tvg-id.'}
      onClose={onClose}
    >
      <form onSubmit={submit} className="source-form">
        <div className="segmented-control">
          <button type="button" className={type === 'url' ? 'is-active' : ''} onClick={() => { setType('url'); setError('') }}><Globe2 size={16} />Da URL</button>
          <button type="button" className={type === 'file' ? 'is-active' : ''} onClick={() => { setType('file'); setError('') }}><FileUp size={16} />Da file</button>
        </div>

        {type === 'url' ? (
          <label className="field">
            <span>{isPlaylist ? 'URL della playlist' : 'URL della guida XMLTV'}</span>
            <div className="input-with-icon"><Link size={17} /><input autoFocus type="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder={isPlaylist ? 'https://esempio.it/playlist.m3u' : 'https://esempio.it/guida.xml'} required /></div>
            <small>La risorsa viene scaricata solo quando aggiungi o aggiorni la fonte.</small>
          </label>
        ) : (
          <button type="button" className={`file-picker ${file ? 'has-file' : ''}`} onClick={chooseFile}>
            <span className="file-picker-icon"><FileUp size={25} /></span>
            <span><strong>{file?.name || 'Scegli un file dal computer'}</strong><small>{file ? `${(new Blob([file.content]).size / 1024).toFixed(1)} KB · clicca per sostituirlo` : isPlaylist ? 'Formati supportati: .m3u e .m3u8' : 'Formato supportato: .xml'}</small></span>
          </button>
        )}

        <label className="field">
          <span>Nome <em>facoltativo</em></span>
          <input value={name} onChange={(event) => setName(event.target.value)} placeholder={isPlaylist ? 'Es. La mia TV' : 'Es. Guida italiana'} maxLength={80} />
        </label>

        {error && <div className="form-error" role="alert">{error}</div>}

        <div className="modal-actions">
          <button type="button" className="button button--ghost" onClick={onClose} disabled={busy}>Annulla</button>
          <button type="submit" className="button button--primary" disabled={busy || (type === 'file' && !file)}>
            {busy ? <LoaderCircle className="spin" size={17} /> : isPlaylist ? <Radio size={17} /> : <FileUp size={17} />}
            {busy ? 'Caricamento…' : isPlaylist ? 'Carica playlist' : 'Carica guida'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
