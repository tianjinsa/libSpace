import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto'
import { promisify } from 'node:util'
const derive = promisify(scrypt)
export const token = () => randomBytes(32).toString('base64url')
export const digest = (s: string) => createHash('sha256').update(s).digest('hex')
export async function password(value: string, salt = token()) {
  const key = (await derive(value, salt, 64)) as Buffer
  return salt + '.' + key.toString('hex')
}
export async function verify(value: string, stored: string) {
  const candidate = await password(value, stored.split('.')[0])
  return (
    candidate.length === stored.length && timingSafeEqual(Buffer.from(candidate), Buffer.from(stored))
  )
}
