"use client"

import * as React from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { Film, Tv } from "lucide-react"
import { z } from "zod"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog"
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@/components/ui/toggle-group"
import { toast } from "sonner"
import type { AssetFolder } from "@/lib/schema"
import { createAssetFolderSchema, updateAssetFolderSchema } from "@/lib/validators"

// ─── Types ────────────────────────────────────────────────────────────────────

type Subdir = { name: string; path: string }

type AddMode = { mode: "add"; folder?: never }
type EditMode = { mode: "edit"; folder: AssetFolder }

type AssetFolderDialogProps = (AddMode | EditMode) & {
  open: boolean
  onOpenChange: (open: boolean) => void
}

// ─── Schemas ──────────────────────────────────────────────────────────────────

const addSchema = createAssetFolderSchema
const editSchema = updateAssetFolderSchema.extend({
  label: z.string().min(1, "Label is required"),
  type: z.enum(["movie", "tv"]),
})

type AddFormValues = z.infer<typeof addSchema>
type EditFormValues = z.infer<typeof editSchema>

// ─── API helpers ──────────────────────────────────────────────────────────────

async function fetchSubdirs(signal: AbortSignal): Promise<Subdir[]> {
  const res = await fetch("/api/asset-folders/subdirs", { signal })
  if (!res.ok) throw new Error("Failed to load subdirectories")
  return res.json() as Promise<Subdir[]>
}

async function createFolder(data: AddFormValues): Promise<AssetFolder> {
  const res = await fetch("/api/asset-folders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  })
  if (!res.ok) {
    const err = (await res.json()) as { error: string }
    throw new Error(err.error)
  }
  return res.json() as Promise<AssetFolder>
}

async function updateFolder(id: string, data: EditFormValues): Promise<AssetFolder> {
  const res = await fetch(`/api/asset-folders/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  })
  if (!res.ok) {
    const err = (await res.json()) as { error: string }
    throw new Error(err.error)
  }
  return res.json() as Promise<AssetFolder>
}

// ─── Component ────────────────────────────────────────────────────────────────

export function AssetFolderDialog({ mode, folder, open, onOpenChange }: AssetFolderDialogProps) {
  const qc = useQueryClient()
  const isEdit = mode === "edit"

  const { data: subdirs = [], isLoading: subdirsLoading } = useQuery({
    queryKey: ["asset-subdirs"],
    queryFn: ({ signal }) => fetchSubdirs(signal),
    enabled: open && !isEdit,
  })

  const form = useForm<AddFormValues | EditFormValues>({
    resolver: zodResolver(isEdit ? editSchema : addSchema),
    defaultValues: isEdit
      ? { label: folder.label, type: folder.type }
      : { label: "", type: "movie", path: "" },
  })

  // Reset form when dialog opens/closes or folder changes
  React.useEffect(() => {
    if (open) {
      form.reset(
        isEdit
          ? { label: folder.label, type: folder.type }
          : { label: "", type: "movie", path: "" }
      )
    }
  }, [open, isEdit, folder, form])

  const mutation = useMutation({
    mutationFn: (values: AddFormValues | EditFormValues) =>
      isEdit
        ? updateFolder(folder.id, values as EditFormValues)
        : createFolder(values as AddFormValues),
    onSuccess: () => {
      toast.success(isEdit ? "Folder updated" : "Folder added")
      void qc.invalidateQueries({ queryKey: ["asset-folders"] })
      onOpenChange(false)
    },
    onError: (err) => {
      toast.error(isEdit ? "Failed to update folder" : "Failed to add folder", {
        description: err.message,
      })
    },
  })

  const onSubmit = form.handleSubmit((values) => mutation.mutate(values))

  const typeValue = form.watch("type")

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit Asset Folder" : "Add Asset Folder"}</DialogTitle>
        </DialogHeader>

        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <FieldGroup>
            {/* Label */}
            <Field data-invalid={!!form.formState.errors.label}>
              <FieldLabel htmlFor="af-label">Label</FieldLabel>
              <Input
                id="af-label"
                placeholder="e.g. Movies HD…"
                aria-invalid={!!form.formState.errors.label}
                {...form.register("label")}
              />
              <FieldError errors={[form.formState.errors.label]} />
            </Field>

            {/* Type */}
            <Field>
              <FieldLabel>Type</FieldLabel>
              <ToggleGroup
                type="single"
                value={typeValue}
                onValueChange={(val) => {
                  if (val) form.setValue("type", val as "movie" | "tv")
                }}
                aria-label="Type"
                className="justify-start"
              >
                <ToggleGroupItem value="movie" aria-label="Movie">
                  <Film aria-hidden="true" />
                  Movie
                </ToggleGroupItem>
                <ToggleGroupItem value="tv" aria-label="TV Show">
                  <Tv aria-hidden="true" />
                  TV Show
                </ToggleGroupItem>
              </ToggleGroup>
            </Field>

            {/* Path — add mode only */}
            {!isEdit && (() => {
              const pathErr = "path" in form.formState.errors
                ? (form.formState.errors as { path?: { message?: string } }).path
                : undefined
              return (
                <Field data-invalid={!!pathErr}>
                  <FieldLabel htmlFor="af-path">Folder</FieldLabel>
                  {subdirsLoading ? (
                    <p className="text-sm text-muted-foreground">Loading folders…</p>
                  ) : subdirs.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No subdirectories found under <code>/assets</code>. Make sure the volume is mounted.
                    </p>
                  ) : (
                    <Select
                      onValueChange={(val) => form.setValue("path", val)}
                      defaultValue=""
                    >
                      <SelectTrigger id="af-path" aria-label="Select folder">
                        <SelectValue placeholder="Select a folder…" />
                      </SelectTrigger>
                      <SelectContent>
                        {subdirs.map((d) => (
                          <SelectItem key={d.path} value={d.path}>
                            {d.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                  <FieldError errors={[pathErr]} />
                </Field>
              )
            })()}

          </FieldGroup>

          {mutation.isError && (
            <p className="text-xs text-destructive" role="alert">
              {mutation.error instanceof Error ? mutation.error.message : "Something went wrong"}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? (isEdit ? "Saving…" : "Adding…") : isEdit ? "Save" : "Add Folder"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
