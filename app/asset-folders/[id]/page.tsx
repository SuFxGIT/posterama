import { Film, Tv } from "lucide-react"
import { eq } from "drizzle-orm"
import { notFound } from "next/navigation"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Separator } from "@/components/ui/separator"
import { Badge } from "@/components/ui/badge"
import { db } from "@/lib/db"
import { assetFolders } from "@/lib/schema"

export default async function FolderDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const folder = db.select().from(assetFolders).where(eq(assetFolders.id, id)).get()

  if (!folder) notFound()

  const Icon = folder.type === "movie" ? Film : Tv

  return (
    <div className="flex flex-1 flex-col min-h-svh">
      <header className="flex h-14 items-center gap-2 px-4 border-b shrink-0">
        <SidebarTrigger aria-label="Toggle sidebar" className="-ml-1" />
        <Separator orientation="vertical" className="h-4" />
        <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
        <h1 className="text-sm font-medium">{folder.label}</h1>
        <Badge variant="secondary" className="ml-1">
          {folder.type === "movie" ? "Movie" : "TV Show"}
        </Badge>
      </header>

      <main id="main-content" className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
        <p className="text-sm text-muted-foreground">
          Poster grid for <code>{folder.path}</code> — coming soon.
        </p>
      </main>
    </div>
  )
}
