"use client"

import * as React from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { GitBranch, Loader2, RefreshCw, Trash2, Plus } from "lucide-react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { toast } from "sonner"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Separator } from "@/components/ui/separator"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Card, CardHeader, CardTitle, CardAction, CardContent } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog"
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
import { Field, FieldGroup, FieldLabel, FieldError } from "@/components/ui/field"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import type { TemplateRepo } from "@/lib/schema"
import { formatDistanceToNow } from "date-fns"

// ---------------------------------------------------------------------------
// Fetch helpers
// ---------------------------------------------------------------------------

async function fetchRepos(): Promise<TemplateRepo[]> {
  const res = await fetch("/api/template-repos")
  if (!res.ok) throw new Error("Failed to load repositories")
  const data = (await res.json()) as { repos: TemplateRepo[] }
  return data.repos
}

async function addRepo(body: { url: string; label: string }): Promise<TemplateRepo> {
  const res = await fetch("/api/template-repos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const data = (await res.json()) as { error?: string }
    throw new Error(data.error ?? "Failed to add repository")
  }
  const data = (await res.json()) as { repo: TemplateRepo }
  return data.repo
}

async function deleteRepo(id: string): Promise<void> {
  const res = await fetch(`/api/template-repos/${id}`, { method: "DELETE" })
  if (!res.ok && res.status !== 404) throw new Error("Failed to delete repository")
}

async function syncRepo(id: string): Promise<TemplateRepo> {
  const res = await fetch(`/api/template-repos/${id}/sync`, { method: "POST" })
  const data = (await res.json()) as { repo: TemplateRepo; error?: string }
  if (!res.ok) throw new Error(data.error ?? "Sync failed")
  return data.repo
}

// ---------------------------------------------------------------------------
// Add Repository form schema
// ---------------------------------------------------------------------------

const addRepoSchema = z.object({
  label: z.string().min(1, "Label is required").max(100),
  url: z
    .string()
    .regex(/^(https?|git):\/\//, "URL must start with https://, http://, or git://"),
})
type AddRepoForm = z.infer<typeof addRepoSchema>

// ---------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------

function RepoSkeleton() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <Skeleton className="h-4 w-40" />
        </CardTitle>
        <CardAction>
          <Skeleton className="h-8 w-16" />
        </CardAction>
      </CardHeader>
      <Separator />
      <CardContent>
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-3 w-64" />
          <Skeleton className="h-3 w-32" />
        </div>
      </CardContent>
    </Card>
  )
}

interface AddRepoDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onAdd: (data: AddRepoForm) => void
  isPending: boolean
}

function AddRepoDialog({ open, onOpenChange, onAdd, isPending }: AddRepoDialogProps) {
  const form = useForm<AddRepoForm>({ resolver: zodResolver(addRepoSchema) })

  React.useEffect(() => {
    if (!open) form.reset()
  }, [open, form])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add Repository</DialogTitle>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(onAdd)} className="space-y-4">
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="repo-label">Label</FieldLabel>
              <Input id="repo-label" placeholder="My Templates" {...form.register("label")} />
              <FieldError errors={[form.formState.errors.label]} />
            </Field>
            <Field>
              <FieldLabel htmlFor="repo-url">URL</FieldLabel>
              <Input
                id="repo-url"
                placeholder="https://github.com/user/my-templates"
                {...form.register("url")}
              />
              <FieldError errors={[form.formState.errors.url]} />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              Add Repository
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function RepositoriesPage() {
  const qc = useQueryClient()
  const [addOpen, setAddOpen] = React.useState(false)
  const [deleteTarget, setDeleteTarget] = React.useState<TemplateRepo | null>(null)
  const [syncingId, setSyncingId] = React.useState<string | null>(null)

  const { data: repos = [], isLoading } = useQuery({
    queryKey: ["template-repos"],
    queryFn: fetchRepos,
    staleTime: 30_000,
  })

  const addMutation = useMutation({
    mutationFn: addRepo,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["template-repos"] })
      setAddOpen(false)
      toast.success("Repository added")
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const deleteMutation = useMutation({
    mutationFn: deleteRepo,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["template-repos"] })
      void qc.invalidateQueries({ queryKey: ["templates"] })
      toast.success("Repository deleted")
      setDeleteTarget(null)
    },
    onError: (err: Error) => toast.error(err.message),
  })

  async function handleSync(repo: TemplateRepo) {
    setSyncingId(repo.id)
    try {
      await syncRepo(repo.id)
      void qc.invalidateQueries({ queryKey: ["template-repos"] })
      void qc.invalidateQueries({ queryKey: ["templates"] })
      toast.success(`${repo.label} synced`)
    } catch (err) {
      void qc.invalidateQueries({ queryKey: ["template-repos"] })
      toast.error(err instanceof Error ? err.message : "Sync failed")
    } finally {
      setSyncingId(null)
    }
  }

  return (
    <div className="flex flex-1 flex-col">
      <header className="flex h-14 items-center gap-2 px-4 border-b shrink-0">
        <SidebarTrigger aria-label="Toggle sidebar" className="-ml-1" />
        <Separator orientation="vertical" className="h-4" />
        <h1 className="text-sm font-medium flex-1">Repositories</h1>
        <Button size="sm" onClick={() => setAddOpen(true)}>
          <Plus aria-hidden="true" />
          Add Repository
        </Button>
      </header>

      <main id="main-content" className="flex-1 p-6">
        {isLoading ? (
          <div className="flex flex-col gap-4 max-w-2xl">
            <RepoSkeleton />
            <RepoSkeleton />
          </div>
        ) : repos.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <GitBranch aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>No repositories added</EmptyTitle>
              <EmptyDescription>
                Add a Git repository URL to sync templates from it.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button onClick={() => setAddOpen(true)}>
                <Plus aria-hidden="true" />
                Add Repository
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <div className="flex flex-col gap-4 max-w-2xl">
            {repos.map((repo) => {
              const isSyncing = syncingId === repo.id
              return (
                <Card key={repo.id}>
                  <CardHeader>
                    <CardTitle>{repo.label}</CardTitle>
                    <CardAction>
                      {isSyncing ? (
                        <div className="flex size-8 items-center justify-center">
                          <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden="true" />
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleSync(repo)}
                          >
                            <RefreshCw aria-hidden="true" />
                            Sync
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setDeleteTarget(repo)}
                            aria-label={`Delete ${repo.label}`}
                          >
                            <Trash2 aria-hidden="true" />
                          </Button>
                        </div>
                      )}
                    </CardAction>
                  </CardHeader>
                  <Separator />
                  <CardContent>
                    <div className="flex flex-col gap-1">
                      <p className="text-xs text-muted-foreground truncate">{repo.url}</p>
                      <p className="text-xs text-muted-foreground">
                        {repo.lastSyncedAt
                          ? `Last synced ${formatDistanceToNow(repo.lastSyncedAt, { addSuffix: true })}`
                          : "Never synced"}
                      </p>
                      {repo.lastSyncError && (
                        <p className="text-xs text-amber-500 mt-1 line-clamp-2">
                          {repo.lastSyncError}
                        </p>
                      )}
                    </div>
                  </CardContent>
                </Card>
              )
            })}
          </div>
        )}
      </main>

      <AddRepoDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        onAdd={(data) => addMutation.mutate(data)}
        isPending={addMutation.isPending}
      />

      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete repository?</AlertDialogTitle>
            <AlertDialogDescription>
              This will remove <strong>{deleteTarget?.label}</strong> from the database and
              delete the cloned directory from disk. Templates from this repository will no
              longer appear in the Templates page.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
