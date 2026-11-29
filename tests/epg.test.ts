import { describe, expect, it } from 'vitest'
import { currentProgramme, nextProgramme, parseXmltv, parseXmltvTime } from '../src/lib/epg'

describe('EPG XMLTV', () => {
  it('converte date e fusi orari in ISO UTC', () => {
    expect(parseXmltvTime('20260101120000 +0200')).toBe('2026-01-01T10:00:00.000Z')
    expect(parseXmltvTime('2026-01-01 12:00:00')).toBeNull()
  })

  it('legge programmi, titoli localizzati e descrizioni', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<tv>
  <channel id="rai1.it"><display-name>Rai 1</display-name></channel>
  <programme start="20260101120000 +0200" stop="20260101130000 +0200" channel="rai1.it">
    <title lang="it">Telegiornale</title>
    <desc lang="it">Le notizie del giorno</desc>
  </programme>
</tv>`
    const programmes = parseXmltv(xml)
    expect(programmes).toEqual([{
      channel: 'rai1.it',
      start: '2026-01-01T10:00:00.000Z',
      stop: '2026-01-01T11:00:00.000Z',
      title: 'Telegiornale',
      description: 'Le notizie del giorno',
    }])
    const now = Date.parse('2026-01-01T10:30:00Z')
    expect(currentProgramme(programmes, now)?.title).toBe('Telegiornale')
    expect(nextProgramme(programmes, now)).toBeUndefined()
  })

  it('rifiuta XML non XMLTV', () => {
    expect(() => parseXmltv('<root />')).toThrow('XMLTV')
  })
})
