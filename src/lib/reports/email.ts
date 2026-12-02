import { markdownToHtml } from './format'

// Owner email for the Monday report. `send` is injected (the route passes Resend); a failure never fails the report.
export type SendFn = (m: { from: string; to: string; subject: string; text: string; html: string }) => Promise<{ error?: unknown } | void>

export const REPORT_FROM = 'RoofingnearmeSTL <leads@roofingnearmestl.com>'

export function ownerEmail(env: Record<string, string | undefined> = process.env): string | null {
  const v = (env.OWNER_EMAIL ?? env.LEAD_TO_EMAIL ?? '').trim()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null
}

export async function sendReportEmail(args: { send: SendFn; to: string; weekStart: string; markdown: string }): Promise<boolean> {
  try {
    const res = await args.send({ from: REPORT_FROM, to: args.to, subject: `Monday report: week of ${args.weekStart}`, text: args.markdown, html: markdownToHtml(args.markdown) })
    return !(res && (res as { error?: unknown }).error)
  } catch {
    return false
  }
}
