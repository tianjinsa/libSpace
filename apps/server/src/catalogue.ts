import { effects } from '../../../packages/algorithms'
import {
  pickup,
  type BookFilters,
  type BookFacet,
  type BookHit,
  type BookResults,
} from '../../../packages/shared'
import { publicShelves } from '../../../packages/spatial'
import { type Conn, ensure, one, rows, world } from './db'
import { availability } from './context'
import { fields } from './books'

// Only these expressions may enter SQL. Treat LIKE wildcards typed by readers literally.
const columns = {
  title: 'b.title',
  author: 'b.author',
  category: 'b.category',
  publisher: 'b.publisher',
  isbn: 'b.isbn',
  id: 'b.id',
  shelf: 'b.shelf',
  summary: 'b.summary',
}
const literal = (s: string) => s.replace(/[!%_]/g, '!$&')
const compact = (s: string) => s.replace(/[-\s－–—]/g, '')
const normalized = (column: string) => `REPLACE(REPLACE(${column},'-',''),' ','')`
const onShelf = "FROM ls_copy x WHERE x.bookId=b.id AND x.status='公开在架'"
const requestable = `EXISTS(SELECT 1 FROM ls_copy x WHERE x.bookId=b.id AND x.status='内部在库'
 AND x.reservedFor IS NULL AND x.shelvingTask IS NULL)`

