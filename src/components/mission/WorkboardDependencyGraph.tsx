import { useMemo } from 'react'
import { Background, Controls, MarkerType, Position, ReactFlow, type Edge, type Node } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import type { WorkboardTask } from '../../api/workboard'
import { workboardGraphLayout } from './workboardGraphLayout'

export default function WorkboardDependencyGraph({ tasks }: { tasks: WorkboardTask[] }) {
  const { nodes, edges } = useMemo(() => {
    const ids = new Set(tasks.map((task) => task.id))
    const positions = workboardGraphLayout(tasks)
    const nodes: Node[] = tasks.map((task) => ({ id: task.id, position: positions.get(task.id) || { x: 0, y: 0 }, sourcePosition: Position.Right, targetPosition: Position.Left, data: { label: `${task.title} · ${task.status.replaceAll('_', ' ')}` }, style: { background: '#202428', color: '#e4e7e9', border: '1px solid #59636b', borderRadius: 8, width: 200, fontSize: 12, overflowWrap: 'anywhere' } }))
    const edges: Edge[] = tasks.flatMap((task) => task.dependsOn.filter((id) => ids.has(id)).map((id) => ({ id: JSON.stringify([id, task.id]), source: id, target: task.id, style: { stroke: '#aeb6be', strokeWidth: 2 }, markerEnd: { type: MarkerType.ArrowClosed, color: '#aeb6be' } })))
    return { nodes, edges }
  }, [tasks])
  return <div className="mt-3 h-80 overflow-hidden rounded-lg border border-white/10 bg-[#171a1d]" aria-label="Workboard task dependency diagram">
    <ReactFlow nodes={nodes} edges={edges} fitView nodesDraggable={false} nodesConnectable={false} elementsSelectable={false}>
      <Background /><Controls showInteractive={false} />
    </ReactFlow>
  </div>
}
