import { LayoutTemplate } from "lucide-react"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Separator } from "@/components/ui/separator"
import { Button } from "@/components/ui/button"

export default function TemplatesPage() {
  return (
    <div className="flex flex-1 flex-col min-h-svh">
      <header className="flex h-14 items-center gap-2 px-4 border-b shrink-0">
        <SidebarTrigger aria-label="Toggle sidebar" className="-ml-1" />
        <Separator orientation="vertical" className="h-4" />
        <h1 className="text-sm font-medium">Templates</h1>
      </header>

      <main id="main-content" className="flex flex-1 flex-col items-center justify-center gap-6 p-8 text-center">
        <div className="flex size-20 items-center justify-center rounded-none border-2 border-dashed border-border bg-muted/30">
          <LayoutTemplate className="size-9 text-muted-foreground" aria-hidden="true" />
        </div>

        <div className="flex flex-col gap-2 max-w-sm min-w-0">
          <h2 className="text-xl font-semibold" style={{ textWrap: "balance" }}>
            No Templates
          </h2>
          <p className="text-sm text-muted-foreground" style={{ textWrap: "balance" }}>
            Templates are used to generate posters with ImageMagick. Add a template
            repository to get started.
          </p>
        </div>

        <Button>
          <LayoutTemplate aria-hidden="true" />
          Add Template
        </Button>
      </main>
    </div>
  )
}
