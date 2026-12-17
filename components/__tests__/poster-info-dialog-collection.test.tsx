// @vitest-environment jsdom
import * as React from "react"
import { vi, describe, it, expect, beforeAll, beforeEach } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"

vi.mock("@tanstack/react-query", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-query")>()
  return { ...actual, useQuery: vi.fn() }
})

vi.mock("@/hooks/use-dialog-auto-refresh", () => ({
  useDialogAutoRefresh: () => ({ isRefreshing: false, isError: false, retry: vi.fn() }),
}))

import { useQuery } from "@tanstack/react-query"
import { PosterInfoDialog } from "../poster-info-dialog"

type QueryResult = ReturnType<typeof useQuery>

function info(collection: { tmdbId: number | null } | null) {
  return {
    dirTitle: "Naruto Universe",
    folderLabel: "Anime",
    folderPath: "/assets/Anime",
    match: null,
    collection: collection && { id: "c1", tmdbId: collection.tmdbId, name: "Naruto Universe", overview: null, members: [] },
    media: null,
    seasons: [],
    syncedAt: null,
  }
}

function renderWith(data: ReturnType<typeof info>, onMatchClick = vi.fn()) {
  vi.mocked(useQuery).mockReturnValue({ data, isLoading: false, isError: false, dataUpdatedAt: 1 } as unknown as QueryResult)
  render(
    <PosterInfoDialog open onOpenChange={vi.fn()} folderId="f1" dirTitle="Naruto Universe" isMatched={false} onMatchClick={onMatchClick} />,
  )
  return onMatchClick
}

beforeAll(() => {
  global.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

beforeEach(() => vi.clearAllMocks())

describe("PosterInfoDialog — collections can be matched", () => {
  it("an unlinked collection says so and offers Match Collection", () => {
    const onMatchClick = renderWith(info({ tmdbId: null }))
    expect(screen.getByText("No TMDB collection match")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Match Collection" }))
    expect(onMatchClick).toHaveBeenCalledOnce()
  })

  it("a linked collection offers Fix Match", () => {
    renderWith(info({ tmdbId: 10 }))
    expect(screen.queryByText("No TMDB collection match")).toBeNull()
    expect(screen.getByRole("button", { name: "Fix Match" })).toBeTruthy()
  })

  it("a plain unmatched title still offers Match", () => {
    renderWith(info(null))
    expect(screen.getByText("No TMDB match")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Match" })).toBeTruthy()
  })
})
