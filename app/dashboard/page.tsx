import { LayoutDashboard } from "lucide-react"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Separator } from "@/components/ui/separator"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"

export default function DashboardPage() {
  return (
    <div className="flex flex-1 flex-col min-h-svh">
      <header className="flex h-14 items-center gap-2 px-4 border-b shrink-0">
        <SidebarTrigger aria-label="Toggle sidebar" className="-ml-1" />
        <Separator orientation="vertical" className="h-4" />
        <h1 className="text-sm font-medium">Dashboard</h1>
      </header>

      <main id="main-content" className="flex flex-1 flex-col">
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <LayoutDashboard aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>Coming Soon</EmptyTitle>
            <EmptyDescription>The dashboard is under construction.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </main>
    </div>
  )
}
