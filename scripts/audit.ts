// One consistent read-only snapshot. Never correct existing records implicitly.
import { db, rows, one, world } from '../apps/server/src/db'
import { validateAllocation } from '../packages/algorithms'
import { scopes, byId } from '../packages/spatial'
import type { ShelfAllocation } from '../packages/shared'
const c = await db.getConnection()
try {
  await c.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY')
  const w = await world(c)
  const check: Record<string, string> = {
    有效预约重叠:
      "SELECT COUNT(*) n FROM ls_booking a JOIN ls_booking b ON a.id<b.id AND a.starts<b.ends AND a.ends>b.starts AND (a.target=b.target OR a.userId=b.userId) WHERE a.status IN ('已预约','已签到') AND b.status IN ('已预约','已签到')",
    同一馆员并行执行多单:
      "SELECT COUNT(*) n FROM (SELECT assignee FROM ls_task WHERE status='执行中' GROUP BY assignee HAVING COUNT(*)>1) a",
    下班审核与班次不符: `SELECT COUNT(*) n FROM ls_shift s LEFT JOIN ls_clock_out_review e ON e.shiftId=s.id
      LEFT JOIN ls_user u ON u.id=e.reviewer
      WHERE (s.lateGraceMinutes IS NOT NULL AND s.ended<s.planned AND e.shiftId IS NULL)
        OR (e.shiftId IS NOT NULL AND (s.ended IS NULL OR s.outScanned IS NULL OR s.outScanned<>0
            OR s.reason NOT IN ('打卡下班','延时下班') OR (e.kind='早退')<>(s.ended<s.planned)))
        OR (e.reviewer IS NOT NULL AND (u.role<>'admin' OR e.reviewedAt<s.ended))`,
    借阅和副本状态不一致:
      "SELECT COUNT(*) n FROM ls_copy c LEFT JOIN ls_loan l ON l.activeCopy=c.id WHERE (c.status='已借出')<>(l.id IS NOT NULL)",
    在架副本超过分配格数:
      "SELECT COUNT(*) n FROM (SELECT b.id FROM ls_book b JOIN ls_copy c ON c.bookId=b.id WHERE c.status='公开在架' GROUP BY b.id HAVING COUNT(*)>MAX(b.allocated)) a",
    上架或补货副本关联错误:
      "SELECT COUNT(*) n FROM ls_copy c LEFT JOIN ls_task t ON t.id=c.shelvingTask WHERE (c.status='待上架' AND t.id IS NULL) OR (t.id IS NOT NULL AND (t.status IN ('已取消','已完成') OR t.bookId<>c.bookId OR c.reservedFor IS NOT NULL OR (t.kind='补货' AND c.status<>'内部在库') OR (t.kind='上架' AND c.status<>'待上架')))",
    馆藏流转与副本状态不符: `SELECT COUNT(*) n FROM ls_book_flow f JOIN ls_book b ON b.id=f.bookId
      LEFT JOIN ls_task t ON t.id=f.taskId LEFT JOIN ls_receipt p ON p.id=f.receiptId
      WHERE (f.stage='待到货' AND (b.allocated<>f.planned OR EXISTS(SELECT 1 FROM ls_copy WHERE bookId=f.bookId)))
      OR (f.stage IN ('待到货','待上架','待下架') AND NOT(b.shelf<=>f.shelf))
      OR (f.stage IN ('待上架','待下架') AND (t.id IS NULL OR t.status IN ('已完成','已取消') OR t.bookId<>f.bookId
         OR t.planned<>(SELECT COUNT(*) FROM ls_copy WHERE shelvingTask=f.taskId)))
      OR (f.receiptId IS NOT NULL AND (p.qty<>t.planned OR p.bookId<>f.bookId))
      OR (f.stage='已撤藏' AND (b.shelf IS NOT NULL OR EXISTS(SELECT 1 FROM ls_copy WHERE bookId=f.bookId
        AND (status NOT IN ('内部在库','已注销') OR reservedFor IS NOT NULL OR shelvingTask IS NOT NULL))))`,
    备品库存负数: 'SELECT COUNT(*) n FROM ls_supply WHERE qty<0',
    补库审批与到货不符: `SELECT COUNT(*) n FROM ls_replenishment a LEFT JOIN
     (SELECT requisitionId, SUM(qty) received FROM ls_receipt WHERE requisitionId IS NOT NULL GROUP BY requisitionId) p ON p.requisitionId=a.id
     WHERE COALESCE(p.received,0)>COALESCE(a.approvedQty,0)
       OR (a.status='待到货' AND p.received IS NOT NULL) OR (a.status='已入库' AND COALESCE(p.received,0)<>a.approvedQty)
       OR (a.status='部分到货' AND (p.received IS NULL OR p.received>=a.approvedQty))
       OR EXISTS(SELECT id FROM ls_receipt r WHERE r.requisitionId=a.id AND r.supplyId<>a.supplyId)`,
    备品批次结余异常: `SELECT COUNT(*) n FROM ls_receipt p WHERE p.supplyId IS NOT NULL AND
      (p.remaining<>(SELECT COALESCE(SUM(delta),0) FROM ls_movement WHERE receiptId=p.id)
       OR EXISTS(SELECT 1 FROM ls_movement m WHERE m.receiptId=p.id AND m.supplyId<>p.supplyId))`,
    备品批次超过可用库存: `SELECT COUNT(*) n FROM ls_supply s WHERE s.qty<(SELECT COALESCE(SUM(remaining),0) FROM ls_receipt p WHERE p.supplyId=s.id)`,
    备品申请出退库异常: `SELECT COUNT(*) n FROM ls_claim a WHERE a.automatic IS NOT NULL AND
     (SELECT COALESCE(SUM(delta),0) FROM ls_movement m WHERE m.claimId=a.id)<>IF(a.status IN ('已领用','已消耗'),a.returnedQty-a.qty,0)`,
    图书入库批次数量异常: `SELECT COUNT(*) n FROM ls_receipt p WHERE p.bookId IS NOT NULL AND
      p.qty<>(SELECT COUNT(*) FROM ls_copy c WHERE c.receiptId=p.id AND c.bookId=p.bookId)`,
    遗失借阅状态异常: `SELECT COUNT(*) n FROM ls_loan l JOIN ls_copy cp ON cp.id=l.copyId LEFT JOIN ls_loss x ON x.loanId=l.id
      WHERE (l.lostAt IS NOT NULL AND l.returned IS NULL AND (cp.status<>'已注销' OR x.loanId IS NULL OR x.status NOT IN ('待赔付','已免赔','已结清')))
      OR (x.status='待核实' AND l.activeCopy IS NULL) OR (x.status='已找回' AND l.returned IS NULL)
      OR (x.status IN ('待赔付','已结清','已免赔') AND (l.lostAt IS NULL OR l.returned IS NOT NULL))`,
    人工任务误派虚拟人员:
      "SELECT COUNT(*) n FROM ls_task t JOIN ls_user u ON u.id=t.assignee WHERE t.simulated=0 AND u.bot=1 AND t.status NOT IN ('已取消','已完成')",
    在架位置异常:
      "SELECT COUNT(*) n FROM ls_copy c JOIN ls_book b ON b.id=c.bookId WHERE c.status='公开在架' AND NOT(c.location<=>b.shelf)",
  }
  const failures: Record<string, number> = {}
  for (const [key, sql] of Object.entries(check)) failures[key] = (await one<{ n: number }>(c, sql)).n
  const locations = await rows<{ target: string }>(
    c,
    "SELECT target FROM ls_booking WHERE status IN ('已预约','已签到') UNION SELECT target FROM ls_task WHERE status NOT IN ('已完成','已取消') UNION SELECT target FROM ls_issue WHERE status<>'已解决' UNION SELECT target FROM ls_closed",
  )
  failures['有效业务引用失效空间'] = locations.filter(
    (p) => !scopes.includes(p.target) && !byId.has(p.target),
  ).length
  const books = await rows<ShelfAllocation>(
    c,
    'SELECT id,shelf,tier,span,allocated FROM ls_book WHERE shelf IS NOT NULL',
  )
  const seen: ShelfAllocation[] = []
  failures['书架分层分配异常'] = books.filter((b) => {
    const ok = validateAllocation(seen, b)
    seen.push(b)
    return !ok
  }).length
  console.log('数据版本', w.revision, '仿真', w.simulation.running ? '运行中' : '已暂停')
  console.table(failures)
  console.log(
    await one(
      c,
      `SELECT (SELECT COUNT(*) FROM ls_book) AS titles,(SELECT COUNT(*) FROM ls_copy) AS copies,
 (SELECT COUNT(*) FROM ls_task t JOIN ls_user u ON t.assignee=u.id WHERE t.status='待接收' AND t.simulated=1 AND u.bot=0) AS humanSimQueue,
 (SELECT COUNT(*) FROM (SELECT b.id FROM ls_copy c JOIN ls_book b ON b.id=c.bookId GROUP BY b.id HAVING SUM(c.status IN ('公开在架','待上架') OR c.shelvingTask IS NOT NULL)>MAX(b.allocated)) a) AS plannedOverCapacity`,
    ),
  )
  if (Object.values(failures).some(Boolean)) process.exitCode = 1
} finally {
  await c.rollback()
  c.release()
  await db.end()
}
