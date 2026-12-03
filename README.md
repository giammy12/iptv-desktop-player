# IPTV Desktop

App desktop per Windows e Linux che riproduce liste IPTV in formato **M3U/M3U8**, con **Shaka Player** per HLS, MPEG-DASH e ClearKey, ricerca, preferiti e guida **EPG XMLTV**.

## Funzioni

- Import di playlist da URL HTTP/HTTPS o da file locale `.m3u` / `.m3u8`.
- Aggiornamento automatico delle playlist remote: controllo all’avvio e ogni ora, con refresh quando l’ultimo download ha più di 24 ore. In caso di errore viene ritentato dopo un’ora.
- Lettura di `tvg-id`, `tvg-name`, `tvg-logo`, `group-title` e opzioni VLC `http-user-agent` / `http-referrer`.
- Supporto a header personalizzati tramite `#EXTVLCOPT`, `#EXTHTTP`, `#KODIPROP inputstream.adaptive.stream_headers` / `manifest_headers` e parametri dopo `|` nell’URL. Gli header `inputstream.adaptive` hanno precedenza sugli altri formati.
- Tipo di player dichiarato dalla lista tramite `#KODIPROP manifest_type` / `file_type` per ogni canale.
- Supporto alle chiavi ClearKey estratte direttamente da `#KODIPROP license_type=clearkey` e `license_key`, incluse più coppie `keyId:key` e oggetti JSON con più chiavi.
- Player Shaka per HLS, MPEG-DASH e canali DASH/HLS con ClearKey, più `mpegts.js` per i flussi MPEG-TS continui.
- Play/pausa, volume, schermo intero, canale precedente/successivo, qualità e tracce audio.
- Riconoscimento automatico di flussi HLS/DASH anche per URL senza estensione, seguendo i redirect e il `Content-Type` della risposta.
- Estrazione automatica del flusso quando il canale punta a una pagina web.
- Visualizzazione della pagina incorporata se non viene trovato un flusso diretto.
- Ricerca per nome canale, gruppo o `tvg-id`.
- Preferiti persistenti.
- Import EPG da URL o file XMLTV e visualizzazione dei programmi in onda e successivi.
- Salvataggio locale dei dati nella cartella dati dell'applicazione.
- Riproduzione tramite lo stack di rete Chromium di Electron, con header e CORS gestiti a livello di sessione.

> Usa esclusivamente playlist e flussi che hai il diritto di utilizzare. L'app non include contenuti, abbonamenti o liste IPTV.

## Installazione su Windows

Scarica l'installer dall'ultima Release:

```text
https://github.com/giammy12/iptv-desktop-player/releases/latest
```

Guida completa: [`docs/INSTALLAZIONE.md`](docs/INSTALLAZIONE.md).

## Requisiti

- Node.js 22 o successivo (la versione consigliata è in `.nvmrc`)
- npm 10 o successivo

## Avvio in sviluppo

Con nvm:

```bash
nvm use
npm ci
npm run dev
```

In alternativa, con una versione di Node.js 22 o successiva già installata:

```bash
npm install
npm run dev
```

Vite avvia l'interfaccia su `http://127.0.0.1:5173`; Electron si apre automaticamente.

## Debug del traffico HTTP con HTTP Toolkit

Avvia HTTP Toolkit, controlla la porta del proxy nella pagina **Intercept** (normalmente `8000`) e avvia l'app con:

```bash
IPTV_DEV_PROXY=http://127.0.0.1:8000 npm run dev
```

Tutto il traffico HTTP/HTTPS dell'app (renderer, Shaka e processo principale) viene inviato al proxy di HTTP Toolkit. In questa modalità l'app ignora gli errori di certificato, necessari per il MITM locale: usala solo con un proxy fidato e non in produzione.

## Verifica e build

```bash
npm test          # test dei parser e degli helper, una tantum
npm run test:watch
npm run typecheck
npm run build
```

Test end-to-end opzionale (avvia Vite ed Electron e riproduce un segmento HLS di prova):

```bash
npm run smoke
```

