import { execSync, execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  lstatSync,
} from 'node:fs'
import { join, basename, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
const version = JSON.parse(readFileSync('package.json', 'utf8')).version
assert.match(version, /^\d+\.\d+\.\d+$/)
const name = 'libspace-' + version + '-linux-x64'
for (const f of ['.tmp', 'dist']) mkdirSync(f, { recursive: true })
const base = mkdtempSync('.tmp/bundle-').replaceAll('\\', '/')
assert.match(base, /^\.tmp\/bundle-[a-zA-Z0-9]+$/)
const stage = base + '/' + name,
  dest = stage + '/apps/server'
const prod = base + '/runtime'
execSync(
  'pnpm --filter @libspace/server deploy ' +
    prod +
    ' --prod --ignore-scripts --os=linux --cpu=x64 --config.node-linker=hoisted',
  { stdio: 'inherit' },
)
for (const f of ['package.json', 'dist', 'node_modules']) {
  cpSync(prod + '/' + f, dest + '/' + f, {
    recursive: true,
    filter: (path) => {
      const item = basename(path)
      if (['.bin', '.pnpm', '.modules.yaml', '.pnpm-workspace-state-v1.json', '.git'].includes(item))
        return false
      assert(!lstatSync(path).isSymbolicLink(), '运行时不能包含外部符号链接')
      assert(!/^(\.env|.*\.(?:exe|node|pem|key))$/i.test(item), '运行时意外文件 ' + item)
      return true
    },
  })
}
for (const f of ['apps/web/dist', 'database/migrations', 'deploy'])
  cpSync(f, stage + '/' + f, { recursive: true })
if (existsSync('doc/部署.md')) cpSync('doc/部署.md', stage + '/DEPLOY.md')
const req = createRequire(resolve(dest, 'dist/index.js'))
for (const name of Object.keys(req('../package.json').dependencies)) {
  assert(req.resolve(name).startsWith(resolve(dest, 'node_modules')), '运行依赖缺失 ' + name)
}
const licenses = Object.values(
  JSON.parse(execSync('pnpm licenses list --prod --json', { encoding: 'utf8', maxBuffer: 5e6 })),
)
  .flat()
  .sort((a, b) => a.name.localeCompare(b.name))
const contents = [
  'LibSpace ' + version + ' | Third-party software notices',
  'The included license terms apply to their respective packages.',
]
const index = [
  '# 第三方依赖与许可',
  '',
  '项目使用系统字体、自绘 SVG 标志、程序生成的户型和家具。参考图只用于研究空间布局。所有地图图元均由本项目代码生成。',
  '',
  '下表由 pnpm 生产依赖清单生成，包含传递依赖。发布包内 THIRD_PARTY_NOTICES.txt 汇集各包自带的许可与声明。未随软件包提供许可正文的依赖单独标注，正式对外分发前请复核其上游文本。',
  '',
  '| 组件 | 版本 | 声明许可 | 随包文本 |',
  '|---|---|---|---|',
]
for (const pkg of licenses) {
  const texts = new Set()
  const missing = []
  for (const path of pkg.paths) {
    const files = readdirSync(path, { withFileTypes: true }).filter(
      (f) => f.isFile() && /^(licen[cs]e|notice|copying)(?:$|[-._ ])/i.test(f.name),
    )
    if (!files.length) missing.push(JSON.parse(readFileSync(join(path, 'package.json'), 'utf8')).version)
    for (const f of files) texts.add(readFileSync(join(path, f.name), 'utf8').trim())
  }
  index.push(
    '| ' +
      [
        pkg.name,
        pkg.versions.join(' / '),
        pkg.license,
        missing.length ? '未附正文 ' + missing.join(' / ') : '已收录',
      ].join(' | ') +
      ' |',
  )
  contents.push(
    '\n' + '-'.repeat(64),
    pkg.name + ' ' + pkg.versions.join(', ') + ' | ' + pkg.license,
    pkg.author || '',
    pkg.homepage || '',
    ...(missing.length
      ? [
          'No root license file was shipped for ' +
            missing.join(', ') +
            '. Refer to the upstream package.',
        ]
      : []),
    ...texts,
  )
}
writeFileSync('doc/第三方许可.md', index.join('\n') + '\n')
writeFileSync(stage + '/THIRD_PARTY_NOTICES.txt', contents.join('\n') + '\n')
const filename = name + '.tar.gz'
const out = 'dist/' + filename
execFileSync('tar', ['-czf', out, '-C', base, name])
const files = execFileSync('tar', ['-tzf', out], { encoding: 'utf8', maxBuffer: 16e6 })
  .split(/\r?\n/)
  .filter(Boolean)
assert(
  files.every((f) => f.startsWith(name + '/') && !/(^|\/)\.env(\.|$)|(^|\/)\.\.(\/|$)|\.pem$/.test(f)),
)
for (const f of [
  'apps/web/dist/index.html',
  'apps/server/dist/index.js',
  'apps/server/dist/cli.js',
  'database/migrations/006_expiry.sql',
  'deploy/libspace.service',
  'THIRD_PARTY_NOTICES.txt',
])
  assert(files.includes(name + '/' + f), f)
const archive = readFileSync(out)
const hash = createHash('sha256').update(archive).digest('hex')
writeFileSync(out + '.sha256', hash + '  ' + filename + '\n')
writeFileSync('.tmp/latest-bundle.txt', stage + '\n')
console.log(
  filename,
  (archive.length / 1048576).toFixed(2) + ' MiB',
  licenses.length + ' production packages',
  hash,
)
