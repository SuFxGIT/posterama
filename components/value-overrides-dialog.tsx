"use client"
import * as React from "react"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Field,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import type { MetadataOverrides } from "@/lib/template-context"

type Props = {
  open: boolean
  onClose: () => void
  onConfirm: (overrides: MetadataOverrides) => void
  initialValues: MetadataOverrides
}

const STRING_FIELDS = [
  { key: "title",         label: "Title" },
  { key: "tagline",       label: "Tagline" },
  { key: "seasonName",    label: "Season name" },
  { key: "seasonLabel",   label: "Season label" },
  { key: "status",        label: "Status" },
  { key: "genre1",        label: "Genre 1" },
  { key: "genre2",        label: "Genre 2" },
  { key: "certification", label: "Certification" },
  { key: "networkName",   label: "Network name" },
] as const

const NUMBER_FIELDS = [
  { key: "year",         label: "Year" },
  { key: "seasonNumber", label: "Season number" },
] as const

type FieldKey = (typeof STRING_FIELDS)[number]["key"] | (typeof NUMBER_FIELDS)[number]["key"]

export function ValueOverridesDialog({ open, onClose, onConfirm, initialValues }: Props) {
  const [fields, setFields] = React.useState<Record<FieldKey, string>>({
    title: "", tagline: "", seasonName: "", seasonLabel: "", status: "",
    genre1: "", genre2: "", certification: "", networkName: "",
    year: "", seasonNumber: "",
  })

  // Snapshot initialValues only when the dialog opens; later parent changes are ignored.
  const loadInitialValues = React.useEffectEvent(() => {
    setFields({
      title:         initialValues.title         ?? "",
      tagline:       initialValues.tagline       ?? "",
      seasonName:    initialValues.seasonName    ?? "",
      seasonLabel:   initialValues.seasonLabel   ?? "",
      status:        initialValues.status        ?? "",
      genre1:        initialValues.genre1        ?? "",
      genre2:        initialValues.genre2        ?? "",
      certification: initialValues.certification ?? "",
      networkName:   initialValues.networkName   ?? "",
      year:          initialValues.year          != null ? String(initialValues.year)         : "",
      seasonNumber:  initialValues.seasonNumber  != null ? String(initialValues.seasonNumber) : "",
    })
  })

  React.useEffect(() => {
    if (open) loadInitialValues()
  }, [open])

  function set(key: FieldKey, value: string) {
    setFields((prev) => ({ ...prev, [key]: value }))
  }

  function handleConfirm() {
    const result: MetadataOverrides = {}

    for (const { key } of STRING_FIELDS) {
      const trimmed = fields[key].trim()
      if (trimmed !== "") result[key] = trimmed
    }

    for (const { key } of NUMBER_FIELDS) {
      const parsed = parseInt(fields[key], 10)
      if (!isNaN(parsed)) result[key] = parsed
    }

    onConfirm(result)
    onClose()
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Value overrides</DialogTitle>
        </DialogHeader>
        {/* Shadcn-native scrollable content pattern: negative margin to reach edge, re-added as padding */}
        <form
          id="vo-form"
          onSubmit={(e) => { e.preventDefault(); handleConfirm() }}
          className="-mx-4 max-h-[60vh] overflow-y-auto px-4 no-scrollbar"
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="vo-title">Title</FieldLabel>
              <Input id="vo-title" value={fields.title} onChange={(e) => set("title", e.target.value)} placeholder="e.g. The Bear" />
            </Field>
            <Field>
              <FieldLabel htmlFor="vo-year">Year</FieldLabel>
              <Input id="vo-year" type="number" min={0} value={fields.year} onChange={(e) => set("year", e.target.value)} placeholder="e.g. 2022" />
            </Field>
            <Field>
              <FieldLabel htmlFor="vo-season-number">Season number</FieldLabel>
              <Input id="vo-season-number" type="number" min={0} value={fields.seasonNumber} onChange={(e) => set("seasonNumber", e.target.value)} placeholder="e.g. 1" />
            </Field>
            <Field>
              <FieldLabel htmlFor="vo-season-name">Season name</FieldLabel>
              <Input id="vo-season-name" value={fields.seasonName} onChange={(e) => set("seasonName", e.target.value)} placeholder="e.g. The Hashira Training Arc" />
            </Field>
            <Field>
              <FieldLabel htmlFor="vo-season-label">Season label</FieldLabel>
              <Input id="vo-season-label" value={fields.seasonLabel} onChange={(e) => set("seasonLabel", e.target.value)} placeholder="Season N from the season number" />
            </Field>
            <Field>
              <FieldLabel htmlFor="vo-status">Status</FieldLabel>
              <Input id="vo-status" value={fields.status} onChange={(e) => set("status", e.target.value)} placeholder="e.g. Returning Series" />
            </Field>
            <Field>
              <FieldLabel htmlFor="vo-tagline">Tagline</FieldLabel>
              <Input id="vo-tagline" value={fields.tagline} onChange={(e) => set("tagline", e.target.value)} placeholder="e.g. In the weeds." />
            </Field>
            <Field>
              <FieldLabel htmlFor="vo-genre1">Genre 1</FieldLabel>
              <Input id="vo-genre1" value={fields.genre1} onChange={(e) => set("genre1", e.target.value)} placeholder="e.g. Drama" />
            </Field>
            <Field>
              <FieldLabel htmlFor="vo-genre2">Genre 2</FieldLabel>
              <Input id="vo-genre2" value={fields.genre2} onChange={(e) => set("genre2", e.target.value)} placeholder="e.g. Comedy" />
            </Field>
            <Field>
              <FieldLabel htmlFor="vo-certification">Certification</FieldLabel>
              <Input id="vo-certification" value={fields.certification} onChange={(e) => set("certification", e.target.value)} placeholder="e.g. TV-MA" />
            </Field>
            <Field>
              <FieldLabel htmlFor="vo-network">Network name</FieldLabel>
              <Input id="vo-network" value={fields.networkName} onChange={(e) => set("networkName", e.target.value)} placeholder="e.g. FX" />
            </Field>
          </FieldGroup>
        </form>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button type="submit" form="vo-form">Apply overrides</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
