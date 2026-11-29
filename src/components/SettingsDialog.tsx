import { useState } from 'react'
import { Database, HardDrive, Keyboard, RotateCcw, ShieldCheck } from 'lucide-react'
import type { AppData } from '../types'
import { Modal } from './Modal'

interface SettingsDialogProps {
  data: AppData
  onClose: () => void
  onReset: () => void
}

export function SettingsDialog({ data, onClose, onReset }: SettingsDialogProps) {
  const [confirmReset, setConfirmReset] = useState(false)
  return (
    <Modal title="Impostazioni" description="Gestisci i dati e scopri le scorciatoie dell’app." onClose={onClose}>
      <div className="settings-content">
        <div className="settings-stats">
          <div><span className="settings-stat-icon"><Database size={19} /></span><strong>{data.playlists.length}</strong><small>Playlist</small></div>
          <div><span className="settings-stat-icon"><HardDrive size={19} /></span><strong>{data.channels.length.toLocaleString('it-IT')}</strong><small>Canali salvati</small></div>
          <div><span className="settings-stat-icon"><ShieldCheck size={19} /></span><strong>Locale</strong><small>Archiviazione privata</small></div>
        </div>

        <section className="settings-section">
          <h3><Keyboard size={17} />Scorciatoie</h3>
          <div className="shortcut-row"><span>Focus sulla ricerca</span><kbd>/</kbd></div>
          <div className="shortcut-row"><span>Canale precedente / successivo</span><span><kbd>Alt</kbd> + <kbd>←</kbd> / <kbd>→</kbd></span></div>
          <div className="shortcut-row"><span>Riproduzione / pausa</span><kbd>Spazio</kbd></div>
          <div className="shortcut-row"><span>Chiudi finestra o guida</span><kbd>Esc</kbd></div>
        </section>

        <section className="settings-section settings-danger">
          <div><h3>Ripristina l’app</h3><p>Elimina playlist, canali, preferiti e guide EPG salvati su questo dispositivo.</p></div>
          {confirmReset ? (
            <div className="reset-confirm">
              <span>Sei sicuro? L’operazione non è reversibile.</span>
              <button className="button button--danger" onClick={() => { onReset(); onClose() }}>Sì, ripristina</button>
              <button className="button button--ghost" onClick={() => setConfirmReset(false)}>Annulla</button>
            </div>
          ) : (
            <button className="button button--danger-outline" onClick={() => setConfirmReset(true)}><RotateCcw size={16} />Ripristina dati</button>
          )}
        </section>
      </div>
    </Modal>
  )
}
