"use client"

import * as React from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { Film, Tv, LibraryBig, Check, ChevronsUpDown, FolderPlus, X } from "lucide-react"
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
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@/components/ui/toggle-group"
import { toast } from "sonner"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import { Checkbox } from "@/components/ui/checkbox"
import type { AssetFolder } from "@/lib/schema"
import { parsePlexKeys } from "@/lib/schema"
import { createAssetFolderSchema, updateAssetFolderSchema } from "@/lib/validators"

// ─── Types ────────────────────────────────────────────────────────────────────

type Subdir = { name: string; path: string }
type PlexLibrary = { key: string; title: string; type: string }

type AddMode = { mode: "add"; folder?: never; onFolderAdded?: (folder: AssetFolder, shouldCreate: boolean) => void }
type EditMode = { mode: "edit"; folder: AssetFolder }

type AssetFolderDialogProps = (AddMode | EditMode) & {
  open: boolean
  onOpenChange: (open: boolean) => void
}

// ─── Schemas ──────────────────────────────────────────────────────────────────

const addSchema = createAssetFolderSchema
const editSchema = updateAssetFolderSchema.extend({
  label: z.string().min(1, "Label is required"),
  type: z.enum(["movie", "tv", "collection"]),
  plexLibraryKeys: z.array(z.string()).optional(),
})

type AddFormValues = z.infer<typeof addSchema>
type EditFormValues = z.infer<typeof editSchema>

// ─── API helpers ──────────────────────────────────────────────────────────────

async function fetchSubdirs(signal: AbortSignal): Promise<Subdir[]> {
  const res = await fetch("/api/asset-folders/subdirs", { signal })
  if (!res.ok) throw new Error("Failed to load subdirectories")
  return (await res.json()) as Subdir[]
}

async function fetchPlexLibraries(): Promise<PlexLibrary[]> {
  const res = await fetch("/api/integrations/plex/libraries")
  if (!res.ok) return []
  return (await res.json()) as PlexLibrary[]
}

async function fetchSettingsForDialog(): Promise<{ plexUrl: string | null; plexToken: string | null }> {
  const res = await fetch("/api/settings")
  if (!res.ok) return { plexUrl: null, plexToken: null }
  return (await res.json()) as { plexUrl: string | null; plexToken: string | null }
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
  return (await res.json()) as AssetFolder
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
  return (await res.json()) as AssetFolder
}

// ─── Component ────────────────────────────────────────────────────────────────

