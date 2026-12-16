"use client"

import * as React from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { FolderOpen, FolderPlus, Loader2, Plus, Pencil, Trash2, Film, Tv, LibraryBig } from "lucide-react"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Separator } from "@/components/ui/separator"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardHeader, CardTitle, CardAction, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { StatsGrid, StatsGridSkeleton } from "@/components/stats-grid"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { toast } from "sonner"
import { AssetFolderDialog } from "@/components/asset-folder-dialog"
import type { AssetFolder } from "@/lib/schema"
import { parsePlexKeys } from "@/lib/schema"

async function fetchFolders(): Promise<AssetFolder[]> {
  const res = await fetch("/api/asset-folders")
  if (!res.ok) throw new Error("Failed to load asset folders")
  return (await res.json()) as AssetFolder[]
}

async function deleteFolder(id: string): Promise<void> {
  const res = await fetch(`/api/asset-folders/${id}`, { method: "DELETE" })
  // 404 means already deleted (e.g. retry after refresh) — treat as success
  if (!res.ok && res.status !== 404) throw new Error("Failed to delete asset folder")
}

function FolderSkeletonCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <Skeleton className="h-4 w-40" />
        </CardTitle>
        <CardAction>
          <Skeleton className="h-7 w-48" />
        </CardAction>
      </CardHeader>
      <Separator />
      <CardContent>
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <Skeleton className="h-3 w-64" />
            <Skeleton className="h-5 w-16" />
          </div>
          <StatsGridSkeleton count={5} className="sm:grid-cols-5" />
        </div>
      </CardContent>
    </Card>
  )
}

