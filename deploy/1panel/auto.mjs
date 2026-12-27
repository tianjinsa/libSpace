import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// The CLI closes its pool. Only start listening after its separate process succeeds.
const setup = spawnSync(
  process.execPath,
  [fileURLToPath(new URL('./db.mjs', import.meta.url)), 'bootstrap'],
  { stdio: 'inherit' },
)
if (setup.error) throw setup.error
if (setup.status !== 0) {
  console.error('数据库检查或初始化未完成，服务未启动。请检查上方错误和数据库备份。')
  process.exit(setup.status || 1)
}
delete process.env.DEMO_PASSWORD
await import('./start.mjs')
