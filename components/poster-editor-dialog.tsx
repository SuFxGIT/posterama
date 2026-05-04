"use client"
import * as React from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { useDropzone } from "react-dropzone"
import { Ban, Check, CheckCircle2, ChevronsUpDown, ImageOff, SlidersHorizontal, Upload, X, XCircle } from "lucide-react"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"

import { PosterThumb } from "@/components/ui/poster-thumb"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Dialog, DialogContent, DialogDescription,
  DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { Empty } from "@/components/ui/empty"
import { Separator } from "@/components/ui/separator"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Toggle } from "@/components/ui/toggle"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { cn } from "@/lib/utils"
import type { TmdbImage, TmdbImagesResponse } from "@/lib/tmdb-images"
import { TMDB_THUMB_BASE, TMDB_THUMB_BASE_WIDE, TMDB_IMAGE_BASE } from "@/lib/constants"
import Cropper from "react-easy-crop"
import type { Point, Area } from "react-easy-crop"
import { usePosterLoading } from "@/components/poster-loading-context"
import { ValueOverridesDialog } from "@/components/value-overrides-dialog"
import type { MetadataOverrides } from "@/lib/template-context"

type EditorPhase = "idle" | "ready" | "generating" | "previewed" | "saving"

type SelectedImage =
  | { source: "tmdb"; path: string }
  | { source: "upload"; uploadKey: string; blobUrl: string }

type PosterInfoResponse = {
  dirTitle: string
  folderLabel: string
  folderPath: string
  match: {
    tmdbId: number
    mediaType: "movie" | "tv"
    matchSource: string | null
    matchedAt: number
  } | null
  collection: { id: string; tmdbId: number | null } | null
  media: {
    title: string
    originalTitle: string | null
    year: number | null
    overview: string | null
    tagline: string | null
    genres: { id: number; name: string }[]
    runtime: number | null
    voteAverage: number | null
    imdbId: string | null
    certification: string | null
    status: string | null
    originalLanguage: string | null
    numberOfSeasons: number | null
    numberOfEpisodes: number | null
    firstAirDate: string | null
    lastAirDate: string | null
    inProduction: boolean | null
    networks: { id: number; name: string }[]
  } | null
  seasons: { seasonNumber: number; name: string | null; hasPoster: boolean; tmdbVerified: boolean }[]
  syncedAt: number | null
}

type TemplateEntry = {
  id: string
  name: string
  description?: string
  error?: string
}

type PosterEditorDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  folderId: string
  dirTitle: string
  folderType?: "movie" | "tv" | "collection"
}

type UploadCardProps = {
  isUploading: boolean
  selected: SelectedImage | null
  onUpload: (file: File) => void
}

async function cropImageToBlob(src: string, pixels: Area): Promise<Blob> {
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = "anonymous"
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`Failed to load image: ${src}`))
    img.src = src
  })

  const canvas = document.createElement("canvas")
  canvas.width = pixels.width
  canvas.height = pixels.height
  const ctx = canvas.getContext("2d")!
  ctx.drawImage(
    image,
    pixels.x, pixels.y, pixels.width, pixels.height,
    0, 0, pixels.width, pixels.height
  )

  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("canvas.toBlob failed"))),
      "image/jpeg",
      0.92
    )
  )
}

async function uploadFileToKey(uploadUrl: string, blob: Blob, filename: string): Promise<string> {
  const formData = new FormData()
  formData.append("file", blob, filename)
  const res = await fetch(uploadUrl, { method: "POST", body: formData })
  if (!res.ok) throw new Error(`upload ${res.status}`)
  const { uploadKey } = await res.json() as { uploadKey: string }
  return uploadKey
}

function UploadCard({ isUploading, selected, onUpload }: UploadCardProps) {
  const hasUpload = selected?.source === "upload"

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept: {
      "image/jpeg": [".jpg", ".jpeg"],
      "image/png": [".png"],
      "image/webp": [".webp"],
    },
    maxSize: 20 * 1024 * 1024,
    multiple: false,
    onDrop: (acceptedFiles) => {
      const file = acceptedFiles[0]
      if (file) onUpload(file)
    },
  })

  if (hasUpload) {
    return (
      <button
        {...getRootProps()}
        className={cn(
          "aspect-[2/3] rounded-none overflow-hidden ring-2 ring-primary",
          "cursor-pointer"
        )}
      >
        <input {...getInputProps()} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={selected.blobUrl}
          className="w-full h-full object-cover"
          alt="Uploaded image"
        />
      </button>
    )
  }

  return (
    <Card
      className={cn(
        "aspect-[2/3] cursor-pointer border-4 border-dashed transition-colors",
        isDragActive
          ? "border-primary bg-accent"
          : "hover:border-primary hover:bg-accent"
      )}
      {...getRootProps()}
    >
      <input {...getInputProps()} />
      <CardContent className="h-full flex flex-col items-center justify-center gap-1.5 p-2">
        {isUploading ? (
          <Spinner />
        ) : (
          <Upload className="text-muted-foreground size-5" />
        )}
        <span className="text-xs text-muted-foreground text-center leading-tight">
          {isDragActive ? "Drop here" : isUploading ? "Uploading…" : "Upload • Drag or click"}
        </span>
      </CardContent>
    </Card>
  )
}

