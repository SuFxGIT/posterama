"use client"

import * as React from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { usePersistentMutation } from "@/hooks/use-persistent-mutation"
import { FolderOpen, FolderX, Loader2, Plus, Pencil, Trash2, Film, Tv } from "lucide-react"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Separator } from "@/components/ui/separator"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { AssetFolderDialog } from "@/components/asset-folder-dialog"
import type { AssetFolder } from "@/lib/schema"

async function fetchFolders(): Promise<AssetFolder[]> {
  const res = await fetch("/api/asset-folders")
  if (!res.ok) throw new Error("Failed to load asset folders")
  return res.json() as Promise<AssetFolder[]>
}

async function deleteFolder(id: string): Promise<void> {
  const res = await fetch(`/api/asset-folders/${id}`, { method: "DELETE" })
  // 404 means already deleted (e.g. retry after refresh) — treat as success
  if (!res.ok && res.status !== 404) throw new Error("Failed to delete asset folder")
}

export default function AssetFoldersPage() {
  const qc = useQueryClient()
  const [dialogOpen, setDialogOpen] = React.useState(false)
  const [editFolder, setEditFolder] = React.useState<AssetFolder | null>(null)
  const [deleteTarget, setDeleteTarget] = React.useState<AssetFolder | null>(null)
  const [cleanTarget, setCleanTarget] = React.useState<AssetFolder | null>(null)

  const { data: folders = [], isLoading } = useQuery({
    queryKey: ["asset-folders"],
    queryFn: fetchFolders,
  })

  const deleteMutation = usePersistentMutation({
    storageKey: "posterama:pendingDelete",
    mutationFn: (id) => deleteFolder(id),
    onSuccess: (_data, _id) => {
      toast.success("Folder deleted")
      void qc.invalidateQueries({ queryKey: ["asset-folders"] })
      setDeleteTarget(null)
    },
    onError: () => { toast.error("Failed to delete folder") },
  })

  const cleanMutation = usePersistentMutation<{ deleted: number }>({
    storageKey: "posterama:pendingClean",
    mutationFn: async (id) => {
      const res = await fetch(`/api/asset-folders/${id}/clean-empty`, { method: "POST" })
      if (!res.ok) throw new Error("Failed to clean empty folders")
      return res.json() as Promise<{ deleted: number }>
    },
    onSuccess: ({ deleted }, id) => {
      toast.success(
        deleted > 0
          ? `Deleted ${deleted} empty folder${deleted === 1 ? "" : "s"}`
          : "No empty folders found"
      )
      void qc.invalidateQueries({ queryKey: ["posters", id] })
      setCleanTarget(null)
    },
    onError: () => { toast.error("Failed to clean empty folders") },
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
    <div className="flex flex-1 flex-col min-h-svh">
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
          <div className="flex items-center justify-center h-40">
            <p className="text-sm text-muted-foreground">Loading…</p>
          </div>
        ) : folders.length === 0 ? (
          /* Empty state */
          <div className="flex flex-col items-center justify-center gap-6 h-full min-h-64 text-center">
            <div className="flex size-20 items-center justify-center rounded-none border-2 border-dashed border-border bg-muted/30">
              <FolderOpen className="size-9 text-muted-foreground" aria-hidden="true" />
            </div>
            <div className="flex flex-col gap-2 max-w-sm min-w-0">
              <h2 className="text-xl font-semibold" style={{ textWrap: "balance" }}>
                No Asset Folders
              </h2>
              <p className="text-sm text-muted-foreground" style={{ textWrap: "balance" }}>
                Add a folder to start browsing your poster library. Folders should be subdirectories
                of the <code>/assets</code> mount.
              </p>
            </div>
            <Button onClick={openAdd}>
              <Plus aria-hidden="true" />
              Add Folder
            </Button>
          </div>
        ) : (
          /* Folder list */
          <div className="flex flex-col gap-2 max-w-2xl">
            {folders.map((folder) => (
              <div
                key={folder.id}
                className="flex items-center gap-3 rounded-none border bg-card px-4 py-3"
              >
                {folder.type === "movie" ? (
                  <Film className="size-5 text-muted-foreground shrink-0" aria-hidden="true" />
                ) : (
                  <Tv className="size-5 text-muted-foreground shrink-0" aria-hidden="true" />
                )}

                <div className="flex-1 min-w-0">
                  <p className="font-medium truncate">{folder.label}</p>
                  <p className="text-xs text-muted-foreground truncate">{folder.path}</p>
                </div>

                <Badge variant="secondary" className="shrink-0">
                  {folder.type === "movie" ? "Movie" : "TV Show"}
                </Badge>

                <div className="flex items-center gap-1 shrink-0">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Edit ${folder.label}`}
                        onClick={() => openEdit(folder)}
                        className="size-8"
                      >
                        <Pencil className="size-4" aria-hidden="true" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Edit</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Delete empty folders in "${folder.label}"`}
                        onClick={() => setCleanTarget(folder)}
                        className="size-8"
                        disabled={cleanMutation.isPendingFor(folder.id)}
                      >
                        {cleanMutation.isPendingFor(folder.id)
                          ? <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                          : <FolderX className="size-4" aria-hidden="true" />}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Delete Empty Folders</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Delete ${folder.label}`}
                        onClick={() => setDeleteTarget(folder)}
                        className="size-8 text-destructive hover:text-destructive"
                        disabled={deleteMutation.isPendingFor(folder.id)}
                      >
                        {deleteMutation.isPendingFor(folder.id)
                          ? <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                          : <Trash2 className="size-4" aria-hidden="true" />}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Delete Folder</TooltipContent>
                  </Tooltip>
                </div>
              </div>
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
        />
      )}

      {/* Delete empty folders confirmation */}
      <AlertDialog open={!!cleanTarget} onOpenChange={(o) => { if (!o) setCleanTarget(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete empty folders in &ldquo;{cleanTarget?.label}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              All title subdirectories with no poster file will be permanently deleted from disk. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => cleanTarget && cleanMutation.mutate(cleanTarget.id)}
              variant="destructive"
            >
              {cleanMutation.isPendingFor(cleanTarget?.id ?? "") ? "Deleting…" : "Delete Empty Folders"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete confirmation */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => { if (!o) setDeleteTarget(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete &ldquo;{deleteTarget?.label}&rdquo;?</AlertDialogTitle>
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
              {deleteMutation.isPendingFor(deleteTarget?.id ?? "") ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
