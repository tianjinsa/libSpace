// Supply a public CA for a local Docker MySQL instance without copying any server keys.
import { execFileSync } from 'node:child_process'
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes, X509Certificate } from 'node:crypto'
const container = process.env.MYSQL_CONTAINER || 'mysql-dev'
if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(container)) throw new Error('请检查 MYSQL_CONTAINER')
mkdirSync('data', { recursive: true })
const ca = 'data/mysql-dev-ca.pem'
if (!existsSync(ca)) {
  const certificate = execFileSync('docker', ['exec', container, 'cat', '/var/lib/mysql/ca.pem'])
  if (!new X509Certificate(certificate).ca) throw new Error('无效的 MySQL CA')
  writeFileSync(ca, certificate, { flag: 'wx' })
  console.log('已保存本地 MySQL 的公开 CA 证书')
} else console.log('保留已有本地 CA')
if (!existsSync('.env')) {
  const secret = () => randomBytes(18).toString('base64url')
  const template = readFileSync('.env.example', 'utf8')
    .replace(/^DEMO_PASSWORD=.*$/m, 'DEMO_PASSWORD=' + secret())
    .replace(/^KIOSK_PIN=.*$/m, 'KIOSK_PIN=' + secret())
  writeFileSync('.env', template, { flag: 'wx', mode: 0o600 })
  console.log('已生成演示账号密码与终端授权码。请在 .env 中填入本地 DB_PASSWORD 后运行 pnpm db:seed。')
} else console.log('保留已有 .env，不修改凭证')
