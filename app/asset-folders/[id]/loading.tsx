import { Skeleton } from "@/components/ui/skeleton"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Separator } from "@/components/ui/separator"

export default function FolderDetailLoading() {
  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
        <SidebarTrigger aria-label="Toggle sidebar" className="-ml-1" />
        <Separator orientation="vertical" className="h-4" />
        <Skeleton className="h-4 w-4 rounded-none" />
        <Skeleton className="h-4 w-32" />
        <Skeleton className="ml-1 h-5 w-16 rounded-full" />
      </header>

      <main id="main-content" className="flex-1 min-h-0 overflow-hidden" />
    </div>
  )
}
