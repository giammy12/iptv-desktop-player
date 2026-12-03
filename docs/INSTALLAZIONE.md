# Installazione

## Windows: installazione rapida

Scarica l'installer dalla pagina **Releases** del repository:

```text
https://github.com/giammy12/iptv-desktop-player/releases/latest
```

1. Scarica `IPTV Desktop-Setup-2.2.0-x64.exe`.
2. Aprilo con doppio clic.
3. Se Windows SmartScreen mostra un avviso, scegli **Ulteriori informazioni → Esegui comunque**. L'eseguibile non è firmato digitalmente.
4. Completa l'installazione. Non servono privilegi amministrativi.
5. Avvia **IPTV Desktop** dal menu Start.
6. Clicca **Aggiungi lista**, inserisci l'URL della playlist M3U e premi **Carica playlist**.
7. Se la playlist era già importata, usa il pulsante di aggiornamento per rileggere header e chiavi ClearKey.
8. Le playlist da URL vengono aggiornate automaticamente quando hanno più di 24 ore. Il controllo avviene all’avvio e ogni ora mentre l’app è aperta.

Requisiti: Windows 10 o 11 a 64 bit.

Dati salvati localmente:

```text
%APPDATA%\iptv-desktop-player\iptv-desktop-data.json
```

Disinstallazione: **Impostazioni → App → IPTV Desktop → Disinstalla**.

### Verifica del download

SHA-256 dell'installer 2.2.0:

```text
57BFF56C5C720E1A58719847C7BED6C9F6E77671B9229C5E7708E7F8C777BF54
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
