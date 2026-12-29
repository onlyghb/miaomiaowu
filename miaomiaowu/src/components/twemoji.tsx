import { memo } from 'react'

interface TwemojiProps {
  children: React.ReactNode
  className?: string
}

/**
 * Twemoji 组件 - 直接渲染原生 Unicode 文本/emoji，不向外部 CDN 发起图片请求，避免泄露页面信息。
 */
export const Twemoji = memo(function Twemoji({
  children,
  className,
}: TwemojiProps) {
  return <span className={className}>{children}</span>
})
