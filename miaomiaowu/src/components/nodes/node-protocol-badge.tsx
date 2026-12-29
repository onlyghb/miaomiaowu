import { Badge } from '@/components/ui/badge'
import { PROTOCOL_COLORS, type TempNode } from './types'

interface NodeProtocolBadgeProps {
  node: TempNode
}

export function NodeProtocolBadge({ node }: NodeProtocolBadgeProps) {
  if (!node.parsed) {
    return <Badge variant='destructive'>解析失败</Badge>
  }

  const isChainProtocol = node.dbNode?.protocol?.includes('⇋')

  return (
    <Badge
      variant='outline'
      className={
        isChainProtocol
          ? 'border-pink-200 bg-pink-500/10 text-pink-700 dark:border-pink-800 dark:text-pink-300'
          : PROTOCOL_COLORS[node.parsed.type] || 'bg-gray-500/10'
      }
    >
      {isChainProtocol && node.dbNode
        ? node.dbNode.protocol.toUpperCase()
        : node.parsed.type.toUpperCase()}
    </Badge>
  )
}
