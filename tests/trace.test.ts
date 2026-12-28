import { test, expect, afterAll } from 'vitest'
import type { Context } from '../apps/server/src/context'
import { db, exec, world, uid, one, insert } from '../apps/server/src/db'
import { schedule, globalSchedule, punch, shiftRecords } from '../apps/server/src/attendance'
import { workers } from '../apps/server/src/dispatch'
import { libraryDay, minute, day } from '../packages/shared'
import {
  requestReplenishment,
  decideReplenishment,
  receive,
  processClaim,
  availableLots,
} from '../apps/server/src/inventory'
import { ledger, traceDetail } from '../apps/server/src/ledger'
import { reportLoss, resolveLoss } from '../apps/server/src/loss'
import { addCopies, intake, borrow, giveBack, storageLocation } from '../apps/server/src/books'
import { personal } from '../apps/server/src/views'
import { operate, undo } from '../apps/server/src/tasks'
import type { User } from '../packages/shared'

afterAll(() => db.end())
test('批次分摊、部分退库、结单撤回、供应商查询及借阅遗失闭环，全部回滚', async () => {
  expect(['localhost', '127.0.0.1']).toContain(process.env.DB_HOST)
  const c = await db.getConnection()
  try {
    await c.beginTransaction()
    const w = await world(c, true)
    const now = Date.now()
    const context = async (role: User['role'], bot = 0): Promise<Context> => {
      const user = { id: uid(), role, bot, name: '追溯测试' + role, duty: '空闲', skills: '维修' }
      await insert(c, 'user', user)
      return { c, user, w, now, topics: new Set() }
    }
    const admin = await context('admin'),
      staff = await context('staff', 1),
      reader = await context('student'),
      other = await context('student')
    const worker = await context('staff')
    const who = worker.user.id,
      today = libraryDay(now)
    const personalHours = {
      id: who,
      startMinute: 555,
      endMinute: 1080,
      skills: ['维修'],
      workPost: '设施维修',
    }
    await globalSchedule(admin, {
      startMinute: 480,
      endMinute: 1200,
      earlyStartMinute: 240,
      lateGraceMinutes: 5,
      requirePunchScan: false,
    })
    await schedule(admin, personalHours)
    await globalSchedule(admin, { startMinute: 510, endMinute: 1230 })
    worker.now = today + 239 * minute
    await expect(punch(worker, '上班')).rejects.toThrow(/尚未/)
    worker.now = today + 555 * minute
    await punch(worker, '上班')
    await schedule(admin, { ...personalHours, inherit: true })
    expect((await workers(c)).find((w) => w.id === who)).toMatchObject({
      startMinute: 510,
      endMinute: 1230,
      independent: 0,
      planned: today + 1080 * minute,
    })
    worker.now += 30 * minute
    await punch(worker, '下班', { reviewReason: '临时外出，已交接' })
    expect(
      await shiftRecords(c, { staff: who, page: 1, from: today, until: today + day }),
    ).toMatchObject({
      total: 1,
      shifts: [{ scheduleKind: '个人班次', plannedStart: today + 555 * minute, ended: worker.now }],
    })
    expect((await shiftRecords(c, { staff: who, page: 1, changes: true })).total).toBe(2)
    await schedule(admin, { ...personalHours, inherit: true, workPost: '场馆巡检' })
    const archive = { staff: who, page: 1 }
    expect(
      await shiftRecords(c, {
        ...archive,
        q: '追溯测试',
        post: '设施维修',
        state: '打卡下班',
        kind: '个人班次',
      }),
    ).toMatchObject({
      total: 1,
      shifts: [{ workPost: '设施维修', currentPost: '场馆巡检' }],
    })
    expect((await shiftRecords(c, { ...archive, post: '场馆巡检' })).total).toBe(0)
    expect((await shiftRecords(c, { ...archive, until: today + 555 * minute })).total).toBe(0)
    expect((await shiftRecords(c, { ...archive, q: '%' })).total).toBe(0)
    expect(
      (await shiftRecords(c, { ...archive, changes: true, kind: '岗位调整', post: '场馆巡检' })).changes,
    ).toMatchObject([
      { kind: '岗位调整', previousPost: '设施维修', workPost: '场馆巡检', actor: admin.user.id },
    ])
    await exec(c, 'UPDATE ls_shift SET workPost=NULL WHERE userId=?', [who])
    expect((await shiftRecords(c, { ...archive, post: '场馆巡检' })).shifts).toMatchObject([
      { workPost: null, currentPost: '场馆巡检' },
    ])
    const supplyId = uid(),
      taskId = uid(),
      claimId = uid()
    await insert(c, 'supply', {
      id: supplyId,
      name: '追溯配件',
      category: '维修工具',
      location: 'B01-WH001',
      qty: 1,
      warn: 2,
    })
    await insert(c, 'task', {
      id: taskId,
      kind: '维修',
      target: 'F01-SV001',
      detail: '现场维修',
      assignee: staff.user.id,
      status: '等待备品',
      created: now,
      changed: now,
      due: now + 600000,
    })
    await insert(c, 'claim', {
      id: claimId,
      taskId,
      supplyId,
      userId: staff.user.id,
      status: '待处理',
      qty: 5,
      created: now,
    })
    const purchase = { supplier: '批次测试供货商', batchNo: uid(), unitCents: 1250, referenceNo: uid() }
    const first = await receive(admin, { supplyId }, 2, purchase)
    await expect(receive(admin, { supplyId }, 1, purchase)).rejects.toThrow(/重复入库/)
    admin.now++
    const next = await receive(admin, { supplyId }, 4, { ...purchase, batchNo: uid(), unitCents: 1500 })
    await expect(processClaim(admin, claimId, '发放', { receiptId: first.receiptId })).rejects.toThrow(
      /不足/,
    )
    await expect(processClaim(staff, claimId, '发放')).rejects.toThrow()
    await processClaim(admin, claimId, '发放')
    await expect(processClaim(admin, claimId, '发放')).rejects.toThrow()
    expect(await availableLots(c, supplyId)).toMatchObject([{ receiptId: next.receiptId, qty: 2 }])
    const claim = await traceDetail(c, staff.user, 'claims', claimId)
    expect(claim.lots).toHaveLength(3)
    expect(JSON.stringify(claim)).not.toContain('unitCents')
    await expect(ledger(c, staff.user, { view: 'receipts' })).rejects.toThrow()
    await expect(traceDetail(c, other.user, 'claims', claimId)).rejects.toThrow()
    await processClaim(staff, claimId, '归还', { qty: 1, receiptId: first.receiptId })
    await expect(processClaim(staff, claimId, '归还', { qty: 5 })).rejects.toThrow()
    await operate(staff, taskId, 1, '继续')
    await operate(staff, taskId, 2, '完成')
    const changes = async () => (await ledger(c, admin.user, { view: 'movements', claimId })).items
    const used = (await changes()).filter((m) => m.status === '消耗')
    expect(used.reduce((s, m) => s + m.qty!, 0)).toBe(4)
    expect(used.every((m) => m.delta === 0 && m.balance === 3)).toBe(true)
    await undo(staff, taskId, 3)
    await processClaim(admin, claimId, '归还')
    expect((await changes()).reduce((s, m) => s + m.delta!, 0)).toBe(0)
    expect((await availableLots(c, supplyId)).map((l) => l.qty)).toEqual([1, 2, 4])
    expect(
      await ledger(c, admin.user, {
        view: 'claims',
        q: purchase.batchNo,
        category: '维修工具',
        clock: 'processed',
        from: now + 1,
        until: now + 2,
        state: '已归还',
      }),
    ).toMatchObject({ total: 1, items: [{ decidedBy: admin.user.id, returnedQty: 5 }] })
    expect(
      (
        await ledger(c, admin.user, {
          view: 'movements',
          supplyId,
          from: now,
          until: now + 1,
          state: '入库',
        })
      ).total,
    ).toBe(1)
    expect((await ledger(c, admin.user, { view: 'receipts', q: purchase.referenceNo })).amount).toBe(
      8500,
    )
    await expect(ledger(c, admin.user, { view: 'claims', from: now, until: now })).rejects.toThrow()
    const order = await requestReplenishment(staff, supplyId, 5, '周末补足安全库存')
    const approval = { id: order.id, action: '批准', qty: 4 }
    await expect(decideReplenishment(staff, approval)).rejects.toThrow(/无权/)
    await decideReplenishment(admin, approval)
    const status = () => traceDetail(c, staff.user, 'replenishments', order.id)
    expect(await status()).toMatchObject({
      available: 7,
      row: { status: '待到货', approvedQty: 4, receivedQty: 0 },
    })
    const delivery = { ...purchase, batchNo: uid(), buyer: '采购员', purchasedOn: libraryDay(now) }
    await receive(admin, { supplyId }, 2, delivery, order.id)
    expect(await status()).toMatchObject({ available: 9, row: { status: '部分到货', receivedQty: 2 } })
    expect(JSON.stringify(await status())).not.toContain(purchase.supplier)
    await expect(
      receive(admin, { supplyId }, 3, { ...delivery, batchNo: uid() }, order.id),
    ).rejects.toThrow(/超过/)
    expect((await ledger(c, admin.user, { view: 'replenishments', q: delivery.batchNo })).total).toBe(1)
    await decideReplenishment(admin, { id: order.id, action: '终止', note: '供应商取消余单' })
    await expect(
      receive(admin, { supplyId }, 1, { ...delivery, batchNo: uid() }, order.id),
    ).rejects.toThrow(/关闭/)
    expect(await status()).toMatchObject({ available: 9, row: { status: '已终止', receivedQty: 2 } })
    const book = await intake(admin, {
      title: '追溯测试图书',
      isbn: uid(),
      publisher: '测试',
      author: '作者',
      summary: '测试',
      category: '内部珍藏',
      quantity: 2,
      allocated: 0,
      purchase,
    })
    await addCopies(admin, book.id, 1, { ...purchase, batchNo: uid() })
    const receipt = await traceDetail(c, admin.user, 'receipts', book.receiptId)
    expect(receipt.copies).toHaveLength(2)
    const byVendor = await ledger(c, admin.user, {
      view: 'receipts',
      supplierId: receipt.row.supplierId,
    })
    expect(byVendor.total).toBe(5)
    expect(byVendor.items.every((v) => v.supplier === purchase.supplier)).toBe(true)
    await expect(
      exec(c, 'UPDATE ls_copy SET receiptId=? WHERE id=?', [first.receiptId, receipt.copies![0].id]),
    ).rejects.toThrow(/foreign key/i)
    for (const view of ['loans', 'copies', 'movements'] as const) {
      const page = await ledger(c, admin.user, { view })
      expect(page.items).toHaveLength(Math.min(20, page.total))
    }
    const checkout = async (copyId: string) => {
      await exec(c, "UPDATE ls_copy SET status='待领取',reservedFor=? WHERE id=?", [
        reader.user.id,
        copyId,
      ])
      return (await borrow(reader, book.id, copyId)).id
    }
    const copyId = receipt.copies![0].id,
      id = await checkout(copyId)
    const find = () => traceDetail(c, admin.user, 'loans', id)
    const settle = (action: string, version: number, extra = {}) =>
      resolveLoss(admin, { id, action, version, note: '人工核实', ...extra }, () => storageLocation(c))
    await expect(reportLoss(other, id, '冒领')).rejects.toThrow()
    await reportLoss(reader, id, '已查找未果')
    await expect(reportLoss(reader, id, '重复')).rejects.toThrow()
    await settle('驳回', 1)
    await reportLoss(reader, id, '补充说明')
    await expect(settle('确认遗失', 1, { compensation: 1250, fine: 0 })).rejects.toThrow()
    await settle('确认遗失', 3, { compensation: 1250, fine: 100 })
    await expect(giveBack(reader, id)).rejects.toThrow()
    expect((await find()).row).toMatchObject({
      copyId,
      status: '已遗失',
      returned: null,
      receiptId: book.receiptId,
      copyStatus: '已注销',
      userId: reader.user.id,
    })
    expect(await one(c, 'SELECT activeCopy FROM ls_loan WHERE id=?', [id])).toMatchObject({
      activeCopy: null,
    })
    const student = (await personal(c, w, reader.user.id)).loans[0]
    expect(student).toMatchObject({ lossStatus: '待赔付', compensation: 1250, fine: 100 })
    expect(student).not.toHaveProperty('supplier')
    await expect(settle('登记结清', 4)).rejects.toThrow(/凭证/)
    const voucher = uid()
    await settle('登记结清', 4, { referenceNo: voucher })
    expect(
      await ledger(c, admin.user, { view: 'losses', q: voucher, source: 'human', state: '已结清' }),
    ).toMatchObject({ total: 1, items: [{ id }] })
    await expect(settle('找回入库', 5)).rejects.toThrow(/退款/)
    await settle('找回入库', 5, { referenceNo: uid() })
    expect((await find()).events.map((e) => e.action)).toEqual([
      '申报遗失',
      '驳回',
      '申报遗失',
      '确认遗失',
      '登记结清',
      '找回入库',
    ])
    expect((await find()).row).toMatchObject({
      status: '已归还',
      lossStatus: '已找回',
      copyStatus: '内部在库',
    })
    const second = await checkout(copyId)
    await reportLoss(admin, second, '读者来电')
    await giveBack(reader, second)
    expect((await traceDetail(c, admin.user, 'losses', second)).row).toMatchObject({
      status: '已找回',
      lostAt: null,
    })
    expect(await ledger(c, admin.user, { view: 'loans', copyId, state: '已归还' })).toMatchObject({
      total: 2,
    })
    expect((await traceDetail(c, admin.user, 'copies', copyId)).loanCount).toBe(2)
  } finally {
    await c.rollback()
    c.release()
  }
})
