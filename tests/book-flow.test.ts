import { test, expect, afterAll } from 'vitest'
import { db, exec, insert, one, world, uid } from '../apps/server/src/db'
import { arrive, cancelOrder, freeShelves, orderTitle, withdraw } from '../apps/server/src/bookFlow'
import {
  addCopies,
  borrow,
  getBook,
  giveBack,
  requestBook,
  storageContents,
} from '../apps/server/src/books'
import { createTask } from '../apps/server/src/dispatch'
import { operate, undo, reassign } from '../apps/server/src/tasks'
import { searchBooks } from '../apps/server/src/catalogue'
import { hour, placementPresets, type Task, type User } from '../packages/shared'
import { byId } from '../packages/spatial'
import type { Context } from '../apps/server/src/context'

afterAll(() => db.end())
test('计划占位、实收到货、图书派单、整批撤藏与撤回均可追溯', async () => {
  expect(['127.0.0.1', 'localhost']).toContain(process.env.DB_HOST)
  const c = await db.getConnection()
  try {
    await c.beginTransaction()
    const w = await world(c, true),
      now = Date.now()
    await exec(c, "UPDATE ls_user SET duty='休息' WHERE role='staff' AND bot=0")
    const person = async (role: User['role']): Promise<Context> => {
      const user = { id: uid(), name: '流转验证' + role, duty: '空闲', role, bot: 0, skills: '图书' }
      await insert(c, 'user', user)
      return { user, w, now, c, topics: new Set() }
    }
    const admin = await person('admin'),
      reader = await person('student'),
      staff = await person('staff')
    await insert(c, 'shift', {
      id: uid(),
      userId: staff.user.id,
      started: now,
      planned: now + hour,
      untilAt: now + hour,
    })
    const task = (id: string) => one<Task>(c, 'SELECT * FROM ls_task WHERE id=?', [id])
    const step = async (id: string, action: string) =>
      operate(staff, id, (await task(id)).version, action, { report: '核对实物清单' })
    async function complete(id: string) {
      expect((await task(id)).assignee).toBe(staff.user.id)
      for (const action of ['接收', '开始', '完成']) await step(id, action)
    }
    const spot = (await freeShelves(c, 15, w))[0]
    expect(spot.span).toBe(2)
    const input = {
      title: '到货验证',
      author: '测试',
      category: '计算机',
      isbn: uid(),
      publisher: '测试',
      summary: '馆藏流转',
      quantity: 15,
      shelf: spot.shelf,
      tier: spot.tier,
    }
    const original = await orderTitle(admin, input)
    await cancelOrder(admin, original.id, '重新订购')
    expect((await getBook(c, original.bookId)).shelf).toBeNull()
    const { id, bookId } = await orderTitle(admin, input)
    const visible = async () => (await searchBooks(c, '', '', 1, bookId)).total
    expect(bookId).toBe(original.bookId)
    expect(await visible()).toBe(0)
    expect((await getBook(c, bookId)).total).toBe(0)
    const batch = { supplier: '事务测试', batchNo: uid(), unitCents: 3900 }
    await expect(arrive(admin, id, 16, batch)).rejects.toThrow(/实收量/)
    const shipment = await arrive(admin, id, 13, batch)
    await expect(arrive(admin, id, 13, batch)).rejects.toThrow(/已收货/)
    expect(await task(shipment.taskId!)).toMatchObject({ planned: 13, kind: '上架', target: spot.shelf })
    expect(await getBook(c, bookId)).toMatchObject({ allocated: 13, pending: 13, available: 0 })
    await expect(borrow(reader, bookId)).rejects.toThrow()
    await complete(shipment.taskId!)
    expect(await visible()).toBe(1)
    await undo(staff, shipment.taskId!, 3)
    expect(await visible()).toBe(0)
    await step(shipment.taskId!, '完成')
    const loan = await borrow(reader, bookId)
    await expect(withdraw(admin, bookId, '旧版')).rejects.toThrow(/借出/)
    await giveBack(reader, loan.id)
    await complete(
      (await one<{ id: string }>(c, 'SELECT id FROM ls_task WHERE copyId=?', [loan.copyId])).id,
    )
    await addCopies(admin, bookId, 1, { ...batch, batchNo: uid() })
    const hold = await requestBook(reader, bookId)
    await expect(withdraw(admin, bookId, '旧版')).rejects.toThrow(/预留/)
    await reassign(admin, hold.id, (await task(hold.id)).version)
    const first = await withdraw(admin, bookId, '下架核实')
    await reassign(admin, first.taskId!, 0)
    expect(await visible()).toBe(1)
    const removal = await withdraw(admin, bookId, '旧版归档')
    await expect(withdraw(admin, bookId, '重复')).rejects.toThrow()
    expect(await visible()).toBe(0)
    expect((await getBook(c, bookId)).available).toBe(13)
    const job = removal.taskId!
    expect((await task(job)).planned).toBe(13)
    await complete(job)
    expect(await getBook(c, bookId)).toMatchObject({ shelf: null, allocated: 0, available: 0 })
    expect((await storageContents(c, removal.depot!, input.isbn, 1)).items[0]).toMatchObject({
      available: 0,
      restriction: '已撤藏',
    })
    await expect(requestBook(reader, bookId)).rejects.toThrow()
    await undo(staff, job, 3)
    expect(await getBook(c, bookId)).toMatchObject({ shelf: spot.shelf, available: 13 })
    await step(job, '完成')
    const copies = await one<{ n: number }>(
      c,
      "SELECT COUNT(*) n FROM ls_copy WHERE bookId=? AND receiptId=? AND status='内部在库' AND location=?",
      [bookId, shipment.receiptId, removal.depot],
    )
    expect(copies.n).toBe(13)
    expect(await one(c, 'SELECT id FROM ls_loan WHERE id=?', [loan.id])).toBeTruthy()
    for (const p of placementPresets) {
      for (const target of p.zones) expect(byId.get(target)?.kind).toEqual('zone')
      const entry = { kind: p.kind, detail: p.detail, target: p.zones[0] }
      await expect(createTask(admin, { ...entry, target: 'F06-Z01' })).rejects.toThrow(/摆放/)
      const job = await createTask(admin, entry)
      await complete(job)
      expect(await task(job)).toMatchObject({ status: '已完成', target: entry.target })
    }
  } finally {
    await c.rollback()
    c.release()
  }
}, 20000)