export function AssetFolderDialog(props: AssetFolderDialogProps) {
  const { mode, open, onOpenChange } = props
  const isEdit = mode === "edit"
  const folder = isEdit ? props.folder : undefined
  const onFolderAdded = !isEdit ? props.onFolderAdded : undefined

  const qc = useQueryClient()

  const { data: subdirs = [], isLoading: subdirsLoading } = useQuery({
    queryKey: ["asset-subdirs"],
    queryFn: ({ signal }) => fetchSubdirs(signal),
    enabled: open && !isEdit,
  })

  const { data: settingsForPlex } = useQuery({
    queryKey: ["settings-plex-check"],
    queryFn: fetchSettingsForDialog,
    enabled: open,
  })

  const plexConfigured = !!(settingsForPlex?.plexUrl && settingsForPlex.plexToken)

  const { data: plexLibraries = [], isLoading: plexLibrariesLoading } = useQuery({
    queryKey: ["plex-libraries"],
    queryFn: fetchPlexLibraries,
    enabled: open && plexConfigured,
  })

  const form = useForm<AddFormValues | EditFormValues>({
    resolver: zodResolver(isEdit ? editSchema : addSchema),
    defaultValues: isEdit
      ? {
          label: folder!.label,
          type: folder!.type,
          plexLibraryKeys: parsePlexKeys(folder!.plexLibraryKeys),
        }
      : { label: "", type: "movie", path: "", plexLibraryKeys: [] },
  })

  // Reset form when dialog opens/closes or folder changes
  React.useEffect(() => {
    if (open) {
      const resetType = isEdit ? folder!.type : "movie"
      // Sync the ref BEFORE reset so the type-change watcher doesn't fire and
      // clear plexLibraryKeys when the type flips back to the folder's type.
      prevTypeRef.current = resetType
      form.reset(
        isEdit
          ? {
              label: folder!.label,
              type: folder!.type,
              plexLibraryKeys: parsePlexKeys(folder!.plexLibraryKeys),
            }
          : { label: "", type: "movie", path: "", plexLibraryKeys: [] }
      )
      setCreateNow(false)
      setNewFolderMode(false)
      setNewFolderName("")
    }
  }, [open, isEdit, folder, form])

  const mutation = useMutation({
    mutationFn: (values: AddFormValues | EditFormValues) =>
      isEdit
        ? updateFolder(folder!.id, values as EditFormValues)
        : createFolder(values as AddFormValues),
    onSuccess: (savedFolder) => {
      toast.success(isEdit ? "Folder updated" : "Folder added")
      void qc.invalidateQueries({ queryKey: ["asset-folders"] })
      if (newFolderMode) {
        void qc.invalidateQueries({ queryKey: ["asset-subdirs"] })
      }
      if (!isEdit) {
        onFolderAdded?.(savedFolder, createNow)
      }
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
  const [libraryPopoverOpen, setLibraryPopoverOpen] = React.useState(false)
  const selectedKeys = (form.watch("plexLibraryKeys") ?? []) as string[]

  // Clear library selection whenever the folder type changes — movie and TV
  // libraries are mutually exclusive and Plex uses different type values for each.
  const prevTypeRef = React.useRef(typeValue)
  React.useEffect(() => {
    if (prevTypeRef.current !== typeValue) {
      prevTypeRef.current = typeValue
      form.setValue("plexLibraryKeys", [], { shouldDirty: true })
    }
  }, [typeValue, form])

  // Only show libraries that match the current folder type.
  // Plex uses "movie" for movie libraries and "show" for TV libraries.
  const filteredLibraries =
    typeValue === "collection"
      ? plexLibraries
      : plexLibraries.filter((l) => l.type === (typeValue === "tv" ? "show" : "movie"))
  const [createNow, setCreateNow] = React.useState(false)
  const [newFolderMode, setNewFolderMode] = React.useState(false)
  const [newFolderName, setNewFolderName] = React.useState("")

  React.useEffect(() => {
    if (selectedKeys.length === 0) setCreateNow(false)
  }, [selectedKeys.length])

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
                  if (val) form.setValue("type", val as "movie" | "tv" | "collection")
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
                <ToggleGroupItem value="collection" aria-label="Collection">
                  <LibraryBig aria-hidden="true" />
                  Collection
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
                  ) : newFolderMode ? (
                    <div className="flex gap-2">
                      <Input
                        id="af-path"
                        placeholder="Folder name…"
                        value={newFolderName}
                        aria-invalid={!!pathErr}
                        onChange={(e) => {
                          setNewFolderName(e.target.value)
                          form.setValue("path", e.target.value, { shouldValidate: true })
                        }}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="Back to folder list"
                        onClick={() => {
                          setNewFolderMode(false)
                          setNewFolderName("")
                          form.setValue("path", "")
                          form.setValue("createDir", undefined)
                        }}
                      >
                        <X aria-hidden="true" />
                      </Button>
                    </div>
                  ) : (
                    <Select
                      onValueChange={(val) => {
                        if (val === "__new__") {
                          setNewFolderMode(true)
                          form.setValue("createDir", true)
                          form.setValue("path", "")
                        } else {
                          form.setValue("path", val)
                        }
                      }}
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
                        {subdirs.length > 0 && <SelectSeparator />}
                        <SelectItem value="__new__">
                          <FolderPlus aria-hidden="true" />
                          New folder…
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                  <FieldError errors={[pathErr]} />
                </Field>
              )
            })()}

          </FieldGroup>

          {/* Plex Libraries */}
          <Field>
            <FieldLabel>Plex Libraries</FieldLabel>
            {!plexConfigured ? (
              <p className="text-xs text-muted-foreground">
                Configure Plex in Settings to assign libraries.
              </p>
            ) : (
              <Popover open={libraryPopoverOpen} onOpenChange={setLibraryPopoverOpen}>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    role="combobox"
                    aria-expanded={libraryPopoverOpen}
                    disabled={plexLibrariesLoading}
                    className="w-full justify-between font-normal"
                  >
                    {plexLibrariesLoading ? (
                      <span className="text-muted-foreground">Loading libraries…</span>
                    ) : selectedKeys.length === 0 ? (
                      <span className="text-muted-foreground">Select libraries…</span>
                    ) : (
                      <span className="flex flex-wrap gap-1">
                        {selectedKeys.map((key) => {
                          const lib = plexLibraries.find((l) => l.key === key)
                          return (
                            <Badge key={key} variant="secondary" className="text-xs">
                              {lib?.title ?? key}
                            </Badge>
                          )
                        })}
                      </span>
                    )}
                    <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" aria-hidden="true" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[300px] p-0">
                  <Command>
                    <CommandInput placeholder="Search libraries…" />
                    <CommandList>
                      <CommandEmpty>No libraries found.</CommandEmpty>
                      <CommandGroup>
                        {filteredLibraries.map((lib) => (
                          <CommandItem
                            key={lib.key}
                            value={lib.key}
                            onSelect={() => {
                              const current = (form.getValues("plexLibraryKeys") ?? []) as string[]
                              const next = current.includes(lib.key)
                                ? current.filter((k) => k !== lib.key)
                                : [...current, lib.key]
                              form.setValue("plexLibraryKeys", next, { shouldDirty: true })
                            }}
                          >
                            <Check
                              className={cn(
                                "mr-2 size-4",
                                selectedKeys.includes(lib.key) ? "opacity-100" : "opacity-0"
                              )}
                              aria-hidden="true"
                            />
                            {lib.title}
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            )}
          </Field>

          {!isEdit && selectedKeys.length > 0 && (
            <Field orientation="horizontal">
              <Checkbox
                id="af-create-now"
                checked={createNow}
                onCheckedChange={(checked) => setCreateNow(checked === true)}
              />
              <FieldLabel htmlFor="af-create-now">Create empty folders now</FieldLabel>
            </Field>
          )}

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
