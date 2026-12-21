// Optional Node preload for local resource measurements. No resident monitoring service is installed.
const fs = require('node:fs')
const path = require('node:path')
fs.mkdirSync('.tmp', { recursive: true })
const file = path.resolve('.tmp', 'profile-' + process.pid + '.csv')
fs.writeFileSync(file, 'time,seconds,rssMiB,heapMiB,cpuOneCorePct\n')
let before = process.cpuUsage(),
  time = process.hrtime.bigint()
function sample() {
  const now = process.hrtime.bigint(),
    cpu = process.cpuUsage(),
    delta = Number(now - time) / 1000
  const used = ((cpu.user - before.user + cpu.system - before.system) / delta) * 100
  const memory = process.memoryUsage()
  fs.appendFileSync(
    file,
    [
      Date.now(),
      process.uptime().toFixed(3),
      (memory.rss / 1048576).toFixed(2),
      (memory.heapUsed / 1048576).toFixed(2),
      used.toFixed(2),
    ].join(',') + '\n',
  )
  before = cpu
  time = now
}
function schedule() {
  setTimeout(
    () => {
      sample()
      schedule()
    },
    process.uptime() < 3 ? 100 : 500,
  ).unref()
}
schedule()
console.log('采样文件', file)
