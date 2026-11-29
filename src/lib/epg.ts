import { XMLParser } from 'fast-xml-parser'
import type { Channel, Programme } from '../types'

interface XmlValue {
  '#text'?: string
  _?: string
  [key: string]: unknown
}

function asArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined || value === null) return []
  return Array.isArray(value) ? value : [value]
}

function textValue(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim()
  if (value && typeof value === 'object') {
    const record = value as XmlValue
    return String(record['#text'] ?? record._ ?? '').trim()
  }
  return ''
}

export function parseXmltvTime(value: string): string | null {
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s+([+-]\d{4}))?$/.exec(value.trim())
  if (!match) return null
  const [, year, month, day, hour, minute, second, offset = '+0000'] = match
  const timestamp = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second))
  const sign = offset[0] === '-' ? -1 : 1
  const offsetMinutes = sign * (Number(offset.slice(1, 3)) * 60 + Number(offset.slice(3, 5)))
  const result = timestamp - offsetMinutes * 60_000
  return Number.isFinite(result) ? new Date(result).toISOString() : null
}

export function parseXmltv(content: string): Programme[] {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '',
    processEntities: true,
    parseTagValue: false,
    isArray: (name) => name === 'programme' || name === 'channel',
  })
  let document: { tv?: Record<string, unknown> }
  try {
    document = parser.parse(content.replace(/^\uFEFF/, ''))
  } catch (error) {
    throw new Error(`XMLTV non valido: ${error instanceof Error ? error.message : 'errore sconosciuto'}`)
  }
  if (!document.tv) throw new Error('Il file non contiene una guida XMLTV valida')
  const programmes: Programme[] = []
  for (const item of asArray(document.tv.programme)) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const channel = String(record.channel ?? '').trim()
    const start = parseXmltvTime(String(record.start ?? ''))
    if (!channel || !start) continue
    const parsedStop = record.stop ? parseXmltvTime(String(record.stop)) : null
    const stop = parsedStop ?? new Date(new Date(start).getTime() + 60 * 60_000).toISOString()
    programmes.push({
      channel,
      start,
      stop,
      title: textValue(record.title) || 'Programma senza titolo',
      description: textValue(record.desc) || undefined,
    })
    if (programmes.length >= 300_000) break
  }
  programmes.sort((a, b) => a.start.localeCompare(b.start))
  return programmes
}

export function epgKey(channel: Channel): string {
  return channel.tvgId?.trim() || channel.name.trim()
}

export function groupProgrammes(programmes: Programme[]): Map<string, Programme[]> {
  const grouped = new Map<string, Programme[]>()
  for (const programme of programmes) {
    const list = grouped.get(programme.channel)
    if (list) list.push(programme)
    else grouped.set(programme.channel, [programme])
  }
  return grouped
}

export function currentProgramme(programmes: Programme[] | undefined, now: number): Programme | undefined {
  return programmes?.find((programme) => {
    const start = Date.parse(programme.start)
    const stop = Date.parse(programme.stop)
    return start <= now && stop > now
  })
}

export function nextProgramme(programmes: Programme[] | undefined, now: number): Programme | undefined {
  return programmes?.find((programme) => Date.parse(programme.start) > now)
}
