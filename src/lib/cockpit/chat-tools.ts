import type { DashboardRole } from '../dashboard-auth'
import { OWNER_ONLY_FACTS, OWNER_ONLY_TOOLS } from './auth'

// Which MCP tools a chat may use, by role. The tool list and dispatcher themselves come from src/lib/mcp/server.ts
// (toolList / callTool); this only filters and guards.

export type ToolInfo = { name: string; description: string; inputSchema: Record<string, unknown> }

export function toolsForRole(role: DashboardRole, all: ToolInfo[]): ToolInfo[] {
  return role === 'owner' ? all : all.filter((t) => !OWNER_ONLY_TOOLS.includes(t.name))
}

// null = allowed, otherwise a short reason returned to the model as the tool result.
export function toolGuard(role: DashboardRole, name: string, input: unknown): string | null {
  if (role === 'owner') return null
  if (name === 'tesseract_agent_run') return 'Only the owner can start an agent. Tell the person to ask the owner to start it; they can still read the result.'
  if (OWNER_ONLY_TOOLS.includes(name)) return 'Only the owner can do this. Tell the person the owner decides it on the home screen.'
  if (/fact/i.test(name) && input && typeof input === 'object') {
    for (const v of Object.values(input as Record<string, unknown>)) {
      if (typeof v === 'string' && OWNER_ONLY_FACTS.includes(v)) return 'That fact is money or legal wording. Only the owner can answer it.'
    }
  }
  return null
}
