// Builds the text of automatic posts and runs the content lint on every one. A post with lint errors is saved as
// 'blocked' (never posted). Pure: no I/O. Nothing here invents a fact: it uses the project's own title, description and
// service plus fixed wording. Posts link only to roofingnearmestl.com (the lint allows no other host).
import { lintContent, type LintState } from '../content-lint'
import type { SocialChannel } from '../data-store/automation-types'
import { tipForWeek, weekStart } from './tips'

export const SITE = 'https://www.roofingnearmestl.com'

export type ProjectForPost = {
  slug: string
  title: string
  state: LintState
  service: string
  summary: string
  photos: { src: string; caption: string; stage: string }[]
}
export type Composed = { channel: SocialChannel; body: string; media: { url: string }[]; source_ref: string; lint_errors: string[] }

const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, '')}…`)

export function composeProjectPost(p: ProjectForPost, channel: SocialChannel): Composed {
  const cover = p.photos.find((x) => x.stage === 'After') ?? p.photos[0]
  const where = p.state === 'METRO' ? 'St. Louis Metro' : p.state === 'MO' ? 'Missouri' : 'Illinois'
  const lines = [
    p.title,
    `${p.service} · ${where}`,
    p.summary ? clip(p.summary, 500) : '',
    "Real photos from one of our own jobs, shared with the homeowner's OK.",
    channel === 'instagram' ? 'See the whole project and request a free inspection at www.roofingnearmestl.com/our-work (link in bio).' : `See the whole project: ${SITE}/projects/${p.slug}\nRequest a free inspection: ${SITE}/free-inspection`,
  ].filter(Boolean)
  const body = lines.join('\n\n')
  const media = cover ? [{ url: `${SITE}${cover.src}` }] : []
  const lint = lintContent(body, { state: p.state })
  const errors = [...lint.errors]
  if (channel === 'instagram' && media.length === 0) errors.push('no_image (Instagram posts need a photo)')
  return { channel, body, media, source_ref: `project:${p.slug}`, lint_errors: errors }
}

/** The weekly tip for Facebook and Google Business Profile (Instagram needs an image, so no tip there). */
export function composeTipPost(now: Date, channel: SocialChannel): Composed {
  const tip = tipForWeek(now)
  const body = `${tip.text}\n\nQuestions about your home's exterior? ${SITE}/free-inspection`
  const lint = lintContent(body, { state: tip.state })
  return { channel, body, media: [], source_ref: `tip:${weekStart(now)}`, lint_errors: lint.errors }
}
