import { readdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { db, exec, rows, one, insert, transaction, ensure, notice } from './db'
import { password, digest } from './security'
import { catalogue } from '../../../database/seeds/catalogue'
import { initialLifts, readerLimit, readerPresets } from '../../../packages/shared'
import { pad } from '../../../packages/spatial'

const base = fileURLToPath(new URL('../../../database/migrations/', import.meta.url))
async function migrate(c: import('./db').Conn) {
  const files = (await readdir(base)).filter((f) => f.endsWith('.sql')).sort()
  ensure(files.length, '部署包缺少迁移脚本')
  const scripts = await Promise.all(
    files.map(async (file) => {
      const sql = (await readFile(resolve(base, file), 'utf8')).replaceAll('\r\n', '\n')
      return { file, sql, checksum: digest(sql) }
    }),
  )
  const tables = await rows<{ name: string }>(
    c,
    "SELECT table_name AS name FROM information_schema.tables WHERE table_schema=DATABASE() AND LEFT(table_name,3)='ls_'",
  )
  const existing = tables.some((t) => t.name !== 'ls_migration')
  const applied = tables.some((t) => t.name === 'ls_migration')
    ? await rows<{ id: string; checksum: string }>(c, 'SELECT id,checksum FROM ls_migration ORDER BY id')
    : []
  ensure(!existing || applied.length, '发现已有业务表但缺少迁移记录，请核对备份，自动升级已停止')
  // Preflight the entire applied prefix before the first MySQL DDL (implicit commit).
  for (const [i, r] of applied.entries()) {
    ensure(scripts[i]?.file === r.id, '数据库版本高于部署包或迁移顺序不一致，请核对 ' + r.id)
    ensure(scripts[i].checksum === r.checksum, '已应用迁移被修改 ' + r.id)
  }
  if (!applied.length)
    await exec(
      c,
      'CREATE TABLE IF NOT EXISTS ls_migration (id VARCHAR(120) PRIMARY KEY, checksum CHAR(64) NOT NULL, applied BIGINT NOT NULL) ENGINE=InnoDB',
    )
  for (const { file, sql, checksum } of scripts.slice(applied.length)) {
    try {
      for (const stmt of sql.split(/;\s*(?:\n|$)/)) if (stmt.trim()) await exec(c, stmt)
      await insert(c, 'migration', { id: file, checksum, applied: Date.now() })
      console.log('迁移成功', file)
    } catch (error) {
      throw new Error('迁移失败 ' + file + '，部分 DDL 可能已经生效，请核对实际表结构或恢复备份', {
        cause: error,
      })
    }
  }
  console.log('数据库版本', files.at(-1), '本次应用', files.length - applied.length, '项')
}
async function seed(reset: boolean) {
  const secret = process.env.DEMO_PASSWORD
  ensure(secret && secret.length >= 10, '请设置至少 10 位的 DEMO_PASSWORD')
  if (reset)
    ensure(
      process.env.NODE_ENV !== 'production' &&
        ['localhost', '127.0.0.1'].includes(process.env.DB_HOST!) &&
        process.argv.includes('--confirm-local-demo'),
      '仅允许通过 --confirm-local-demo 重置本地演示库',
    )
  await transaction(async (c) => {
    if (reset)
      for (const name of [
        'book_flow',
        'clock_out_review',
        'schedule_change',
        'schedule',
        'shift',
        'machine_pass',
        'loss_event',
        'loss',
        'copy_event',
        'movement',
        'claim',
        'photo',
        'history',
        'task',
        'issue',
        'loan',
        'copy',
        'receipt',
        'supplier',
        'replenishment',
        'supply',
        'book',
        'penalty',
        'booking',
        'notice',
        'closed',
        'action',
        'session',
        'user',
        'world',
      ])
        await exec(c, 'DELETE FROM ??', ['ls_' + name])
    if (reset)
      await exec(
        c,
        'UPDATE ls_shift_default SET startMinute=480,endMinute=1320,lateGraceMinutes=DEFAULT,earlyStartMinute=DEFAULT,requirePunchScan=DEFAULT WHERE id=1',
      )
    async function addReaders() {
      const ids = new Set(
        (await rows<{ id: string }>(c, "SELECT id FROM ls_user WHERE id LIKE 'sim%'")).map((u) => u.id),
      )
      const batch = Array.from({ length: readerLimit }, (_, i) => [
        'sim' + pad(i + 1, 3),
        '模拟读者 ' + (i + 1),
        'student',
        1,
      ]).filter(([id]) => !ids.has(String(id)))
      for (let i = 0; i < batch.length; i += 500)
        await exec(c, 'INSERT INTO ls_user (id,name,role,bot) VALUES ?', [batch.slice(i, i + 500)])
      if (batch.length) console.log('补充仿真学生', batch.length)
    }
    if (await one(c, 'SELECT id FROM ls_world WHERE id=1 FOR UPDATE')) {
      await addReaders()
      const { books, copies, expansionStart } = catalogue()
      const present = await rows<{ id: string; shelf: string | null }>(c, 'SELECT id,shelf FROM ls_book')
      const used = new Set(present.map((r) => r.id))
      const occupied = new Set(present.map((r) => r.shelf))
      const extra = books.slice(expansionStart).filter((b) => !used.has(b.id) && !occupied.has(b.shelf))
      if (extra.length) {
        const added = new Set(extra.map((b) => b.id))
        const more = copies.filter((row) => added.has(row[1]!))
        await exec(c, 'INSERT INTO ls_book (??) VALUES ?', [
          Object.keys(extra[0]),
          extra.map((b) => Object.values(b)),
        ])
        for (let i = 0; i < more.length; i += 600)
          await exec(c, 'INSERT INTO ls_copy (id,bookId,status,location) VALUES ?', [
            more.slice(i, i + 600),
          ])
        await exec(c, 'UPDATE ls_world SET revision=revision+1 WHERE id=1')
        console.log('补充未使用的扩建书架', extra.length, '种', more.length, '册')
      }
      console.log('保留现有业务记录')
      return
    }
    await insert(c, 'world', {
      id: 1,
      policy: JSON.stringify({ period: 30, threshold: 3, warning: 2, banDays: 7 }),
      simulation: JSON.stringify({
        running: false,
        mode: '普通工作日',
        speed: 1,
        events: 0,
        seed: 2026,
        population: readerPresets.普通工作日.pool,
      }),
      lift: JSON.stringify(initialLifts()),
      heartbeat: Date.now(),
    })
    for (const [id, name, role, skills, workPost] of [
      ['admin', '运营主管', 'admin', ''],
      ['student', '林同学', 'student', ''],
      ['student2', '陈同学', 'student', ''],
      ['staff', '周师傅', 'staff', '维修,巡检', '设施维修'],
      ['librarian', '许老师', 'staff', '图书,巡检', '图书管理'],
      ['cleaner', '赵师傅', 'staff', '保洁,巡检', '环境保洁'],
    ]) {
      await insert(c, 'user', {
        id,
        name,
        role,
        skills,
        workPost: workPost ?? null,
        duty: role === 'staff' ? '下班' : '空闲',
        passhash: await password(secret),
      })
    }
    await exec(c, 'INSERT INTO ls_user (id,name,role,bot,skills,duty) VALUES ?', [
      [
        ...Array.from({ length: 4 }, (_, i) => [
          'worker' + i,
          '仿真馆员 ' + (i + 1),
          'staff',
          1,
          '图书,维修,巡检,保洁',
          '空闲',
        ]),
      ],
    ])
    await addReaders()
    const { books, copies } = catalogue()
    await exec(c, 'INSERT INTO ls_book (??) VALUES ?', [
      Object.keys(books[0]),
      books.map((b) => Object.values(b)),
    ])
    for (let i = 0; i < copies.length; i += 600)
      await exec(c, 'INSERT INTO ls_copy (id,bookId,status,location) VALUES ?', [
        copies.slice(i, i + 600),
      ])
    const supplies = [
      '座椅脚垫',
      '电源模块',
      '灯管',
      '网线',
      '投影遥控器',
      '清洁剂',
      '修补胶带',
      '工具套件',
    ]
    await exec(c, 'INSERT INTO ls_supply (id,name,category,qty,warn,location) VALUES ?', [
      supplies.map((name, i) => [
        'S' + pad(i + 1),
        name,
        [
          '家具备件',
          '电气备件',
          '照明配件',
          '网络配件',
          '多媒体配件',
          '保洁耗材',
          '图书整理耗材',
          '维修工具',
        ][i],
        i === 4 ? 2 : 24,
        5,
        'B01-WH' + pad((i % 5) + 1, 3),
      ]),
    ])
    await notice(c, null, '欢迎来到智阅空间。预约后，请在一层公共服务终端扫码签到。')
    console.log('已生成', books.length, '种图书、', copies.length, '册副本，演示账号及备品已就绪')
  })
}
try {
  const command = process.argv[2]
  ensure(
    ['migrate', 'seed', 'reset', 'bootstrap'].includes(command),
    '请指定 migrate、seed、reset 或 bootstrap',
  )
  const c = await db.getConnection()
  const key = 'libspace:' + digest(process.env.DB_NAME!).slice(0, 48)
  try {
    const lock = await one<{ ok: number }>(c, 'SELECT GET_LOCK(?,60) ok', [key])
    ensure(lock?.ok === 1, '无法取得数据库迁移锁，请核对是否有其他实例正在升级')
    try {
      await migrate(c)
      if (command === 'bootstrap') {
        if (!(await one(c, 'SELECT id FROM ls_world WHERE id=1'))) {
          for (const table of ['user', 'book', 'supply', 'task', 'loan', 'booking']) {
            ensure(
              !(await one(c, 'SELECT 1 FROM ?? LIMIT 1', ['ls_' + table])),
              '数据库已有业务数据但缺失全局配置，已停止自动初始化',
            )
          }
          console.log('空库首次初始化')
          await seed(false)
        } else console.log('已有业务数据，跳过演示初始化')
      } else if (command !== 'migrate') await seed(command === 'reset')
    } finally {
      await exec(c, 'SELECT RELEASE_LOCK(?)', [key])
    }
  } finally {
    c.release()
  }
  const [r] = await rows(db, 'SELECT DATABASE() AS db, VERSION() AS version')
  console.log(r)
} finally {
  await db.end()
}
