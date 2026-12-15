import { cache } from "react"
import type { Metadata } from "next"
import { Film, Tv, LibraryBig } from "lucide-react"
import { notFound } from "next/navigation"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Separator } from "@/components/ui/separator"
import { Badge } from "@/components/ui/badge"
import { getAssetFolderById } from "@/lib/db"
import { PosterGrid } from "@/components/poster-grid"

const getCachedFolder = cache((id: string) => getAssetFolderById(id))

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>
}): Promise<Metadata> {
  const { id } = await params
  const folder = getCachedFolder(id)
  if (!folder) return {}
  return { title: folder.label }
}

export default async function FolderDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const folder = getCachedFolder(id)

  if (!folder) notFound()

  const Icon = folder.type === "movie" ? Film : folder.type === "collection" ? LibraryBig : Tv

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
        <SidebarTrigger aria-label="Toggle sidebar" className="-ml-1" />
        <Separator orientation="vertical" className="h-4" />
        <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
        <h1 className="text-sm font-medium">{folder.label}</h1>
        <Badge variant="secondary" className="ml-1">
          {folder.type === "movie" ? "Movie" : folder.type === "collection" ? "Collection" : "TV Show"}
        </Badge>
      </header>

      <main id="main-content" className="flex-1 min-h-0 overflow-hidden">
        <PosterGrid key={id} folderId={id} folderType={folder.type} />
      </main>
    </div>
  )
}