type NoneCardProps = {
  isSelected: boolean
  onSelect: () => void
}

function NoneCard({ isSelected, onSelect }: NoneCardProps) {
  return (
    <button
      aria-label="No logo"
      onClick={onSelect}
      className={cn(
        "aspect-[2/3] rounded-none overflow-hidden ring-2 transition-all",
        isSelected
          ? "ring-primary"
          : "ring-transparent hover:ring-muted-foreground"
      )}
    >
      <Card className="h-full border-none rounded-none">
        <CardContent className="h-full flex flex-col items-center justify-center gap-1.5 p-2">
          <Ban className="text-muted-foreground size-5" />
          <span className="text-xs text-muted-foreground text-center leading-tight">No logo</span>
        </CardContent>
      </Card>
    </button>
  )
}

function toPayloadImage(sel: SelectedImage): { source: "tmdb"; path: string } | { source: "upload"; uploadKey: string } {
  if (sel.source === "tmdb") return { source: "tmdb", path: sel.path }
  return { source: "upload", uploadKey: sel.uploadKey }
}

export function PosterEditorDialog({
  open,
  onOpenChange,
  folderId,
  dirTitle,
  folderType,
}: PosterEditorDialogProps) {
  const { refreshCard } = usePosterLoading()
  const queryClient = useQueryClient()
  const [selectedImage, setSelectedImage] = React.useState<SelectedImage | null>(null)
  const [selectedLogo, setSelectedLogo] = React.useState<SelectedImage | null>(null)
  const [uploadingImage, setUploadingImage] = React.useState(false)
  const [uploadingLogo, setUploadingLogo] = React.useState(false)
  const [activeTab, setActiveTab] = React.useState<"images" | "logos">("images")
  const [imageTypeFilter, setImageTypeFilter] = React.useState<"posters" | "backdrops">("posters")
  const [textlessFilter, setTextlessFilter] = React.useState(true)
  const [allLanguagesLogos, setAllLanguagesLogos] = React.useState(false)
  const [phase, setPhase] = React.useState<EditorPhase>("idle")
  const [previewKey, setPreviewKey] = React.useState<string | null>(null)
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null)
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null)
  const [crop, setCrop] = React.useState<Point>({ x: 0, y: 0 })
  const [zoom, setZoom] = React.useState(1)
  const [croppedAreaPixels, setCroppedAreaPixels] = React.useState<Area | null>(null)
  const [previewLoaded, setPreviewLoaded] = React.useState(false)
  const [selectedTemplateId, setSelectedTemplateId] = React.useState(
    () => localStorage.getItem("posterama:selectedTemplateId") ?? "",
  )
  const [templateOpen, setTemplateOpen] = React.useState(false)
  const [selectedSeasonNumber, setSelectedSeasonNumber] = React.useState<number | null>(null)
  const [seasonImagesFilter, setSeasonImagesFilter] = React.useState(true)
  const [originalImageError, setOriginalImageError] = React.useState(false)
  const [metadataOverrides, setMetadataOverrides] = React.useState<MetadataOverrides | null>(null)
  const [overridesDialogOpen, setOverridesDialogOpen] = React.useState(false)
  const [overrideInitialValues, setOverrideInitialValues] = React.useState<MetadataOverrides>({})

  function selectTemplate(id: string) {
    setSelectedTemplateId(id)
    if (id) localStorage.setItem("posterama:selectedTemplateId", id)
    else localStorage.removeItem("posterama:selectedTemplateId")
  }

  function openOverridesDialog() {
    const mo = metadataOverrides
    const media = info?.media
    const result: MetadataOverrides = {}

    // title — always has a fallback
    result.title = mo?.title !== undefined ? mo.title : (media?.title ?? dirTitle)

    // numeric fields
    const year = mo?.year !== undefined ? mo.year : (media?.year ?? undefined)
    if (year != null) result.year = year

    const sn = mo?.seasonNumber !== undefined ? mo.seasonNumber : (selectedSeasonNumber ?? undefined)
    if (sn != null) result.seasonNumber = sn

    // string fields with nullable fallbacks
    const tagline = mo?.tagline !== undefined ? mo.tagline : (media?.tagline ?? undefined)
    if (tagline != null) result.tagline = tagline

    const genre1 = mo?.genre1 !== undefined ? mo.genre1 : (media?.genres[0]?.name ?? undefined)
    if (genre1 != null) result.genre1 = genre1

    const genre2 = mo?.genre2 !== undefined ? mo.genre2 : (media?.genres[1]?.name ?? undefined)
    if (genre2 != null) result.genre2 = genre2

    const certification = mo?.certification !== undefined ? mo.certification : (media?.certification ?? undefined)
    if (certification != null) result.certification = certification

    const status = mo?.status !== undefined ? mo.status : (media?.status ?? undefined)
    if (status != null) result.status = status

    const seasonName = mo?.seasonName !== undefined
      ? mo.seasonName
      : (info?.seasons.find((s) => s.seasonNumber === selectedSeasonNumber)?.name ?? undefined)
    if (seasonName != null) result.seasonName = seasonName

    const networkName = mo?.networkName !== undefined ? mo.networkName : (media?.networks[0]?.name ?? undefined)
    if (networkName != null) result.networkName = networkName

    setOverrideInitialValues(result)
    setOverridesDialogOpen(true)
  }

  React.useEffect(() => {
    return () => {
      if (selectedImage?.source === "upload") {
        URL.revokeObjectURL(selectedImage.blobUrl)
      }
    }
  }, [selectedImage])

  React.useEffect(() => {
    return () => {
      if (selectedLogo?.source === "upload") {
        URL.revokeObjectURL(selectedLogo.blobUrl)
      }
    }
  }, [selectedLogo])

  const clearPreviewIfPreviewed = React.useCallback(() => {
    setPhase((p) => (p === "previewed" ? "ready" : p))
    setPreviewKey(null)
    setPreviewUrl(null)
  }, [])

  React.useEffect(() => {
    clearPreviewIfPreviewed()
    setCrop((p) => (p.x === 0 && p.y === 0 ? p : { x: 0, y: 0 }))
    setZoom(1)
    setCroppedAreaPixels(null)
  }, [selectedImage, clearPreviewIfPreviewed])

  React.useEffect(() => {
    clearPreviewIfPreviewed()
  }, [selectedLogo, clearPreviewIfPreviewed])

  React.useEffect(() => {
    clearPreviewIfPreviewed()
  }, [metadataOverrides, clearPreviewIfPreviewed])

  React.useEffect(() => {
    if (selectedImage !== null && phase === "idle") {
      setPhase("ready")
    }
  }, [selectedImage, phase])

  // Reset season state when dialog closes
  React.useEffect(() => {
    if (!open) {
      setSelectedSeasonNumber(null)
      setSeasonImagesFilter(true)
      setMetadataOverrides(null)
    }
  }, [open])

  // Reset season selection when a different title is opened
  React.useEffect(() => {
    setSelectedSeasonNumber(null)
    setOriginalImageError(false)
    setMetadataOverrides(null)
  }, [dirTitle])

  // Reset image error when dialog reopens
  React.useEffect(() => {
    if (open) setOriginalImageError(false)
  }, [open])

  // Clear preview when season changes — it was generated for a different context
  React.useEffect(() => {
    clearPreviewIfPreviewed()
  }, [selectedSeasonNumber, clearPreviewIfPreviewed])

  // Sync season overrides when the dropdown changes.
  // Deliberately overwrites seasonName with the DB value for the new season.
  // Users can re-open Value overrides to customise seasonName after changing season.
  React.useEffect(() => {
    if (metadataOverrides === null) return
    const updated = { ...metadataOverrides }
    if (selectedSeasonNumber !== null) {
      updated.seasonNumber = selectedSeasonNumber
      const name = info?.seasons.find((s) => s.seasonNumber === selectedSeasonNumber)?.name
      if (name) {
        updated.seasonName = name
      } else {
        delete updated.seasonName
      }
    } else {
      delete updated.seasonNumber
      delete updated.seasonName
    }
    setMetadataOverrides(Object.keys(updated).length > 0 ? updated : null)
  // metadataOverrides excluded: would cause infinite loop (effect calls setMetadataOverrides).
  // info excluded: should fire on season changes only; re-running on info reload would overwrite fields unexpectedly.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSeasonNumber])

  const encodedTitle = encodeURIComponent(dirTitle)
  const originalImageUrl = `/api/asset-folders/${folderId}/posters/${encodedTitle}/image`

  const cropperSrc: string | null =
    selectedImage === null
      ? null
      : selectedImage.source === "tmdb"
        ? `${TMDB_IMAGE_BASE}${selectedImage.path}`
        : selectedImage.blobUrl

  const { data: info } = useQuery<PosterInfoResponse>({
    queryKey: ["poster-info", folderId, dirTitle],
    queryFn: async () => {
      const res = await fetch(`/api/asset-folders/${folderId}/posters/${encodedTitle}/info`)
      if (!res.ok) throw new Error(`${res.status}`)
      return res.json() as Promise<PosterInfoResponse>
    },
    enabled: open,
    staleTime: Infinity,
  })

  const { data: movieImages, isLoading: movieImagesLoading } = useQuery<TmdbImagesResponse>({
    queryKey: ["tmdb-movie-images", info?.match?.tmdbId, allLanguagesLogos],
    queryFn: async () => {
      const params = new URLSearchParams({
        tmdbId: String(info!.match!.tmdbId),
        mediaType: "movie",
      })
      if (allLanguagesLogos) params.set("allLogoLangs", "true")
      const res = await fetch(`/api/tmdb/images?${params.toString()}`)
      if (!res.ok) throw new Error(`${res.status}`)
      return res.json() as Promise<TmdbImagesResponse>
    },
    enabled: open && info?.match?.mediaType === "movie" && !info?.collection,
    staleTime: 30 * 60 * 1000,
  })

  const { data: collectionImages, isLoading: collectionImagesLoading } = useQuery<TmdbImagesResponse>({
    queryKey: ["collection-images", info?.collection?.id, allLanguagesLogos],
    queryFn: async () => {
      const params = new URLSearchParams({ collectionId: info!.collection!.id })
      if (allLanguagesLogos) params.set("allLogoLangs", "true")
      const res = await fetch(`/api/tmdb/collection-images?${params.toString()}`)
      if (!res.ok) throw new Error(`${res.status}`)
      return res.json() as Promise<TmdbImagesResponse>
    },
    enabled: open && !!info?.collection,
    staleTime: 30 * 60 * 1000,
  })

  const { data: tvImages, isLoading: tvImagesLoading } = useQuery<TmdbImagesResponse>({
    queryKey: ["tv-images", info?.match?.tmdbId, allLanguagesLogos],
    queryFn: async () => {
      const params = new URLSearchParams({ tmdbId: String(info!.match!.tmdbId) })
      if (allLanguagesLogos) params.set("allLogoLangs", "true")
      const res = await fetch(`/api/tmdb/tv-images?${params.toString()}`)
      if (!res.ok) throw new Error(`${res.status}`)
      return res.json() as Promise<TmdbImagesResponse>
    },
    enabled: open && info?.match?.mediaType === "tv" && !info?.collection,
    staleTime: 30 * 60 * 1000,
  })

  const images = info?.collection
    ? collectionImages
    : info?.match?.mediaType === "tv"
      ? tvImages
      : movieImages

  const imagesLoading = info?.collection
    ? collectionImagesLoading
    : info?.match?.mediaType === "tv"
      ? tvImagesLoading
      : movieImagesLoading

  const hasSeasonsForEditor =
    !!info && (info.match?.mediaType === "tv" || folderType === "tv")

  const isTv = info?.match?.mediaType === "tv"

  const seasonDisplayList = React.useMemo(() => {
    if (!hasSeasonsForEditor || !info) return []

    const existing = info.seasons
    const items: Array<
      | { type: "season"; seasonNumber: number; name: string | null; hasPoster: boolean; tmdbVerified: boolean }
      | { type: "add"; seasonNumber: number }
    > = []

    let prev = 0
    for (const s of existing) {
      for (let gap = prev + 1; gap < s.seasonNumber; gap++) {
        items.push({ type: "add", seasonNumber: gap })
      }
      items.push({ type: "season", ...s })
      prev = s.seasonNumber
    }
    items.push({ type: "add", seasonNumber: prev + 1 })

    return items
  }, [hasSeasonsForEditor, info])

  const { data: templatesData, isLoading: templatesLoading } = useQuery({
    queryKey: ["templates"],
    queryFn: () =>
      fetch("/api/templates")
        .then((r) => r.json() as Promise<{ templates: TemplateEntry[] }>)
        .then((d) => d.templates),
    staleTime: 5 * 60 * 1000,
  })
  const templates = templatesData ?? []
  const selectedTemplate = templates.find((t) => t.id === selectedTemplateId)

  const previewMutation = useMutation({
    mutationFn: async () => {
      // 1. Canvas-crop the selected image into a JPEG blob.
      //    Note: for user-uploaded images, handleUpload already uploaded the full file to
      //    /editor/upload to get a blobUrl for display. That uploadKey is intentionally
      //    unused here — we re-upload only the cropped region. Trade-off accepted per spec.
      const blob = await cropImageToBlob(cropperSrc!, croppedAreaPixels!)

      // 2. Upload cropped blob → get uploadKey
      const uploadKey = await uploadFileToKey(
        `/api/asset-folders/${folderId}/editor/upload`,
        blob,
        "crop.jpg",
      )

      // 3. Request preview composite using the uploaded crop as the image
      const logo = selectedLogo ? toPayloadImage(selectedLogo) : undefined
      const previewRes = await fetch(`/api/asset-folders/${folderId}/editor/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          image: { source: "upload", uploadKey },
          logo,
          ...(selectedTemplateId ? { templateId: selectedTemplateId, title: dirTitle } : {}),
          ...(selectedSeasonNumber !== null ? { seasonNumber: selectedSeasonNumber } : {}),
          ...(metadataOverrides !== null ? { metadataOverrides } : {}),
        }),
      })
      if (!previewRes.ok) throw new Error(`preview ${previewRes.status}`)
      return previewRes.json() as Promise<{ previewKey: string }>
    },
    onMutate: () => { setPhase("generating"); setErrorMessage(null); setPreviewLoaded(false) },
    onSuccess: ({ previewKey: key }) => {
      setPreviewKey(key)
      setPreviewUrl(`/api/asset-folders/${folderId}/editor/preview/${key}`)
      setPhase("previewed")
    },
    onError: () => {
      setPhase("ready")
      setErrorMessage("Preview generation failed — check logs")
    },
  })

  const saveMutation = useMutation({
    mutationFn: () =>
      fetch(`/api/asset-folders/${folderId}/editor/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          previewKey,
          title: encodedTitle,
          ...(selectedSeasonNumber !== null ? { seasonNumber: selectedSeasonNumber } : {}),
        }),
      }).then(async (r) => {
        if (!r.ok) throw new Error(`${r.status}`)
        return r.json() as Promise<{ ok: boolean }>
      }),
    onMutate: () => { setPhase("saving"); setErrorMessage(null) },
    onSuccess: () => {
      if (selectedSeasonNumber !== null) {
        void queryClient.invalidateQueries({ queryKey: ["poster-info", folderId, dirTitle] })
      }
      void refreshCard(dirTitle)
      onOpenChange(false)
    },
    onError: () => {
      setPhase("previewed")
      setErrorMessage("Save failed — please try again")
    },
  })

  async function handleUpload(file: File, tab: "images" | "logos") {
    const blobUrl = URL.createObjectURL(file)
    if (tab === "images") setUploadingImage(true)
    else setUploadingLogo(true)

    try {
      const uploadKey = await uploadFileToKey(
        `/api/asset-folders/${folderId}/editor/upload`,
        file,
        file.name,
      )
      if (tab === "images") {
        if (selectedImage?.source === "upload") URL.revokeObjectURL(selectedImage.blobUrl)
        setSelectedImage({ source: "upload", uploadKey, blobUrl })
      } else {
        if (selectedLogo?.source === "upload") URL.revokeObjectURL(selectedLogo.blobUrl)
        setSelectedLogo({ source: "upload", uploadKey, blobUrl })
      }
    } catch {
      URL.revokeObjectURL(blobUrl)
      setErrorMessage("Upload failed")
    } finally {
      if (tab === "images") setUploadingImage(false)
      else setUploadingLogo(false)
    }
  }

  const filteredImages = React.useMemo(() => {
    const base = imageTypeFilter === "posters"
      ? (images?.posters ?? [])
      : (images?.backdrops ?? [])

    const afterTextless = textlessFilter ? base.filter((i) => i.isoLang === null) : base

    if (!isTv || !seasonImagesFilter) return afterTextless

    return afterTextless.filter(
      (i) => i.seasonNumber === null || i.seasonNumber === selectedSeasonNumber
    )
  }, [images, imageTypeFilter, textlessFilter, isTv, seasonImagesFilter, selectedSeasonNumber])

  const filteredLogos = React.useMemo(() => {
    return (images?.logos ?? []).filter((i) => i.fileType !== ".svg")
  }, [images])

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-6xl h-[85vh] flex flex-col p-0 gap-0">
        <DialogHeader className="p-4 sm:p-5 shrink-0">
          <div className="flex items-start gap-2">
            <DialogTitle className="flex-1 leading-snug text-balance">
              {info?.media?.title ?? dirTitle}
              {info?.media?.year && (
                <span className="text-muted-foreground font-normal ml-1.5">
                  {info.media.year}
                </span>
              )}
            </DialogTitle>
            {info?.match?.mediaType && (
              <Badge variant="secondary">
                {info.match.mediaType === "tv" ? "TV" : "Movie"}
              </Badge>
            )}
          </div>
          <DialogDescription className="mt-0.5 truncate text-xs">
            {info ? `${info.folderPath}/${info.dirTitle}` : `…/${dirTitle}`}
          </DialogDescription>
        </DialogHeader>

        <Separator className="shrink-0" />

        <div className="flex gap-4 flex-1 overflow-hidden p-4 sm:p-5">
          {/* Left column — image browser */}
          <div className="flex flex-col gap-3 w-[70%] min-w-0">
            {/* Template selector */}
            {templatesLoading ? (
              <Skeleton className="h-9 w-full" />
            ) : (
              <Popover open={templateOpen} onOpenChange={setTemplateOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    role="combobox"
                    aria-expanded={templateOpen}
                    className="w-full justify-between"
                  >
                    <span className="truncate">
                      {selectedTemplate?.name ?? "No template"}
                    </span>
                    <ChevronsUpDown data-icon="inline-end" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
                  <Command>
                    <CommandInput placeholder="Search templates..." />
                    <CommandList className="max-h-64" onWheel={(e) => e.stopPropagation()}>
                      <CommandEmpty>No templates found.</CommandEmpty>
                      <CommandGroup>
                        <CommandItem
                          value="No template"
                          data-checked={selectedTemplateId === ""}
                          onSelect={() => {
                            selectTemplate("")
                            setTemplateOpen(false)
                          }}
                        >
                          No template
                        </CommandItem>
                        {templates.map((t) => (
                          <CommandItem
                            key={t.id}
                            value={t.id}
                            keywords={[t.name]}
                            disabled={!!t.error}
                            data-checked={selectedTemplateId === t.id}
                            onSelect={() => {
                              selectTemplate(t.id)
                              setTemplateOpen(false)
                            }}
                          >
                            <PosterThumb
                              url={`/api/templates/${encodeURIComponent(t.id)}/thumb`}
                              title={t.name}
                            />
                            <div className="flex flex-col min-w-0">
                              <span className="truncate">{t.name}</span>
                              {(t.description || t.error) && (
                                <span
                                  className={cn(
                                    "text-xs truncate",
                                    t.error ? "text-destructive" : "text-muted-foreground",
                                  )}
                                >
                                  {t.error ?? t.description}
                                </span>
                              )}
                              {t.id.startsWith("local/") ? (
                                <Badge variant="default">Local</Badge>
                              ) : (
                                <Badge variant="secondary">{t.id.split("/").slice(1, 3).join("/")}</Badge>
                              )}
                            </div>
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            )}

            {/* Season selector — TV only */}
            {hasSeasonsForEditor && (
              <Select
                value={selectedSeasonNumber === null ? "show" : String(selectedSeasonNumber)}
                onValueChange={(v) =>
                  setSelectedSeasonNumber(v === "show" ? null : Number(v))
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="show">Show poster</SelectItem>
                    {seasonDisplayList.map((s) =>
                      s.type === "season" ? (
                        <SelectItem key={s.seasonNumber} value={String(s.seasonNumber)}>
                          <span className="flex w-full items-center gap-1.5">
                            {s.hasPoster ? (
                              <CheckCircle2 className="size-3.5 text-green-500 shrink-0" />
                            ) : (
                              <XCircle className="size-3.5 text-destructive shrink-0" />
                            )}
                            {s.name ?? `Season ${s.seasonNumber}`}
                            {s.tmdbVerified && (
                              <Badge variant="secondary" className="ml-auto text-[10px]">TMDB</Badge>
                            )}
                          </span>
                        </SelectItem>
                      ) : (
                        <SelectItem key={s.seasonNumber} value={String(s.seasonNumber)}>
                          <span className="text-muted-foreground">
                            Add Season {s.seasonNumber} poster
                          </span>
                        </SelectItem>
                      )
                    )}
                  </SelectGroup>
                </SelectContent>
              </Select>
            )}

            <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as "images" | "logos")}>
              <TabsList className="w-full">
                <TabsTrigger value="images" className="flex-1">
                  Images
                  {selectedImage !== null && (
                    <Check className="ml-1.5 size-3 text-green-500" />
                  )}
                </TabsTrigger>
                <TabsTrigger value="logos" className="flex-1">
                  Logos
                  {selectedLogo !== null && (
                    <Check className="ml-1.5 size-3 text-green-500" />
                  )}
                </TabsTrigger>
              </TabsList>
            </Tabs>

            {/* Filters */}
            <div className="flex items-center gap-2 shrink-0 min-h-8">
              {activeTab === "images" && (
                <ToggleGroup
                  type="single"
                  value={imageTypeFilter}
                  onValueChange={(v) => { if (v) setImageTypeFilter(v as "posters" | "backdrops") }}
                >
                  <ToggleGroupItem value="posters" size="sm">Posters</ToggleGroupItem>
                  <ToggleGroupItem value="backdrops" size="sm">Backdrops</ToggleGroupItem>
                </ToggleGroup>
              )}
              {activeTab === "images" && (
                <Toggle
                  pressed={textlessFilter}
                  onPressedChange={setTextlessFilter}
                  size="sm"
                >
                  Textless
                </Toggle>
              )}
              {activeTab === "images" && hasSeasonsForEditor && (
                <Toggle
                  pressed={seasonImagesFilter}
                  onPressedChange={setSeasonImagesFilter}
                  size="sm"
                >
                  {selectedSeasonNumber !== null ? "This season" : "Show only"}
                </Toggle>
              )}
              {activeTab === "logos" && (
                <Toggle
                  pressed={allLanguagesLogos}
                  onPressedChange={setAllLanguagesLogos}
                  size="sm"
                >
                  All Languages
                </Toggle>
              )}
            </div>

            {/* Scrollable grid */}
            <ScrollArea className="flex-1 min-h-0">
              <div className="@container p-1 pr-3">
              {imagesLoading ? (
                <div className="grid grid-cols-2 @[280px]:grid-cols-3 @[370px]:grid-cols-4 @[460px]:grid-cols-5 gap-2">
                  {Array.from({ length: 9 }).map((_, i) => (
                    <Skeleton key={i} className="aspect-[2/3] rounded-none" />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-2 @[280px]:grid-cols-3 @[370px]:grid-cols-4 @[460px]:grid-cols-5 gap-2">
                  {/* Upload card — always slot [0] */}
                  {activeTab === "images" ? (
                    <UploadCard
                      isUploading={uploadingImage}
                      selected={selectedImage}
                      onUpload={(file) => void handleUpload(file, "images")}
                    />
                  ) : (
                    <>
                      <UploadCard
                        isUploading={uploadingLogo}
                        selected={selectedLogo}
                        onUpload={(file) => void handleUpload(file, "logos")}
                      />
                      <NoneCard
                        isSelected={selectedLogo === null}
                        onSelect={() => {
                          if (selectedLogo?.source === "upload") {
                            URL.revokeObjectURL(selectedLogo.blobUrl)
                          }
                          setSelectedLogo(null)
                        }}
                      />
                    </>
                  )}

                  {/* TMDB thumbnails */}
                  {activeTab === "images" ? (
                    filteredImages.length === 0 && images !== undefined ? (
                      <div className="col-span-full">
                        <Empty>
                          {textlessFilter
                            ? "No textless results — try disabling the Textless filter"
                            : "No images available"}
                        </Empty>
                      </div>
                    ) : (
                      filteredImages.map((img) => (
                        <button
                          key={img.filePath}
                          onClick={() => setSelectedImage({ source: "tmdb", path: img.filePath })}
                          className={cn(
                            "aspect-[2/3] rounded-none overflow-hidden ring-2 transition-all",
                            selectedImage?.source === "tmdb" && selectedImage.path === img.filePath
                              ? "ring-primary"
                              : "ring-transparent hover:ring-muted-foreground"
                          )}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={`${imageTypeFilter === "backdrops" ? TMDB_THUMB_BASE_WIDE : TMDB_THUMB_BASE}${img.filePath}`}
                            className="w-full h-full object-cover"
                            alt=""
                            loading="lazy"
                          />
                        </button>
                      ))
                    )
                  ) : (
                    filteredLogos.length === 0 && images !== undefined ? (
                      <div className="col-span-full">
                        <Empty>
                          {allLanguagesLogos
                            ? "No logos available"
                            : "No logos found — try enabling All Languages"}
                        </Empty>
                      </div>
                    ) : (
                      filteredLogos.map((img) => (
                        <button
                          key={img.filePath}
                          onClick={() => setSelectedLogo({ source: "tmdb", path: img.filePath })}
                          className={cn(
                            "aspect-[2/3] rounded-none overflow-hidden ring-2 bg-muted/50 transition-all",
                            selectedLogo?.source === "tmdb" && selectedLogo.path === img.filePath
                              ? "ring-primary"
                              : "ring-transparent hover:ring-muted-foreground"
                          )}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={`${TMDB_THUMB_BASE}${img.filePath}`}
                            className="w-full h-full object-contain p-1"
                            alt=""
                            loading="lazy"
                          />
                        </button>
                      ))
                    )
                  )}
                </div>
              )}
              </div>
            </ScrollArea>
          </div>

          {/* Right column — preview */}
          <div className="flex flex-col gap-3 w-[30%] min-w-0">
            <p className="text-sm font-medium shrink-0">Preview</p>
            <div className="relative aspect-[2/3] w-full overflow-hidden rounded-none bg-muted">
              {previewUrl === null && originalImageError ? (
                <div className="absolute inset-0 flex items-center justify-center">
                  <ImageOff className="size-5 text-muted-foreground" aria-hidden="true" />
                </div>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={previewUrl ?? originalImageUrl}
                  className="w-full h-full object-cover"
                  alt="Poster preview"
                  onLoad={() => { if (previewUrl) setPreviewLoaded(true) }}
                  onError={() => { if (!previewUrl) setOriginalImageError(true) }}
                />
              )}
              {selectedImage !== null && (
                <div
                  className={cn(
                    "absolute inset-0",
                    ((phase === "previewed" && previewLoaded) || phase === "saving" || (phase === "generating" && previewUrl !== null)) && "invisible pointer-events-none",
                  )}
                >
                  <Cropper
                    image={cropperSrc!}
                    crop={crop}
                    zoom={zoom}
                    aspect={2 / 3}
                    maxZoom={5}
                    onCropChange={setCrop}
                    onZoomChange={setZoom}
                    onCropComplete={(_, pixels) => setCroppedAreaPixels(pixels)}
                    objectFit="vertical-cover"
                    style={{ mediaStyle: { maxWidth: "none" } }}
                    mediaProps={{ crossOrigin: "anonymous" }}
                  />
                </div>
              )}
              {phase === "generating" && (
                <div className="absolute inset-0 flex items-center justify-center bg-background/60">
                  <Spinner />
                </div>
              )}
            </div>
          </div>
        </div>

        <Separator className="shrink-0" />

        <DialogFooter className="p-4 sm:p-5 shrink-0 flex-col gap-3">
          {errorMessage && (
            <p className="text-sm text-destructive w-full text-right">{errorMessage}</p>
          )}
          <div className="flex gap-2 justify-end">
            {metadataOverrides !== null && (
              <Button
                variant="ghost"
                size="icon"
                aria-label="Clear value overrides"
                onClick={() => setMetadataOverrides(null)}
              >
                <X />
              </Button>
            )}
            <Button
              variant={metadataOverrides !== null ? "default" : "outline"}
              disabled={!selectedTemplateId}
              onClick={openOverridesDialog}
            >
              <SlidersHorizontal data-icon="inline-start" />
              Value overrides
            </Button>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              disabled={selectedImage === null || croppedAreaPixels === null || phase === "generating" || phase === "saving"}
              onClick={() => previewMutation.mutate()}
            >
              {phase === "generating" && <Spinner data-icon="inline-start" />}
              Generate Preview
            </Button>
            <Button
              disabled={phase !== "previewed"}
              onClick={() => saveMutation.mutate()}
            >
              {phase === "saving" && <Spinner data-icon="inline-start" />}
              Save
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <ValueOverridesDialog
      open={overridesDialogOpen}
      onClose={() => setOverridesDialogOpen(false)}
      onConfirm={(values) => {
        setMetadataOverrides(Object.keys(values).length > 0 ? values : null)
      }}
      initialValues={overrideInitialValues}
    />
    </>
  )
}
