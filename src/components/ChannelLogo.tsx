import { useEffect, useState } from 'react'
import { initials } from '../lib/format'

interface ChannelLogoProps {
  name: string
  src?: string
  size?: 'small' | 'medium' | 'large'
}

export function ChannelLogo({ name, src, size = 'medium' }: ChannelLogoProps) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [src])

  return (
    <span className={`channel-logo channel-logo--${size}`} aria-hidden="true">
      {src && !failed ? (
        <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      ) : (
        <span>{initials(name)}</span>
      )}
    </span>
  )
}
