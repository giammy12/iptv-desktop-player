# IPTV Desktop

App desktop per Windows e Linux che riproduce liste IPTV in formato **M3U/M3U8**, con player **HLS, MPEG-DASH e MPEG-TS**, ricerca, preferiti e guida **EPG XMLTV**.

## Funzioni

- Import di playlist da URL HTTP/HTTPS o da file locale `.m3u` / `.m3u8`.
- Aggiornamento delle playlist remote.
- Lettura di `tvg-id`, `tvg-name`, `tvg-logo`, `group-title` e opzioni VLC `http-user-agent` / `http-referrer`.
- Supporto a header personalizzati tramite `#EXTVLCOPT`, `#EXTHTTP`, `#KODIPROP stream_headers` e parametri dopo `|` nell’URL.
- Tipo di player dichiarato dalla lista tramite `#KODIPROP manifest_type` / `file_type` per ogni canale.
- Supporto alle chiavi ClearKey estratte direttamente da `#KODIPROP license_type=clearkey` e `license_key`, incluse più coppie `keyId:key`.
- Motore Shaka Player dedicato ai canali DASH con ClearKey.
- Player HLS, MPEG-DASH, MPEG-TS e Shaka ClearKey con play/pausa, volume, schermo intero, canale precedente/successivo, qualità e tracce audio.
- Riconoscimento automatico di flussi HLS/DASH anche per URL senza estensione.
- Estrazione automatica del flusso quando il canale punta a una pagina web.
- Visualizzazione della pagina incorporata se non viene trovato un flusso diretto.
- Ricerca per nome canale, gruppo o `tvg-id`.
- Preferiti persistenti.
- Import EPG da URL o file XMLTV e visualizzazione dei programmi in onda e successivi.
- Salvataggio locale dei dati nella cartella dati dell'applicazione.
- Riproduzione tramite lo stack di rete Chromium di Electron, con header e CORS gestiti a livello di sessione.

> Usa esclusivamente playlist e flussi che hai il diritto di utilizzare. L'app non include contenuti, abbonamenti o liste IPTV.

## Requisiti

- Node.js 22 o successivo
- npm 10 o successivo

## Avvio in sviluppo

```bash
npm install
npm run dev
```

Vite avvia l'interfaccia su `http://127.0.0.1:5173`; Electron si apre automaticamente.

## Verifica e build

```bash
npm test
npm run typecheck
npm run build
```

Test end-to-end opzionale (avvia Vite ed Electron e riproduce segmenti HLS e MPEG-TS di prova):

```bash
npm run smoke
```

Il test richiede accesso a `test-streams.mux.dev`. Se il segmento è già stato scaricato, puoi indicarne il percorso con la variabile d'ambiente `IPTV_SMOKE_SEGMENT`. Imposta `IPTV_SMOKE_MPEGTS=1` per includere il test MPEG-TS.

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

## Note tecniche

- I flussi HTTP/HTTPS vengono caricati direttamente da Chromium, con header personalizzati applicati dal processo principale di Electron.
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