export default function AssetFoldersPage() {
  const qc = useQueryClient()
  const [dialogOpen, setDialogOpen] = React.useState(false)
  const [editFolder, setEditFolder] = React.useState<AssetFolder | null>(null)
  const [deleteTarget, setDeleteTarget] = React.useState<AssetFolder | null>(null)
  const [createTarget, setCreateTarget] = React.useState<AssetFolder | null>(null)

  const { data: folders = [], isLoading } = useQuery({
    queryKey: ["asset-folders"],
    queryFn: fetchFolders,
    staleTime: 30_000,
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteFolder(id),
    onSuccess: () => {
      toast.success("Folder removed from Posterama")
      void qc.invalidateQueries({ queryKey: ["asset-folders"] })
      setDeleteTarget(null)
    },
    onError: () => { toast.error("Failed to remove folder") },
  })

  const createMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/asset-folders/${id}/create-from-plex`, { method: "POST" })
      if (!res.ok) {
        const err = (await res.json()) as { error: string }
        throw new Error(err.error)
      }
      return (await res.json()) as { created: number; skipped: number }
    },
    onSuccess: ({ created }, id) => {
      toast.success(
        created > 0
          ? `Created ${created} folder${created === 1 ? "" : "s"}`
          : "No new folders to create"
      )
      void qc.invalidateQueries({ queryKey: ["posters", id] })
      void qc.invalidateQueries({ queryKey: ["asset-folders"] })
      setCreateTarget(null)
    },
    onError: () => { toast.error("Failed to create folders") },
  })

  function openAdd() {
    setEditFolder(null)
    setDialogOpen(true)
  }

  function openEdit(folder: AssetFolder) {
    setEditFolder(folder)
    setDialogOpen(true)
  }

  return (
    <div className="flex flex-1 flex-col">
      {/* Header */}
      <header className="flex h-14 items-center gap-2 px-4 border-b shrink-0">
        <SidebarTrigger aria-label="Toggle sidebar" className="-ml-1" />
        <Separator orientation="vertical" className="h-4" />
        <h1 className="text-sm font-medium flex-1">Asset Folders</h1>
        <Button size="sm" onClick={openAdd}>
          <Plus aria-hidden="true" />
          Add Folder
        </Button>
      </header>

      {/* Content */}
      <main id="main-content" className="flex-1 p-6">
        {isLoading ? (
          <div className="flex flex-col gap-4 max-w-2xl">
            <FolderSkeletonCard />
            <FolderSkeletonCard />
            <FolderSkeletonCard />
          </div>
        ) : folders.length === 0 ? (
          /* Empty state */
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FolderOpen aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>No Asset Folders</EmptyTitle>
              <EmptyDescription>
                Add a folder to start browsing your poster library. Folders should be subdirectories
                of the <code>/assets</code> mount.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button onClick={openAdd}>
                <Plus data-icon="inline-start" aria-hidden="true" />
                Add Folder
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          /* Folder list */
          <div className="flex flex-col gap-4 max-w-2xl">
            {folders.map((folder) => (
              <Card key={folder.id}>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    {folder.type === "movie" ? (
                      <Film className="size-4" aria-hidden="true" />
                    ) : folder.type === "collection" ? (
                      <LibraryBig className="size-4" aria-hidden="true" />
                    ) : (
                      <Tv className="size-4" aria-hidden="true" />
                    )}
                    {folder.label}
                  </CardTitle>
                  <CardAction>
                    {(deleteMutation.isPending && deleteMutation.variables === folder.id) ||
                     (createMutation.isPending && createMutation.variables === folder.id) ? (
                      <div className="flex h-7 items-center justify-center">
                        <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden="true" />
                      </div>
                    ) : (
                      <div className="flex items-center gap-1">
                        <Button variant="ghost" size="sm" onClick={() => openEdit(folder)}>
                          <Pencil data-icon="inline-start" aria-hidden="true" />
                          Edit
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setCreateTarget(folder)}
                          disabled={parsePlexKeys(folder.plexLibraryKeys).length === 0}
                        >
                          <FolderPlus data-icon="inline-start" aria-hidden="true" />
                          Create Folders
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setDeleteTarget(folder)}>
                          <Trash2 data-icon="inline-start" aria-hidden="true" />
                          Remove
                        </Button>
                      </div>
                    )}
                  </CardAction>
                </CardHeader>
                <Separator />
                <CardContent>
                  <div className="flex flex-col gap-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs text-muted-foreground truncate">{folder.path}</p>
                      <Badge variant="secondary" className="shrink-0">
                        {folder.type === "movie" ? "Movie" : folder.type === "collection" ? "Collection" : "TV Show"}
                      </Badge>
                    </div>
                    <StatsGrid
                      className="sm:grid-cols-5"
                      items={[
                        { label: "Total",       value: folder.totalCount.toLocaleString() },
                        { label: "Matched",     value: folder.matchedCount.toLocaleString() },
                        { label: "Unmatched",   value: folder.unmatchedCount.toLocaleString() },
                        { label: "With Poster", value: folder.withPosterCount.toLocaleString() },
                        { label: "Collections", value: folder.collectionCount.toLocaleString() },
                      ]}
                    />
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </main>

      {/* Add / Edit dialog */}
      {editFolder ? (
        <AssetFolderDialog
          mode="edit"
          folder={editFolder}
          open={dialogOpen}
          onOpenChange={setDialogOpen}
        />
      ) : (
        <AssetFolderDialog
          mode="add"
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          onFolderAdded={(folder, shouldCreate) => {
            if (shouldCreate) createMutation.mutate(folder.id)
          }}
        />
      )}

      {/* Create from Plex confirmation */}
      <AlertDialog open={!!createTarget} onOpenChange={(o) => { if (!o) setCreateTarget(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Create empty folders in &ldquo;{createTarget?.label}&rdquo;?
            </AlertDialogTitle>
            <AlertDialogDescription>
              A subfolder will be created for each title and collection in the assigned Plex
              libraries that doesn&apos;t already have one, named the way Kometa reads it. A title
              whose folder exists under a slightly different name gets no second one. Existing
              folders are not affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => createTarget && createMutation.mutate(createTarget.id)}
            >
              {createMutation.isPending ? "Creating…" : "Create Folders"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete confirmation */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => { if (!o) setDeleteTarget(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove &ldquo;{deleteTarget?.label}&rdquo; from Posterama?</AlertDialogTitle>
            <AlertDialogDescription>
              This will remove the folder from Posterama. Your files on disk won&apos;t be affected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
              variant="destructive"
            >
              {deleteMutation.isPending ? "Removing…" : "Remove"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
