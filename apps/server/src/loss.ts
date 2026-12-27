import type { Context } from './context'
import { change } from './context'
import { ensure, exec, insert, one, notice } from './db'
import { money } from '../../../packages/shared/trace'

type LoanInfo = {
  id: string
  copyId: string
  userId: string
  title: string
  returned: number | null
  lostAt: number | null
  copyState: string
  status: string | null
  version: number
  compensation: number | null
  fine: number | null
}
async function find(ctx: Context, id: string) {
  const row = await one<LoanInfo>(
    ctx.c,
    `SELECT l.id,l.copyId,l.userId,l.returned,l.lostAt,b.title,c.status copyState,x.status,x.version,x.compensation,x.fine
 FROM ls_loan l JOIN ls_copy c ON c.id=l.copyId JOIN ls_book b ON b.id=c.bookId LEFT JOIN ls_loss x ON x.loanId=l.id
 WHERE l.id=? FOR UPDATE`,
    [id],
  )
  ensure(row && (ctx.user.role === 'admin' || row.userId === ctx.user.id), '未找到可处理的借阅', 404)
  return row
}
async function record(
  ctx: Context,
  loan: LoanInfo,
  action: string,
  status: string,
  note: string,
  compensation: number | null,
  fine: number | null,
  referenceNo = '',
) {
  const { c, user, now } = ctx
  await insert(c, 'loss_event', {
    loanId: loan.id,
    actor: user.id,
    action,
    created: now,
    note,
    compensation,
    fine,
    referenceNo,
  })
  const message =
    '《' +
    loan.title +
    '》遗失处理 · ' +
    status +
    (status === '待赔付' ? ' · 应赔 ' + money((compensation || 0) + (fine || 0)) : '')
  await notice(c, loan.userId, message)
  if (user.role === 'student') await notice(c, 'admin', message + ' · ' + loan.copyId)
  change(ctx, 'books', 'news', 'trace')
}

export async function reportLoss(ctx: Context, id: string, reason: string) {
  const { c, user, now } = ctx
  const l = await find(ctx, id)
  const note = reason.trim()
  ensure(note, '请说明遗失经过', 400)
  ensure(!l.returned && !l.lostAt && l.copyState === '已借出', '借阅已结束')
  ensure(!l.status || l.status === '已驳回', '该借阅已登记遗失，请勿重复提交')
  const patch = { status: '待核实', reporter: user.id, created: now, handler: user.id, changed: now }
  if (l.status) await exec(c, 'UPDATE ls_loss SET ?,version=version+1 WHERE loanId=?', [patch, id])
  else await insert(c, 'loss', { loanId: id, ...patch })
  await record(ctx, l, '申报遗失', '待核实', note, null, null)
}

type Resolution = {
  id: string
  version: number
  action: string
  note: string
  compensation?: number
  fine?: number
  referenceNo?: string
}
export async function resolveLoss(ctx: Context, input: Resolution, storage: () => Promise<string>) {
  const { c, user, now } = ctx
  ensure(user.role === 'admin', '仅主管可核实遗失', 403)
  const { id, action, version } = input,
    note = input.note.trim(),
    reference = input.referenceNo?.trim() || ''
  const l = await find(ctx, id)
  ensure(l.status && l.version === version, '处理记录已变化，请重新核对')
  ensure(note, '请填写处理依据', 400)
  let status: string,
    compensation = l.compensation,
    fine = l.fine
  if (action === '确认遗失' || action === '驳回') {
    ensure(
      l.status === '待核实' && !l.returned && !l.lostAt && l.copyState === '已借出',
      '请核对借阅及副本状态',
    )
    if (action === '确认遗失') {
      ensure(input.compensation != null && input.fine != null, '请明确赔偿和罚款金额，免收请填 0', 400)
      compensation = input.compensation
      fine = input.fine
      status = compensation + fine > 0 ? '待赔付' : '已免赔'
      await exec(c, "UPDATE ls_copy SET status='已注销',location=NULL,version=version+1 WHERE id=?", [
        l.copyId,
      ])
      await exec(c, 'UPDATE ls_loan SET lostAt=? WHERE id=?', [now, id])
    } else status = '已驳回'
  } else if (action === '找回入库') {
    ensure(
      ['待赔付', '已免赔', '已结清'].includes(l.status) &&
        l.lostAt &&
        !l.returned &&
        l.copyState === '已注销',
      '该副本不满足找回入库条件',
    )
    if (l.status === '已结清') ensure(reference, '请核对线下退款并登记凭证号', 400)
    await exec(c, "UPDATE ls_copy SET status='内部在库',location=?,version=version+1 WHERE id=?", [
      await storage(),
      l.copyId,
    ])
    await exec(c, 'UPDATE ls_loan SET returned=? WHERE id=?', [now, id])
    status = '已找回'
  } else {
    ensure(l.status === '待赔付' && ['登记结清', '免赔'].includes(action), '这笔遗失记录已处理')
    if (action === '登记结清') ensure(reference, '需要线下收款凭证号', 400)
    status = action === '登记结清' ? '已结清' : '已免赔'
  }
  await exec(c, 'UPDATE ls_loss SET ?,version=version+1 WHERE loanId=? AND version=?', [
    { status, changed: now, handler: user.id, compensation, fine },
    id,
    version,
  ])
  await record(ctx, l, action, status, note, compensation, fine, reference)
}

// A pending report does not prevent a real return. Close both in one transaction.
export async function closeReportOnReturn(ctx: Context, id: string) {
  if (!(await one(ctx.c, "SELECT loanId FROM ls_loss WHERE loanId=? AND status='待核实'", [id]))) return
  const l = await find(ctx, id)
  await exec(
    ctx.c,
    "UPDATE ls_loss SET status='已找回',changed=?,handler=?,version=version+1 WHERE loanId=?",
    [ctx.now, ctx.user.id, id],
  )
  await record(ctx, l, '自助归还', '已找回', '核实前已找回原书并归还，终止遗失处理', null, null)
}
