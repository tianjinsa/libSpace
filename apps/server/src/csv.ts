import { Readable } from 'node:stream'
import type { FastifyReply } from 'fastify'
import { csvWriter, type CsvColumns } from '../../../packages/shared/csv'
import { db } from './db'

export type ExportQuery = { sql: string; args: unknown[] }

// One ordered SELECT keeps the entire export on one snapshot. No page-by-page
// reads, concatenating live pages, or buffering the full result on the server.
export function streamCsv<T>(reply: FastifyReply, query: ExportQuery, columns: CsvColumns<T>) {
  const writer = csvWriter(columns)
  async function* generate() {
    const rows = db.pool.query(query.sql, query.args).stream({ highWaterMark: 64 })
    let part = writer.header
    for await (const record of rows) {
      part += writer.row(record as T)
      if (part.length >= 16384) {
        yield part
        part = ''
      }
    }
    if (part) yield part
  }
  return reply
    .type('text/csv; charset=utf-8')
    .header('Content-Disposition', 'attachment; filename="libspace.csv"')
    .header('Cache-Control', 'private, no-store')
    .send(Readable.from(generate(), { objectMode: false }))
}
