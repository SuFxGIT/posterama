// @vitest-environment jsdom
import * as React from "react"
import { vi, describe, it, expect, beforeAll, beforeEach } from "vitest"
import { fireEvent, render, screen, within } from "@testing-library/react"

vi.mock("@tanstack/react-query", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-query")>()
  return {
    ...actual,
    useQuery: vi.fn(),
    useMutation: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
    useQueryClient: vi.fn(() => ({ invalidateQueries: vi.fn() })),
  }
})

vi.mock("react-dropzone", () => ({
  useDropzone: () => ({
    getRootProps: () => ({}),
    getInputProps: () => ({}),
    isDragActive: false,
  }),
}))

vi.mock("react-easy-crop", () => ({
  default: () => <div data-testid="cropper" />,
}))

vi.mock("@/components/poster-loading-context", () => ({
  usePosterLoading: () => ({ refreshCard: vi.fn() }),
}))

vi.mock("@/lib/constants", () => ({
  TMDB_THUMB_BASE: "https://image.tmdb.org/t/p/w185",
  TMDB_THUMB_BASE_WIDE: "https://image.tmdb.org/t/p/w300",
  TMDB_IMAGE_BASE: "https://image.tmdb.org/t/p/original",
}))

import { useQuery } from "@tanstack/react-query"
import { PosterEditorDialog } from "../poster-editor-dialog"

type QueryResult = ReturnType<typeof useQuery>

type Season = {
  seasonNumber: number
  name: string | null
  hasPoster: boolean
  tmdbVerified: boolean
}

function buildInfo(seasons: Season[], mediaType?: "tv" | "movie") {
  return {
    dirTitle: "The Wire (2002)",
    folderLabel: "TV",
    folderPath: "/media/tv",
    match: mediaType
      ? { tmdbId: 1234, mediaType, matchSource: null, matchedAt: 0 }
      : null,
    collection: null,
    media: null,
    seasons,
    syncedAt: null,
  }
}

const baseProps = {
  open: true,
  onOpenChange: vi.fn(),
  folderId: "f1",
  dirTitle: "The Wire (2002)",
}

beforeAll(() => {
  // jsdom 29 does not implement ResizeObserver (used by Radix ScrollArea inside DialogContent)
  // or scrollIntoView (used by Radix Select). Stub both so tests don't crash before any assertion.
  global.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Element.prototype.scrollIntoView = () => {}
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(useQuery).mockReturnValue({ data: undefined, isLoading: false } as unknown as QueryResult)
  vi.spyOn(Storage.prototype, "getItem").mockReturnValue(null)
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {})
})

const one = (info: ReturnType<typeof buildInfo>) =>
  vi.mocked(useQuery).mockImplementation(((opts: { queryKey: unknown[] }) =>
    (opts.queryKey[0] === "poster-info"
      ? { data: info, isLoading: false, dataUpdatedAt: 1 }
      : { data: undefined, isLoading: false }) as unknown as QueryResult) as unknown as typeof useQuery)

describe("PosterEditorDialog — season tiles", () => {
  it("offers only the show poster when folderType=tv and no seasons are known", () => {
    one(buildInfo([]))
    render(<PosterEditorDialog {...baseProps} folderType="tv" />)
    expect(screen.getByRole("radio", { name: "Show poster" })).toHaveAttribute("aria-checked", "true")
    expect(within(screen.getByRole("radiogroup", { name: "Poster to edit" })).getAllByRole("radio")).toHaveLength(1)
  })

  it("lists only real seasons: no tiles for gaps or a next season", () => {
    one(buildInfo([
      { seasonNumber: 0, name: "Specials", hasPoster: true, tmdbVerified: true },
      { seasonNumber: 1, name: "Season 1", hasPoster: true, tmdbVerified: true },
      { seasonNumber: 3, name: "Season 3", hasPoster: false, tmdbVerified: true },
    ], "tv"))
    render(<PosterEditorDialog {...baseProps} />)
    expect(within(screen.getByRole("radiogroup", { name: "Poster to edit" })).getAllByRole("radio"))
      .toHaveLength(4)   // Show, Specials, S1, S3
    expect(screen.getByRole("radio", { name: /Season 3: no poster yet/ })).toBeInTheDocument()
    expect(screen.queryByRole("radio", { name: /Season 2/ })).toBeNull()
    expect(screen.queryByRole("radio", { name: /Season 4/ })).toBeNull()
  })

  it("shows a season's current poster and its TMDB name, and says what's being edited", () => {
    one(buildInfo([{ seasonNumber: 2, name: "The Swamp Arc", hasPoster: true, tmdbVerified: true }], "tv"))
    render(<PosterEditorDialog {...baseProps} />)
    const tile = () => screen.getByRole("radio", { name: "Season 2 · The Swamp Arc" })
    expect(tile().querySelector("img")?.getAttribute("src")).toBe("/api/asset-folders/f1/thumb/The%20Wire%20(2002)/season/2?v=1")
    fireEvent.click(tile())
    expect(tile()).toHaveAttribute("aria-checked", "true")
    expect(screen.getByText("Season 2 · The Swamp Arc")).toBeInTheDocument()
  })

  it("marks seasons that are only on disk", () => {
    one(buildInfo([{ seasonNumber: 1, name: null, hasPoster: true, tmdbVerified: false }], "tv"))
    render(<PosterEditorDialog {...baseProps} />)
    const tile = screen.getByRole("radio", { name: "Season 1 (not on TMDB)" })
    expect(within(tile).getByText("Not on TMDB")).toBeInTheDocument()
  })

  it("has no season tiles when folderType is undefined and match is null", () => {
    one(buildInfo([]))
    render(<PosterEditorDialog {...baseProps} />)
    expect(screen.queryByRole("radiogroup", { name: "Poster to edit" })).not.toBeInTheDocument()
  })
})
