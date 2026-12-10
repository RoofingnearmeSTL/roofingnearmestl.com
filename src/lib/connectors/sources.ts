// metrics_daily source names shared by readers (cockpit rankings, MCP rankings_local). Leaf module: no imports.

/** Local Falcon rows: the weekly API pull ('local_falcon') and the manual CSV import in the dashboard ('local_falcon_import'). */
export const LOCAL_FALCON_SOURCES = ['local_falcon', 'local_falcon_import'] as const

/** Ahrefs' Domain Rating licence (https://ahrefs.com/legal/domain-rating-license): this credit, linked, sits next to any
 * DR value that is shown. The MCP metrics tools attach it whenever their answer holds an 'ahrefs' row. */
export const AHREFS_DR_ATTRIBUTION = {
  text: 'Domain Rating by Ahrefs',
  url: 'https://ahrefs.com/',
  note: 'Required by Ahrefs: show this credit, linked, next to any Domain Rating you display.',
} as const
