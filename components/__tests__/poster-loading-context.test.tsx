import { renderHook } from "@testing-library/react"
import { usePosterLoading, PosterLoadingContext } from "../poster-loading-context"
import * as React from "react"

describe("usePosterLoading", () => {
  it("throws when used outside PosterLoadingContext", () => {
    expect(() => renderHook(() => usePosterLoading())).toThrow(
      "usePosterLoading must be used within PosterGrid"
    )
  })

  it("returns the context value when used inside PosterLoadingContext", () => {
    const refreshCard = vi.fn().mockResolvedValue(undefined)
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <PosterLoadingContext.Provider value={{ refreshCard }}>
        {children}
      </PosterLoadingContext.Provider>
    )
    const { result } = renderHook(() => usePosterLoading(), { wrapper })
    expect(result.current.refreshCard).toBe(refreshCard)
  })
})
