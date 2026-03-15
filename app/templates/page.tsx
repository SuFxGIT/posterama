import { LayoutTemplate } from "lucide-react"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Separator } from "@/components/ui/separator"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"

export default function TemplatesPage() {
  return (
    <div className="flex flex-1 flex-col min-h-svh">
      <header className="flex h-14 items-center gap-2 px-4 border-b shrink-0">
        <SidebarTrigger aria-label="Toggle sidebar" className="-ml-1" />
        <Separator orientation="vertical" className="h-4" />
        <h1 className="text-sm font-medium">Templates</h1>
      </header>

      <main id="main-content" className="flex flex-1 flex-col">
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <LayoutTemplate aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>No Templates</EmptyTitle>
            <EmptyDescription>
              Templates are used to generate posters with ImageMagick. Add a template
              repository to get started.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button>
              <LayoutTemplate data-icon="inline-start" aria-hidden="true" />
              Add Template
            </Button>
          </EmptyContent>
        </Empty>
      </main>
    </div>
  )
}
