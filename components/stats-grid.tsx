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