export async function catalogueQuery(
  c: Conn,
  query = '',
  shelf = '',
  page: number | null = null,
  id = '',
  filters: BookFilters = {},
) {
  const { field = 'all', sort = 'relevance', state = 'all', category, floor, title } = filters
  const grouped = filters.group === 'title' && !shelf && !id && !title
  const q = query.normalize('NFKC').trim().replace(/\s+/g, ' ')
  const where: string[] = ['NOT EXISTS (SELECT 1 FROM ls_book_flow f WHERE f.lockedBook=b.id)'],
    args: unknown[] = []
  const add = (sql: string, ...values: unknown[]) => {
    where.push(sql)
    args.push(...values)
  }
  if (shelf) add('b.shelf=?', shelf)
  if (id) add('b.id=?', id)
  if (title) add('b.title=?', title)
  const { yearFrom, yearTo } = filters
  ensure(!yearFrom || !yearTo || yearFrom <= yearTo, '出版起年不能晚于止年', 400)
  if (yearFrom) add('b.publishedYear>=?', yearFrom)
  if (yearTo) add('b.publishedYear<=?', yearTo)
  for (const [col, value] of [
    [columns.title, filters.titleWords],
    [columns.author, filters.author],
    [columns.publisher, filters.publisher],
  ] as const) {
    if (value)
      add(
        filters.match === 'exact' ? col + '=?' : col + " LIKE ? ESCAPE '!'",
        filters.match === 'exact' ? value.trim() : '%' + literal(value.trim()) + '%',
      )
  }
  if (q) {
    const codeField = field === 'isbn' || field === 'shelf' || field === 'id'
    const code =
      codeField ||
      (field === 'all' && /^(?:LS|BK|F\d\d|97[89]|\d)[\s\dA-Za-z–—-]+$/i.test(q) && /\d/.test(q))
    const exact = filters.match === 'exact'
    const terms = code || exact ? [q] : [...new Set(q.split(' '))]
    ensure(terms.length <= 10, '最多组合 10 个关键词', 400)
    const keys =
      field === 'all'
        ? (Object.keys(columns) as (keyof typeof columns)[]).filter((k) => k !== 'summary')
        : [field]
    for (const term of terms) {
      const expr: string[] = [],
        values: string[] = []
      for (const key of keys) {
        const col = columns[key]
        const identifier = key === 'isbn' || key === 'shelf' || key === 'id'
        const value = identifier ? compact(term) : term
        if (!value) continue
        const name = identifier ? normalized(col) : col
        expr.push(exact ? name + '=?' : name + " LIKE ? ESCAPE '!'")
        values.push(exact ? value : '%' + literal(value) + '%')
      }
      add(expr.length ? '(' + expr.join(' OR ') + ')' : '0', ...values)
    }
  }
  // Availability is tested before paging, with the same closures and holds as the loan actions.
  const rankArgs: unknown[] = []
  let access = 'b.shelf IS NOT NULL',
    pickupOpen = true,
    blocked: string[] = []
  if (state !== 'all' || grouped) {
    const status = await availability(c, await world(c))
    pickupOpen = !effects(pickup, status).blocked
    blocked = publicShelves.filter((s) => effects(s.id, status).blocked).map((s) => s.id)
    if (blocked.length) access += ' AND b.shelf NOT IN (?)'
  }
  const available = `(${access} AND EXISTS(SELECT 1 ${onShelf}))`
  const canRequest = pickupOpen ? requestable : '0'
  if (state === 'request') add(canRequest)
  if (state === 'available' || state === 'unavailable')
    add(
      state === 'available' ? available : `NOT ${available} AND NOT ${canRequest}`,
      ...(blocked.length ? [blocked] : []),
    )

  // Facet counts refer to editions after keyword and availability matching. Each
  // selector can be recomputed against the other without a query per option.
  const predicate = (join = '') => ' FROM ls_book b ' + join + ' WHERE ' + where.join(' AND ')
  const facets =
    page !== null && filters.facets
      ? await rows<BookFacet>(
          c,
          "SELECT b.category,COALESCE(LEFT(b.shelf,3),'internal') AS floor,COUNT(*) n" +
            predicate() +
            ' GROUP BY 1,2',
          args,
        )
      : undefined
  if (category) add('b.category=?', category)
  if (floor === 'internal') add('b.shelf IS NULL')
  else if (floor) add('b.shelf LIKE ?', floor + '-%')
  let rank = '0'
  if (q && sort === 'relevance' && filters.match !== 'exact') {
    if (field === 'all') {
      rank = `CASE WHEN b.id=? OR ${normalized('b.isbn')}=? OR b.title=? THEN 0
       WHEN b.title LIKE ? ESCAPE '!' THEN 1 WHEN b.title LIKE ? ESCAPE '!' THEN 2
       WHEN b.author=? OR b.category=? OR b.shelf=? THEN 3 ELSE 4 END`
      rankArgs.push(q, compact(q), q, literal(q) + '%', '%' + literal(q) + '%', q, q, q)
    } else {
      const col = columns[field]
      rank = `CASE WHEN ${col}=? THEN 0 WHEN ${col} LIKE ? ESCAPE '!' THEN 1 ELSE 2 END`
      rankArgs.push(q, literal(q) + '%')
    }
  }
  const stock = sort === 'stock' ? `(SELECT COUNT(*) ${onShelf})` : '0'
  const open = grouped && state !== 'available' && state !== 'unavailable' ? available : '0'
  if (open !== '0' && blocked.length) rankArgs.push(blocked)
  const order = {
    relevance: 'score',
    loans: 'popularity DESC',
    newest: 'publishedYear DESC',
    stock: 'stock DESC',
    title: 'title',
    shelf: 'shelf IS NULL,shelf,tier',
  }[sort]
  // First select only IDs and sort keys. Aggregate all copy states only for the
  // requested page. A representative always refers to one actual edition.
  // Returned loans still contribute to popularity. Never join loan history to
  // individual copies in the stock aggregate, which would multiply the counts.
  const popular = sort === 'loans'
  const join = popular
    ? `LEFT JOIN (SELECT cp.bookId,COUNT(*) n FROM ls_loan l JOIN ls_copy cp ON cp.id=l.copyId GROUP BY cp.bookId) pop ON pop.bookId=b.id`
    : ''
  const candidates = `SELECT b.id,b.title,b.shelf,b.tier,b.publishedYear,${popular ? 'COALESCE(pop.n,0)' : '0'} popularity,${rank} score,${stock} stock,${open} usable${predicate(join)}`
  const within = sort === 'relevance' ? 'score, usable DESC' : order
  const loans = popular
    ? 'p.popularity'
    : `(SELECT COUNT(*) FROM ls_copy cp JOIN ls_loan l ON l.copyId=cp.id WHERE cp.bookId=b.id)`
  const selection = grouped
    ? `SELECT r.*,COUNT(*) OVER(PARTITION BY title) editions,
 ROW_NUMBER() OVER(PARTITION BY title ORDER BY ${within},id) rn FROM ranked r`
    : 'SELECT r.*,1 editions,1 rn FROM ranked r'
  const limit = shelf ? 80 : 18
  const sql = `WITH ranked AS (${candidates}), chosen AS (${selection}),
 hits AS (SELECT id,editions,popularity,COUNT(*) OVER() hits,ROW_NUMBER() OVER(ORDER BY ${order},id) pos
 FROM chosen WHERE rn=1 ORDER BY pos ${page === null ? '' : 'LIMIT ? OFFSET ?'})
 SELECT ${fields},p.editions,p.hits,${loans} loanCount FROM hits p JOIN ls_book b ON b.id=p.id
 LEFT JOIN ls_copy c ON c.bookId=b.id GROUP BY b.id,p.editions,p.hits,p.pos,p.popularity ORDER BY p.pos`
  return {
    sql,
    args: [...rankArgs, ...args, ...(page === null ? [] : [limit, (page - 1) * limit])],
    facets,
    grouped,
    predicate,
    whereArgs: args,
  }
}
export async function searchBooks(
  c: Conn,
  query = '',
  shelf = '',
  page = 1,
  id = '',
  filters: BookFilters = {},
): Promise<BookResults> {
  const { sql, args, facets, grouped, predicate, whereArgs } = await catalogueQuery(
    c,
    query,
    shelf,
    page,
    id,
    filters,
  )
  const data = await rows<BookHit & { hits: number }>(c, sql, args)
  const total =
    data[0]?.hits ??
    (page === 1
      ? 0
      : (
          await one<{ n: number }>(
            c,
            'SELECT COUNT(' + (grouped ? 'DISTINCT b.title' : '*') + ') n' + predicate(),
            whereArgs,
          )
        ).n)
  return { items: data.map(({ hits, ...book }) => book), total, facets }
}
