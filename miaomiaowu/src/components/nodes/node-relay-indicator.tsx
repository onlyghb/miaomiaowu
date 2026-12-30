import { X } from 'lucide-react'
import { type ParsedNode } from './types'

interface NodeRelayIndicatorProps {
  dbNode?: ParsedNode
  nodeIdToName: Map<number, string>
  onUnbindRelayGroup: (nodeId: number) => void
}

export function NodeRelayIndicator({
  dbNode,
  nodeIdToName,
  onUnbindRelayGroup,
}: NodeRelayIndicatorProps) {
  const chainName = dbNode?.chain_proxy_node_id
    ? nodeIdToName.get(dbNode.chain_proxy_node_id)
    : undefined
  const relayName = dbNode?.relay_group_name
  const label = relayName || chainName

  if (!label) return null

  const tip =
    relayName && dbNode?.relay_group_node_ids
      ? dbNode.relay_group_node_ids
          .map((id) => nodeIdToName.get(id))
          .filter(Boolean)
          .join('\n')
      : (chainName ?? '')

  return (
    <div
      className='text-muted-foreground flex max-w-full min-w-0 items-center gap-0.5 overflow-hidden text-[10px] leading-tight'
      title={tip}
    >
      <span className='min-w-0 truncate'>
        ⬐ {label}
        {relayName ? ` (${dbNode?.relay_group_node_ids?.length ?? 0})` : ''}
      </span>
      {relayName && dbNode && (
        <button
          type='button'
          className='hover:text-destructive shrink-0'
          title='解除中转组'
          aria-label='解除中转组'
          onClick={(e) => {
            e.stopPropagation()
            onUnbindRelayGroup(dbNode.id)
          }}
        >
          <X className='size-3' />
        </button>
      )}
    </div>
  )
}
