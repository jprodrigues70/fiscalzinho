import { useId, useState, type KeyboardEvent } from 'react'
import type { WorkAuthor } from '../domain/actions'

function validPhoto(url?: string) {
  if (!url) return null
  try {
    const photo = new URL(url)
    const localHttp = photo.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(photo.hostname)
    return !photo.username && !photo.password && (photo.protocol === 'https:' || localHttp) ? photo.href : null
  } catch {
    return null
  }
}

export function AuthorAvatar({ author, onClick, disabled }: {
  author: WorkAuthor
  onClick?: () => void
  disabled?: boolean
}) {
  const tooltipId = useId()
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const photo = validPhoto(author.avatarUrl)
  const initials = author.name.split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase()
  const Element = onClick ? 'button' : 'span'

  return <Element className={'author-avatar' + (onClick ? ' reviewer-avatar' : '')}
    type={onClick ? 'button' : undefined} disabled={onClick ? disabled : undefined}
    tabIndex={onClick ? undefined : 0} onClick={onClick}
    aria-label={onClick ? 'Solicitar nova revisão de ' + author.name : 'Autor'}
    aria-describedby={tooltipId} data-dismissed={dismissed || undefined}
    onMouseEnter={() => setDismissed(false)} onFocus={() => setDismissed(false)}
    onKeyDown={(event: KeyboardEvent<HTMLElement>) => {
      if (event.key === 'Escape') {
        setDismissed(true)
        event.preventDefault()
      }
    }}>
    {photo && photo !== failedPhoto
      ? <img src={photo} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailedPhoto(photo)} />
      : <span aria-hidden="true">{initials}</span>}
    <span className="author-tooltip" role="tooltip" id={tooltipId}>{author.name}</span>
  </Element>
}
