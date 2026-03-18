import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

type StatsGridItem = { label: string; value: string }

type StatsGridProps = {
  items: StatsGridItem[]
  className?: string
}

export function StatsGrid({ items, className }: StatsGridProps) {
  return (
    <div className={cn("border divide-x grid grid-cols-3 text-xs", className)}>
      {items.map(({ label, value }) => (
        <div key={label} className="flex flex-col gap-0.5 p-3">
          <span className="text-muted-foreground">{label}</span>
          <span className="font-medium tabular-nums">{value}</span>
        </div>
      ))}
    </div>
  )
}

type StatsGridSkeletonProps = {
  count?: number
  className?: string
}

export function StatsGridSkeleton({ count = 3, className }: StatsGridSkeletonProps) {
  return (
    <div className={cn("border divide-x grid grid-cols-3", className)}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex flex-col gap-0.5 p-3">
          <Skeleton className="h-3 w-10" />
          <Skeleton className="h-3 w-8" />
        </div>
      ))}
    </div>
  )
}
