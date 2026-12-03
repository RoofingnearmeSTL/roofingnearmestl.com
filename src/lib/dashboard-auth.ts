// Password check for the owner dashboard (HTTP Basic, any username). Only import: node:crypto.
import { createHash, timingSafeEqual } from 'node:crypto'

export const MIN_PASSWORD_LENGTH = 12
export const AUTH_REALM = 'RoofingnearmeSTL dashboard'

export type AuthResult = 'not_configured' | 'unauthorized' | 'ok'

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest()

export function checkBasicAuth(header: string | null | undefined, password: string | undefined): AuthResult {
  const expected = typeof password === 'string' ? password.trim() : ''
  if (expected.length < MIN_PASSWORD_LENGTH) return 'not_configured'
  if (typeof header !== 'string' || header.length === 0 || header.length > 1024) return 'unauthorized'
  const m = /^basic\s+([A-Za-z0-9+/]+=*)\s*$/i.exec(header)
  if (!m) return 'unauthorized'
  const b64 = m[1]
  const decoded = Buffer.from(b64, 'base64')
  if (decoded.toString('base64').replace(/=+$/, '') !== b64.replace(/=+$/, '')) return 'unauthorized'
  const text = decoded.toString('utf8')
  const colon = text.indexOf(':')
  if (colon < 0) return 'unauthorized'
  const given = text.slice(colon + 1)
  // Digests are always 32 bytes, so different lengths never throw and never leak length.
  return timingSafeEqual(digest(given), digest(expected)) ? 'ok' : 'unauthorized'
}

// ---- Roles (cockpit) ----------------------------------------------------------------------------------------------
// Two passwords: DASHBOARD_PASSWORD = owner, DASHBOARD_STAFF_PASSWORD = staff (limited role). The owner password must be
// configured or the whole dashboard is closed. A staff password that is short, unset, or identical to the owner one is
// ignored (the owner role always wins). Routes never trust the role header below on its own: they re-check the
// Authorization header with checkRole, so a matcher mistake cannot let a client choose its role.

export type DashboardRole = 'owner' | 'staff'
export const ROLE_HEADER = 'x-dashboard-role'

export type RoleResult = { result: AuthResult; role: DashboardRole | null }

export function checkRole(
  header: string | null | undefined,
  ownerPassword: string | undefined,
  staffPassword?: string | undefined,
): RoleResult {
  const owner = checkBasicAuth(header, ownerPassword)
  if (owner === 'not_configured') return { result: 'not_configured', role: null }
  // Evaluate both checks every time so timing does not reveal which password was configured.
  const ownerPw = typeof ownerPassword === 'string' ? ownerPassword.trim() : ''
  const staffPw = typeof staffPassword === 'string' ? staffPassword.trim() : ''
  const staff = staffPw.length >= MIN_PASSWORD_LENGTH && staffPw !== ownerPw ? checkBasicAuth(header, staffPw) : 'unauthorized'
  if (owner === 'ok') return { result: 'ok', role: 'owner' }
  if (staff === 'ok') return { result: 'ok', role: 'staff' }
  return { result: 'unauthorized', role: null }
}
