import type { SupabaseClient } from '@supabase/supabase-js'
import { MissingTableError } from '../data-store/errors'
import { listAutoshipRuns } from '../data-store/autoship-store'
import { listFacts } from '../data-store/facts-store'
import { listMetrics } from '../data-store/metrics-store'
import { listQueue } from '../data-store/queue-store'
import { latestReport } from '../data-store/reports-store'
import { listSocialPosts } from '../data-store/social-store'
import type { AutoshipRunRow, QueueRow, SiteFactRow, SocialPostRow, WeeklyReportRow } from '../data-store/automation-types'
import { type Department, getDepartment } from './departments'
import { buildInbox, type Inbox } from './inbox'
import { listLeadCards, type LeadCard } from './leads'
import { buildRankings, type RankingRow } from './rankings'
import { LOCAL_FALCON_SOURCES } from '../connectors/sources'

// Loads everything the cockpit home shows. Each part loads on its own, so one missing table or one failed query only
// blanks that section ("not set up yet") instead of the whole page. Only fixed error words leave this module.

export type Part<T> = { state: 'ok'; data: T } | { state: 'not_set_up' } | { state: 'error' }

async function part<T>(fn: () => Promise<T>): Promise<Part<T>> {
  try {
    return { state: 'ok', data: await fn() }
  } catch (e) {
    return e instanceof MissingTableError ? { state: 'not_set_up' } : { state: 'error' }
  }
}

export type Cockpit = {
  department: Department
  inbox: Part<Inbox>
  report: Part<WeeklyReportRow | null>
  rankings: Part<RankingRow[]>
  leads: Part<LeadCard[]>
  queue: Part<QueueRow[]>
}

export async function loadCockpit(db: SupabaseClient | null, deptSlug: unknown, now: Date = new Date()): Promise<Cockpit | { state: 'no_database' }> {
  if (!db) return { state: 'no_database' }
  const department = getDepartment(deptSlug)
  const since = new Date(now.getTime() - 60 * 86_400_000).toISOString().slice(0, 10)
  const weekAgo = new Date(now.getTime() - 14 * 86_400_000).toISOString()

  const queueP = part<QueueRow[]>(() => listQueue(db, { limit: 1000 }))
  const factsP = part<SiteFactRow[]>(() => listFacts(db))
  const runsP = part<AutoshipRunRow[]>(() => listAutoshipRuns(db, { since: weekAgo, limit: 200 }))
  const postsP = part<SocialPostRow[]>(() => listSocialPosts(db, { status: 'draft', limit: 20 }))
  const [queue, facts, runs, posts, report, rankings, leads] = await Promise.all([
    queueP, factsP, runsP, postsP,
    part(() => latestReport(db)),
    part(async () => buildRankings((await Promise.all(LOCAL_FALCON_SOURCES.map((source) => listMetrics(db, { source, since, limit: 1000 })))).flat())),
    part(() => listLeadCards(db, 12)),
  ])

  // The inbox needs the queue; facts, runs and posts degrade to empty lists if their own tables are missing.
  let inbox: Part<Inbox>
  if (queue.state !== 'ok') inbox = queue
  else {
    inbox = {
      state: 'ok',
      data: buildInbox(
        queue.data,
        facts.state === 'ok' ? facts.data : [],
        runs.state === 'ok' ? runs.data : [],
        posts.state === 'ok' ? posts.data : [],
        department,
        now,
      ),
    }
  }
  return { department, inbox, report, rankings, leads, queue }
}