Il test richiede accesso a `test-streams.mux.dev`. Se il segmento è già stato scaricato, puoi indicarne il percorso con la variabile d'ambiente `IPTV_SMOKE_SEGMENT`. Imposta `IPTV_SMOKE_MPEGTS=1` per includere il test MPEG-TS e `IPTV_SMOKE_DASH_URL` con un manifest `.mpd` per il test DASH; con `IPTV_SMOKE_CLEARKEY=<keyId>:<key>` viene aggiunta la decifratura ClearKey al test DASH. Se Vite è già in esecuzione sulla porta 5173, usa `IPTV_SMOKE_PORT=5174`; per testare un eseguibile già impacchettato usa `IPTV_SMOKE_PACKAGED=/percorso/eseguibile`.

Build dell'installer Windows:

```bash
npm run dist:win
```

Build dei pacchetti Linux AppImage e `.deb`:

```bash
npm run dist:linux
```

I file generati si trovano nella cartella `release/`. La build Linux va eseguita direttamente su Linux: da Windows la creazione dei symlink richiesti dall'AppImage può fallire per permessi del filesystem.

Su Linux, se `electron-builder` segnala dipendenze mancanti, installa le librerie di sistema richieste da Electron (ad esempio `libnss3`, `libatk-bridge2.0-0`, `libgtk-3-0` e `libasound2`, a seconda della distribuzione).

## Come funziona l’EPG

I programmi XMLTV vengono associati ai canali tramite l’attributo `tvg-id` della playlist. Se `tvg-id` non è presente, l’app prova il nome del canale. Affinché la guida funzioni, gli identificativi devono coincidere.

Esempio:

```m3u
#EXTINF:-1 tvg-id="rai1.it" group-title="Generali",Rai 1
https://esempio.it/rai1.m3u8
```

```xml
<programme channel="rai1.it" start="20260101120000 +0200" stop="20260101130000 +0200">
  <title lang="it">Programma</title>
</programme>
```

## Scorciatoie

| Combinazione | Azione |
| --- | --- |
| `/` | Focus sulla ricerca |
| `Alt` + `←` / `→` | Canale precedente / successivo |
| `Spazio` | Play / pausa |
| `Esc` | Chiudi guida o finestra |

## Aggiornamento automatico

Le playlist importate da URL vengono riscaricate automaticamente quando sono più vecchie di 24 ore. Il controllo avviene 5 secondi dopo l’avvio e poi ogni ora mentre l’app resta aperta. Se un aggiornamento fallisce, viene ritentato dopo un’ora.

Le playlist importate da file locale non vengono aggiornate automaticamente.

Se l’app è chiusa non può eseguire download in background: il refresh viene eseguito alla successiva apertura.

## Note tecniche

- I flussi HTTP/HTTPS vengono caricati direttamente da Chromium, con header personalizzati applicati dal processo principale di Electron.
- Il `Referer` automatico del renderer (ad esempio `http://127.0.0.1:5173/`) viene rimosso: ai flussi viene inviato solo il `Referer` dichiarato nella playlist.
- Gli header del canale (`User-Agent`, `Host`, `Cookie`, `Referer` e header personalizzati) vengono propagati anche agli host raggiunti tramite redirect HTTP.
- Le risorse remote vengono recuperate solo quando aggiungi o aggiorni una sorgente.
- Non sono presenti analisi, pubblicità o servizi di tracciamento.
- I file XMLTV compressi `.gz` non sono supportati in questa versione.
- Le pagine web che non espongono un flusso diretto vengono mostrate nella finestra incorporata del player.
- Un canale non può essere riprodotto se il suo URL è scaduto, il dominio non esiste più, il server applica blocchi geografici o rifiuta la richiesta. Questi casi dipendono dalla sorgente, non dal player.
- Un canale potrebbe non funzionare per limiti geografici, scadenza del token, protezioni del server o incompatibilità del codec.

## Struttura

```text
main.cjs                    Processo principale Electron, rete, IPC e sicurezza
preload.cjs                 API sicura esposta al renderer
src/components/             Interfaccia React
src/lib/m3u.ts              Parser delle playlist
src/lib/epg.ts              Parser e utility XMLTV
src/lib/storage.ts          Dati locali e helper dei flussi
tests/                      Test di parser M3U ed EPG
scripts/generate-icons.mjs  Generazione delle icone dell'app
```
