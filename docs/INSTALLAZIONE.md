# Installazione

## Windows: installazione rapida

Scarica l'installer dalla pagina **Releases** del repository:

```text
https://github.com/giammy12/iptv-desktop-player/releases/latest
```

1. Scarica `IPTV Desktop-Setup-2.1.0-x64.exe`.
2. Aprilo con doppio clic.
3. Se Windows SmartScreen mostra un avviso, scegli **Ulteriori informazioni → Esegui comunque**. L'eseguibile non è firmato digitalmente.
4. Completa l'installazione. Non servono privilegi amministrativi.
5. Avvia **IPTV Desktop** dal menu Start.
6. Clicca **Aggiungi lista**, inserisci l'URL della playlist M3U e premi **Carica playlist**.
7. Se la playlist era già importata, usa il pulsante di aggiornamento per rileggere header e chiavi ClearKey.

Requisiti: Windows 10 o 11 a 64 bit.

Dati salvati localmente:

```text
%APPDATA%\iptv-desktop-player\iptv-desktop-data.json
```

Disinstallazione: **Impostazioni → App → IPTV Desktop → Disinstalla**.

### Verifica del download

SHA-256 dell'installer 2.1.0:

```text
3DE034E1A169E2CFDBB243B868013F41D6A02A6C14866F3DB163350E8A12A162
```

## Windows: avvio dal codice sorgente

Prerequisiti:

- Node.js 22 o successivo
- npm 10 o successivo
- Git

```powershell
git clone https://github.com/giammy12/iptv-desktop-player.git
cd iptv-desktop-player
npm ci
npm run dev
```

Per creare l'installer:

```powershell
npm run dist:win
```

Il file viene creato in `release/`.

## Linux

La build Linux va eseguita su Linux:

```bash
git clone https://github.com/giammy12/iptv-desktop-player.git
cd iptv-desktop-player
npm ci
npm run dist:linux
```

Servono le dipendenze Electron di sistema (`libnss3`, `libgtk-3-0`, `libasound2` e altre, secondo la distribuzione).
