# Diagnostica tecnica

Ultimo aggiornamento: 29 novembre 2026.

## Architettura di riproduzione

- HLS: `hls.js`
- DASH: `dash.js`
- DASH con ClearKey: `shaka-player`
- MPEG-TS: `mpegts.js`
- Video nativo: elemento `<video>`
- Pagine web: estrazione del flusso dalla pagina, con fallback nella pagina incorporata

Il renderer di produzione viene servito tramite lo schema interno `app://bundle`, non tramite `file://`.

## Istruzioni lette dalla M3U

- `#EXTINF` e attributi `tvg-*`, `group-title`
- `#EXTVLCOPT`
- `#EXTHTTP`
- `#KODIPROP`
  - `inputstream.adaptive.stream_headers`
  - `inputstream.adaptive.manifest_headers`
  - `inputstream.adaptive.file_type`
  - `inputstream.adaptive.manifest_type`
  - `inputstream.adaptive.license_type`
  - `inputstream.adaptive.license_key`
- Header dopo `|` nell'URL
- `forceUserAgent` nell'URL

Per ClearKey vengono estratte dalla stringa tutte le coppie esadecimali `keyId:key`; non viene usata alcuna license URL.

## Test reali superati

Verificati sull'eseguibile Windows impacchettato:

| Canale | Formato | Risoluzione |
| --- | --- | --- |
| TV 2000 | HLS | 1920 px |
| RTL 102.5 | HLS | 1920 px |
| Antenna Sicilia | HLS | 1600 px |
| Antenna Sud | HLS | 1280 px |
| LaC TV | HLS | 1280 px |
| Video Calabria | HLS | 1024 px |
| Rete 4 | DASH clear | 768 px |
| QVC | HLS | 720 px |
| VH1 | HLS | 640 px |

Test Shaka ClearKey forzato su un DASH reale: riproduzione a 1920 px.

## Cause di mancata riproduzione

### Manifest cifrati

Canale 5 e Italia 1 dichiarano CENC + Widevine. I segmenti di inizializzazione contengono:

```text
pssh · sinf · schm · tenc · enca
```

La7 contiene anche `encv`. Non sono quindi flussi ClearKey anche se il percorso del manifest contiene la parola `widevine`.

### ClearKey non raggiungibile

I canali con `license_type=clearkey` sono 147:

- 144 puntano a `nodrm.online`, dominio non più risolvibile;
- 3 sono varianti DAZN e il CDN risponde `401/403`.

### Pagine web

I canali Rai puntano a pagine `mediapolis.rai.it` (`.htm`). L'app prova a estrarre un manifest HLS dalla pagina. Il risultato dipende dalla disponibilità della pagina, dagli header e dalla risposta del server.

## Note

- La playlist personale e le credenziali non sono incluse nel repository.
- I test di riproduzione che leggono i dati locali usano `scripts/live-ui-test.mjs` e non contengono URL o token.
- Non vengono aggirate protezioni DRM.
