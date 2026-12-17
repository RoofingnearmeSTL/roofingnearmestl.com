// metrics_daily source names shared by readers (cockpit rankings, MCP rankings_local). Leaf module: no imports.

/** Local Falcon rows: the weekly API pull ('local_falcon') and the manual CSV import in the dashboard ('local_falcon_import'). */
export const LOCAL_FALCON_SOURCES = ['local_falcon', 'local_falcon_import'] as const

/** How a Local Falcon scan was set up, saved as metric rows next to its arp/atrp/solv (same date and dimension). They are
 * settings, not results: readers that rank, chart or add up metrics must skip them. */
export const SCAN_SETTING_METRICS = ['center_lat', 'center_lng', 'radius_mi'] as const
export const isScanSetting = (metric: string): boolean => (SCAN_SETTING_METRICS as readonly string[]).includes(metric)

/** Sources whose rows say where things stand that day (positions, totals so far), not what happened that day. Adding days
 * up means nothing: the weekly report averages them and ad_metrics_summary leaves them out. */
export const SNAPSHOT_SOURCES = ['ranked'] as const
export const isSnapshotSource = (source: string): boolean => (SNAPSHOT_SOURCES as readonly string[]).includes(source)

/** Ahrefs' Domain Rating licence (https://ahrefs.com/legal/domain-rating-license): this credit, linked, sits next to any
 * DR value that is shown. The MCP metrics tools attach it whenever their answer holds an 'ahrefs' row. */
export const AHREFS_DR_ATTRIBUTION = {
  text: 'Domain Rating by Ahrefs',
  url: 'https://ahrefs.com/',
  note: 'Required by Ahrefs: show this credit, linked, next to any Domain Rating you display.',
} as const
