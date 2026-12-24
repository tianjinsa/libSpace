import { afterAll, expect, test } from 'vitest'
import { db, exec, insert, uid, world } from '../apps/server/src/db'
import { availability } from '../apps/server/src/context'
import { searchBooks } from '../apps/server/src/catalogue'
import { effects } from '../packages/algorithms'
import { publicShelves } from '../packages/spatial'
import { pickup, type BookFilters } from '../packages/shared'

afterAll(() => db.end())
test('馆藏检索按版本筛选、同名分组、分页，借阅状态遵循书架和领取台的开放限制', async () => {
  expect(['127.0.0.1', 'localhost']).toContain(process.env.DB_HOST)
  const c = await db.getConnection()
  try {
    await c.beginTransaction()
    const status = await availability(c, await world(c))
    const shelf = publicShelves.find((s) => !effects(s.id, status).blocked)!
    expect(shelf).toBeDefined()
    expect(effects(pickup, status).blocked).toBe(false)
    const category = '检索回归' + uid()
    const title = '数据结构与算法'
    const records = Array.from({ length: 21 }, (_, i) => ({
      id: uid(),
      title: i < 2 ? title : title + ' · 第' + i + '版',
      author: i === 0 ? '陈一' : '周二',
      publisher: '校园出版社',
      publishedYear: i === 0 ? null : 2000 + i,
      category,
      isbn: 'TEST-' + category.slice(-8) + '-' + String(i).padStart(2, '0'),
      summary: i === 1 ? '树与图' : '线性表',
      shelf: i === 0 ? null : shelf.id,
      allocated: i === 0 ? 0 : 1,
    }))
    records[2].title += ' 100%_!'
    for (const record of records) await insert(c, 'book', record)
    await insert(c, 'copy', {
      id: uid(),
      bookId: records[0].id,
      status: '内部在库',
      location: 'B01-BK001',
    })
    const copyId = uid()
    await insert(c, 'copy', {
      id: copyId,
      bookId: records[1].id,
      status: '公开在架',
      location: shelf.id,
    })
    await insert(c, 'copy', { id: uid(), bookId: records[2].id, status: '待上架' })
    const find = (q: string, opts: BookFilters = {}, page = 1) =>
      searchBooks(c, q, '', page, '', { category, ...opts })
    for (const created of [1000, 2000])
      await insert(c, 'loan', {
        id: uid(),
        copyId,
        userId: 'student',
        created,
        due: created + 100,
        returned: created + 50,
      })
    expect(
      (
        await find('算法', {
          titleWords: '数据',
          author: '周二',
          publisher: '校园',
          yearFrom: 2001,
          yearTo: 2001,
        })
      ).items,
    ).toMatchObject([{ id: records[1].id, loanCount: 2 }])
    expect((await find('', { yearTo: 2001 })).total).toBe(1)
    expect((await find('', { yearFrom: 2020 })).total).toBe(1)
    await expect(find('', { yearFrom: 2022, yearTo: 2021 })).rejects.toThrow('出版起年')
    expect((await find('', { sort: 'newest' })).items[0].publishedYear).toBe(2020)
    expect((await find('', { sort: 'loans', group: 'title' })).items[0]).toMatchObject({
      id: records[1].id,
      loanCount: 2,
      available: 1,
      borrowed: 0,
      total: 1,
    })
    const result = await find(title, { group: 'title', facets: '1' })
    expect(result.total).toBe(20)
    expect(result.items).toHaveLength(18)
    expect(result.items[0]).toMatchObject({ id: records[1].id, editions: 2, available: 1, storage: 0 })
    expect(result.facets?.filter((r) => r.category === category).reduce((s, r) => s + r.n, 0)).toBe(21)
    const next = await find(title, { group: 'title' }, 2)
    expect(next.items).toHaveLength(2)
    expect(new Set([...result.items, ...next.items].map((b) => b.title)).size).toBe(20)
    expect((await find(title, { group: 'title' }, 3)).total).toBe(20)
    expect((await find('', { title })).total).toBe(2)
    expect((await find(' 周二   算法 ', { floor: shelf.floor })).total).toBe(20)
    expect((await find(title, { field: 'title', match: 'exact' })).total).toBe(2)
    expect((await find('陈一', { field: 'title' })).total).toBe(0)
    expect((await find('树与图', { field: 'summary' })).total).toBe(1)
    expect((await find('校园出版社', { field: 'publisher' })).total).toBe(21)
    expect((await find('%_!')).total).toBe(1)
    expect((await find("x' OR 1=1 --")).total).toBe(0)
    expect(
      (await find(records[0].isbn.replaceAll('-', ' '), { field: 'isbn', match: 'exact' })).total,
    ).toBe(1)
    expect((await find('', { sort: 'stock' })).items[0].id).toBe(records[1].id)
    expect((await find('', { state: 'available' })).total).toBe(1)
    expect((await find('', { state: 'request', floor: 'internal' })).total).toBe(1)
    expect((await find('', { state: 'unavailable' })).total).toBe(19)
    await exec(c, 'INSERT INTO ls_closed(target,created) VALUES (?,?),(?,?)', [
      shelf.floor,
      Date.now(),
      pickup,
      Date.now(),
    ])
    expect((await find(title, { state: 'available', group: 'title' })).total).toBe(0)
    expect((await find(title, { state: 'request' })).total).toBe(0)
    expect((await find(title, { state: 'unavailable', group: 'title' })).total).toBe(20)
  } finally {
    await c.rollback()
    c.release()
  }
})
