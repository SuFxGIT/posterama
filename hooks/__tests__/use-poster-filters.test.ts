import { renderHook, act } from "@testing-library/react"
import { usePosterFilters } from "../use-poster-filters"
import type { PosterItem } from "@/lib/posters"

const make = (overrides: Partial<PosterItem>): PosterItem => ({
  dirTitle: "Movie (2020)",
  displayTitle: "Movie",
  year: 2020,
  isMatched: false,
  isCollection: false,
  hasPoster: true,
  hasOriginal: false,
  inCollection: false,
  thumbUrl: "/thumb",
  modifiedAt: 1000,
  ...overrides,
})

const matched    = make({ displayTitle: "Matched",    isMatched: true,  isCollection: false, hasPoster: true  })
const unmatched  = make({ displayTitle: "Unmatched",  isMatched: false, isCollection: false, hasPoster: true  })
const collection = make({ displayTitle: "Collection", isMatched: true,  isCollection: true,  hasPoster: true  })
const missing    = make({ displayTitle: "Missing",    isMatched: false, isCollection: false, hasPoster: false })

const all = [matched, unmatched, collection, missing]

describe("usePosterFilters", () => {
  // Filter state persists in sessionStorage; start every test clean.
  beforeEach(() => sessionStorage.clear())

  it("typeFilter=title filters to non-collections only", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    act(() => result.current.setTypeFilter("title"))
    expect(result.current.displayPosters).toEqual([matched, missing, unmatched]) // A→Z
  })

  it("restores filters per folder from sessionStorage", () => {
    const first = renderHook(() => usePosterFilters(all, "folder-a"))
    act(() => first.result.current.setMatchFilter("unmatched"))
    first.unmount()

    const again = renderHook(() => usePosterFilters(all, "folder-a"))
    expect(again.result.current.matchFilter).toBe("unmatched")

    const other = renderHook(() => usePosterFilters(all, "folder-b"))
    expect(other.result.current.matchFilter).toBeNull()
  })

  it("clearFilters keeps the sort order", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    act(() => { result.current.setSortKey("desc"); result.current.setTypeFilter("collection") })
    act(() => result.current.clearFilters())
    expect(result.current.sortKey).toBe("desc")
    expect(result.current.typeFilter).toBeNull()
  })
  it("returns all posters by default", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    expect(result.current.displayPosters).toHaveLength(4)
  })

  it("matchFilter=matched filters to matched only", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    act(() => result.current.setMatchFilter("matched"))
    expect(result.current.displayPosters).toEqual(
      expect.arrayContaining([matched, collection])
    )
    expect(result.current.displayPosters).toHaveLength(2)
  })

  it("matchFilter=unmatched filters to unmatched only", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    act(() => result.current.setMatchFilter("unmatched"))
    expect(result.current.displayPosters).toEqual(
      expect.arrayContaining([unmatched, missing])
    )
    expect(result.current.displayPosters).toHaveLength(2)
  })

  it("typeFilter=collection filters to collections only", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    act(() => result.current.setTypeFilter("collection"))
    expect(result.current.displayPosters).toEqual([collection])
  })

  it("posterFilter=has-poster filters to items with poster", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    act(() => result.current.setPosterFilter("has-poster"))
    expect(result.current.displayPosters).toHaveLength(3)
    expect(result.current.displayPosters).not.toContain(missing)
  })

  it("posterFilter=missing filters to items without poster", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    act(() => result.current.setPosterFilter("missing"))
    expect(result.current.displayPosters).toEqual([missing])
  })

  it("ANDs across dimensions: unmatched + missing-poster = [missing]", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    act(() => {
      result.current.setMatchFilter("unmatched")
      result.current.setPosterFilter("missing")
    })
    expect(result.current.displayPosters).toEqual([missing])
  })

  it("ANDs across dimensions: matched + collection = collection only", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    act(() => {
      result.current.setMatchFilter("matched")
      result.current.setTypeFilter("collection")
    })
    expect(result.current.displayPosters).toEqual([collection])
  })

  it("isFiltered is false by default", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    expect(result.current.isFiltered).toBe(false)
  })

  it("isFiltered is true when any filter is active", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    act(() => result.current.setMatchFilter("matched"))
    expect(result.current.isFiltered).toBe(true)
  })

  it("clearFilters resets all state", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    act(() => {
      result.current.setSearchQuery("foo")
      result.current.setMatchFilter("matched")
      result.current.setTypeFilter("collection")
      result.current.setPosterFilter("has-poster")
    })
    act(() => result.current.clearFilters())
    expect(result.current.searchQuery).toBe("")
    expect(result.current.matchFilter).toBeNull()
    expect(result.current.typeFilter).toBeNull()
    expect(result.current.posterFilter).toBeNull()
    expect(result.current.isFiltered).toBe(false)
  })

  it("search filters by displayTitle (case-insensitive)", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    act(() => result.current.setSearchQuery("coll"))
    expect(result.current.displayPosters).toEqual([collection])
  })

  it("hideInCollections hides member titles but keeps the collections", () => {
    const member = make({ displayTitle: "Member", isMatched: true, inCollection: true })
    const { result } = renderHook(() => usePosterFilters([...all, member]))
    expect(result.current.displayPosters).toContain(member)
    act(() => result.current.setHideInCollections(true))
    expect(result.current.isFiltered).toBe(true)
    expect(result.current.displayPosters).toEqual([collection, matched, missing, unmatched])
    act(() => result.current.clearFilters())
    expect(result.current.hideInCollections).toBe(false)
    expect(result.current.displayPosters).toContain(member)
  })

  it("reads filters saved before hideInCollections existed", () => {
    sessionStorage.setItem("posterama:filters:old", JSON.stringify({
      searchQuery: "", sortKey: "asc", matchFilter: "matched", typeFilter: null, posterFilter: null,
    }))
    const { result } = renderHook(() => usePosterFilters(all, "old"))
    expect(result.current.matchFilter).toBe("matched")
    expect(result.current.hideInCollections).toBe(false)
  })
})
