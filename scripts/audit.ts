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
    借阅和副本状态不一致:
      "SELECT COUNT(*) n FROM ls_copy c LEFT JOIN ls_loan l ON l.activeCopy=c.id WHERE (c.status='已借出')<>(l.id IS NOT NULL)",
    在架副本超过分配格数:
      "SELECT COUNT(*) n FROM (SELECT b.id FROM ls_book b JOIN ls_copy c ON c.bookId=b.id WHERE c.status='公开在架' GROUP BY b.id HAVING COUNT(*)>MAX(b.allocated)) a",
    上架或补货副本关联错误:
      "SELECT COUNT(*) n FROM ls_copy c LEFT JOIN ls_task t ON t.id=c.shelvingTask WHERE (c.status='待上架' AND t.id IS NULL) OR (t.id IS NOT NULL AND (t.status IN ('已取消','已完成') OR t.bookId<>c.bookId OR c.reservedFor IS NOT NULL OR (t.kind='补货' AND c.status<>'内部在库') OR (t.kind='上架' AND c.status<>'待上架')))",
    备品库存负数: 'SELECT COUNT(*) n FROM ls_supply WHERE qty<0',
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
