import type { ReactNode } from 'react'
import { FolderOpen } from 'lucide-react'

interface EmptyStateProps {
  title: string
  description: string
  action?: ReactNode
  icon?: ReactNode
}

/** Honest empty state used everywhere a list has no real data yet. */
export function EmptyState({ title, description, action, icon }: EmptyStateProps) {
  return (
    <div className="panel-royal flex flex-col items-center justify-center border-dashed px-6 py-14 text-center">
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-[#7c3aed]/30 via-[#d946ef]/20 to-[#22d3ee]/20 text-brand-light shadow-royal ring-1 ring-gold/40">
        {icon ?? <FolderOpen className="h-7 w-7" />}
      </div>
      <h3 className="font-display text-base font-semibold text-white">{title}</h3>
      <p className="mt-1 max-w-md text-sm text-[var(--color-text-muted)]">{description}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  )
}
