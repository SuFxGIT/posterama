// @vitest-environment jsdom
import * as React from "react"
import { vi, describe, it, expect, beforeAll, beforeEach } from "vitest"
import { render, screen } from "@testing-library/react"

// Mock shadcn Select so items render as plain HTML (no Radix portal or open-state needed)
vi.mock("@/components/ui/select", () => ({
  Select: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectTrigger: ({ children }: { children: React.ReactNode }) => (
    <button role="combobox" aria-controls="select-content" aria-expanded={false}>{children}</button>
  ),
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectGroup: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectItem: ({ children, value }: { children: React.ReactNode; value: string }) => (
    <div role="option" aria-selected={false} data-value={value}>{children}</div>
  ),
}))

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

describe("PosterEditorDialog — season dropdown display", () => {
  it("shows 'Add Season 1 poster' when folderType=tv, info loaded, zero seasons", () => {
    vi.mocked(useQuery)
      .mockReturnValueOnce({ data: buildInfo([]), isLoading: false } as unknown as QueryResult)
      .mockReturnValue({ data: undefined, isLoading: false } as unknown as QueryResult)

    render(<PosterEditorDialog {...baseProps} folderType="tv" />)

    expect(screen.getByText("Add Season 1 poster")).toBeInTheDocument()
  })

  it("fills gap: shows 'Add Season 2 poster' when S1 and S3 exist", () => {
    const seasons: Season[] = [
      { seasonNumber: 1, name: "Season 1", hasPoster: true, tmdbVerified: true },
      { seasonNumber: 3, name: "Season 3", hasPoster: true, tmdbVerified: true },
    ]
    vi.mocked(useQuery)
      .mockReturnValueOnce({ data: buildInfo(seasons, "tv"), isLoading: false } as unknown as QueryResult)
      .mockReturnValue({ data: undefined, isLoading: false } as unknown as QueryResult)

    render(<PosterEditorDialog {...baseProps} />)

    expect(screen.getByText("Add Season 2 poster")).toBeInTheDocument()
    // Always appends next-season item after last known season
    expect(screen.getByText("Add Season 4 poster")).toBeInTheDocument()
  })

  it("shows TMDB badge on tmdbVerified seasons", () => {
    const seasons: Season[] = [
      { seasonNumber: 1, name: "Season 1", hasPoster: true, tmdbVerified: true },
    ]
    vi.mocked(useQuery)
      .mockReturnValueOnce({ data: buildInfo(seasons, "tv"), isLoading: false } as unknown as QueryResult)
      .mockReturnValue({ data: undefined, isLoading: false } as unknown as QueryResult)

    render(<PosterEditorDialog {...baseProps} />)

    expect(screen.getByText("TMDB")).toBeInTheDocument()
  })

  it("does NOT show TMDB badge on disk-only seasons", () => {
    const seasons: Season[] = [
      { seasonNumber: 1, name: null, hasPoster: true, tmdbVerified: false },
    ]
    vi.mocked(useQuery)
      .mockReturnValueOnce({ data: buildInfo(seasons, "tv"), isLoading: false } as unknown as QueryResult)
      .mockReturnValue({ data: undefined, isLoading: false } as unknown as QueryResult)

    render(<PosterEditorDialog {...baseProps} />)

    expect(screen.queryByText("TMDB")).not.toBeInTheDocument()
  })

  it("season dropdown is absent when folderType is undefined and match is null", () => {
    vi.mocked(useQuery)
      .mockReturnValueOnce({ data: buildInfo([]), isLoading: false } as unknown as QueryResult)
      .mockReturnValue({ data: undefined, isLoading: false } as unknown as QueryResult)

    render(<PosterEditorDialog {...baseProps} />)

    // "Add Season N poster" text is unique to the season dropdown — absent means hasSeasonsForEditor is false.
    // (Do NOT use queryByRole("combobox") — the template selector <Button role="combobox"> at line 586
    //  of poster-editor-dialog.tsx is always in the DOM and would cause a false positive.)
    expect(screen.queryByText(/Add Season \d+ poster/)).not.toBeInTheDocument()
  })
})
