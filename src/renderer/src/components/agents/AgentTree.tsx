// Ajan hiyerarşisi (ana → alt ajanlar) — SVG ağaç; yeni alt ajanlar geldikçe dinamik büyür.
import type { AgentStatus, AgentView } from '@shared/types'

const COLOR: Record<AgentStatus, string> = {
  queued: '#6b7480',
  planning: '#2dd4bf',
  running: '#2dd4bf',
  waiting_tool: '#2dd4bf',
  waiting_approval: '#fbbf24',
  paused: '#fbbf24',
  completed: '#34d399',
  failed: '#f87171',
  cancelled: '#6b7480'
}

export function AgentTree({ agents, selectedId, onSelect }: { agents: AgentView[]; selectedId: string | null; onSelect: (id: string) => void }) {
  const ids = new Set(agents.map((a) => a.id))
  const kids = new Map<string, AgentView[]>()
  for (const a of agents) if (a.parentAgentId && ids.has(a.parentAgentId)) kids.set(a.parentAgentId, [...(kids.get(a.parentAgentId) ?? []), a])
  const nodes: Array<{ a: AgentView; x: number; y: number }> = []
  const pos = new Map<string, { x: number; y: number }>()
  let row = 0
  const colW = 150
  const rowH = 34
  const walk = (a: AgentView, depth: number): void => {
    const p = { x: 6 + depth * colW, y: 6 + row * rowH }
    row++
    pos.set(a.id, p)
    nodes.push({ a, ...p })
    for (const k of (kids.get(a.id) ?? []).sort((x, y) => x.createdAt - y.createdAt)) walk(k, depth + 1)
  }
  for (const a of agents) if (!a.parentAgentId || !ids.has(a.parentAgentId)) walk(a, 0)
  const width = Math.max(...nodes.map((n) => n.x)) + colW
  const height = row * rowH + 6
  return (
    <svg data-testid="agent-tree" viewBox={`0 0 ${width} ${height}`} className="w-full" style={{ maxHeight: 260 }} role="img">
      {nodes.map(({ a, x, y }) => {
        const pp = a.parentAgentId ? pos.get(a.parentAgentId) : undefined
        return pp ? <path key={`e-${a.id}`} d={`M${pp.x + 12} ${pp.y + 24} V${y + 12} H${x}`} fill="none" stroke="#343c47" strokeWidth={1.5} /> : null
      })}
      {nodes.map(({ a, x, y }) => (
        <g key={a.id} data-testid="agent-tree-node" data-status={a.status} className="cursor-pointer" onClick={() => onSelect(a.id)}>
          <title>{`${a.name} — ${a.task.slice(0, 120)}`}</title>
          <rect x={x} y={y} width={colW - 14} height={24} rx={5} fill={a.id === selectedId ? '#222831' : '#171b20'} stroke={a.id === selectedId ? '#2dd4bf' : '#242a32'} />
          <circle cx={x + 10} cy={y + 12} r={4} fill={COLOR[a.status]} />
          <text x={x + 19} y={y + 16} fontSize={11} fill="#e7eaee">
            {a.name.length > 17 ? `${a.name.slice(0, 16)}…` : a.name}
          </text>
        </g>
      ))}
    </svg>
  )
}
