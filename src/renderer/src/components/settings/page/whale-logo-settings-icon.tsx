import { createElement } from 'react'
import type { LucideProps } from 'lucide-react'
import logo from '../../../../../../resources/logo-titlebar.png'
import { cn } from '@/lib/class-names'

export function WhaleLogoSettingsIcon({ className }: LucideProps): React.JSX.Element {
  return createElement('img', {
    src: logo,
    alt: '',
    'aria-hidden': true,
    className: cn('object-contain', className)
  })
}
