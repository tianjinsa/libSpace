import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { terminalInterval } from '../../../packages/shared'

let current: { code: string; issued: number; expires: number; seconds: number } | undefined
const passes = new Map<string, { session: string; expires: number }>()

export function issueCode(now = Date.now(), seconds: number = terminalInterval.default) {
  if (!current || current.expires <= now || current.issued > now || current.seconds !== seconds) {
    passes.clear()
    current = {
      code: String(randomInt(10000000, 100000000)),
      issued: now,
      expires: now + seconds * 1000,
      seconds,
    }
  }
  return current
}
function active(now: number, seconds: number = terminalInterval.default) {
  return current && current.issued <= now && current.expires > now && current.seconds === seconds
}
export function validCode(code: string, now: number, seconds?: number) {
  return (
    !!current &&
    active(now, seconds) &&
    /^\d{8}$/.test(code) &&
    timingSafeEqual(Buffer.from(current.code), Buffer.from(code))
  )
}

// The printed digits work for readers. Staff scans also carry a per-terminal
// proof. Uppercase hex keeps the entire payload in QR alphanumeric mode.
export function terminalCode(session: string, sessionEnd: number, now = Date.now(), seconds?: number) {
  const cycle = issueCode(now, seconds)
  const expires = Math.min(cycle.expires, sessionEnd)
  let proof = ''
  for (const [id, pass] of passes) {
    if (pass.expires <= now) passes.delete(id)
    else if (pass.session === session && pass.expires === expires) proof = id
  }
  if (!proof) {
    proof = randomBytes(16).toString('hex').toUpperCase()
    passes.set(proof, { session, expires })
  }
  return {
    code: cycle.code,
    at: now,
    expires,
    seconds: cycle.seconds,
    qr: 'LIBSPACE:' + cycle.code + ':' + proof,
  }
}
export function lockTerminal(session: string) {
  for (const [id, pass] of passes) if (pass.session === session) passes.delete(id)
  if (!passes.size) current = undefined
}
export function validPunchScan(proof: string, now: number, seconds?: number) {
  return active(now, seconds) && (passes.get(proof)?.expires ?? 0) > now
}
