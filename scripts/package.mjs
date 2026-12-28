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
const target = process.argv[2] ?? 'linux'
assert(['linux', '1panel', 'all'].includes(target), 'Expected linux, 1panel or all')
const targets = target === 'all' ? ['linux', '1panel'] : [target]
for (const f of ['.tmp', 'dist']) mkdirSync(f, { recursive: true })
const base = mkdtempSync('.tmp/bundle-').replaceAll('\\', '/')
assert.match(base, /^\.tmp\/bundle-[a-zA-Z0-9]+$/)
const prod = base + '/runtime'
execSync(
  'pnpm --filter @libspace/server deploy ' +
    prod +
    ' --prod --ignore-scripts --os=linux --cpu=x64 --config.node-linker=hoisted',
  { stdio: 'inherit' },
)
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
for (const kind of targets) {
  const panel = kind === '1panel'
  const name = panel ? 'libspace-' + version + '-1panel' : 'libspace-' + version + '-linux-x64'
  const stage = base + '/' + name
  const dest = stage + '/apps/server'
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
  for (const f of ['apps/web/dist', 'database/migrations'])
    cpSync(f, stage + '/' + f, { recursive: true })

  const req = createRequire(resolve(dest, 'dist/index.js'))
  for (const name of Object.keys(req('../package.json').dependencies)) {
    assert(req.resolve(name).startsWith(resolve(dest, 'node_modules')), '运行依赖缺失 ' + name)
  }
  for (const doc of ['README.md']) cpSync(doc, stage + '/' + doc)
  if (panel) {
    const template = 'deploy/1panel/'
    for (const file of ['auto.mjs', 'start.mjs', 'db.mjs', '.env.example', 'DEPLOY-1PANEL.md'])
      cpSync(template + file, stage + '/' + file)
    const manifest = JSON.parse(readFileSync(template + 'package.json', 'utf8'))
    writeFileSync(stage + '/package.json', JSON.stringify({ ...manifest, version }, null, 2) + '\n')
    cpSync(template + 'panel-web.mjs', dest + '/dist/panel-web.mjs')
    const entry = dest + '/dist/index.js'
    const compiled = readFileSync(entry, 'utf8')
    const anchor = 'register(app, publish);'
    assert.equal(
      compiled.split(anchor).length,
      2,
      'Cannot locate the API registration in the bundled server',
    )
    writeFileSync(
      entry,
      compiled.replace(anchor, anchor + "\nawait (await import('./panel-web.mjs')).mountWeb(app);"),
    )
  } else {
    mkdirSync(stage + '/deploy')
    for (const file of ['libspace.env.example', 'libspace.service', 'nginx.conf', 'start.sh'])
      cpSync('deploy/' + file, stage + '/deploy/' + file)
    if (existsSync('doc/部署.md')) cpSync('doc/部署.md', stage + '/DEPLOY.md')
  }
  writeFileSync(stage + '/THIRD_PARTY_NOTICES.txt', contents.join('\n') + '\n')
  const filename = name + '.tar.gz'
  const out = 'dist/' + filename
  execFileSync('tar', ['-czf', out, '-C', base, name])
  const files = execFileSync('tar', ['-tzf', out], { encoding: 'utf8', maxBuffer: 16e6 })
    .split(/\r?\n/)
    .filter(Boolean)
  assert(
    files.every(
      (f) =>
        f.startsWith(name + '/') &&
        !/(^|\/)\.env(?:$|\.(?!example$))|(^|\/)\.\.(\/|$)|\.(?:pem|key)$/.test(f),
    ),
  )
  for (const f of [
    'apps/web/dist/index.html',
    'apps/server/dist/index.js',
    'apps/server/dist/cli.js',
    'apps/server/node_modules/mysql2/package.json',
    'apps/server/node_modules/fastify/package.json',
    'database/migrations/016_attendance_posts.sql',
    'database/migrations/017_book_flow.sql',
    'database/migrations/018_attendance_review.sql',
    'THIRD_PARTY_NOTICES.txt',
    ...(panel
      ? [
          'package.json',
          'auto.mjs',
          'db.mjs',
          'start.mjs',
          '.env.example',
          'apps/server/dist/panel-web.mjs',
        ]
      : ['deploy/libspace.service']),
  ])
    assert(files.includes(name + '/' + f), f)
  const archive = readFileSync(out)
  const hash = createHash('sha256').update(archive).digest('hex')
  writeFileSync(out + '.sha256', hash + '  ' + filename + '\n')
  writeFileSync(panel ? '.tmp/latest-1panel-bundle.txt' : '.tmp/latest-bundle.txt', stage + '\n')
  console.log(
    filename,
    (archive.length / 1048576).toFixed(2) + ' MiB',
    licenses.length + ' production packages',
    hash,
  )
}
