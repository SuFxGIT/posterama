import { render, screen } from "@testing-library/react"
import { TooltipProvider } from "@/components/ui/tooltip"
import { PosterCard } from "../poster-card"
import * as React from "react"

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <TooltipProvider>{children}</TooltipProvider>
)

const baseProps = {
  dirTitle: "Movie (2020)",
  displayTitle: "Movie",
  year: 2020,
  isMatched: false,
  isCollection: false,
  thumbUrl: "/thumb",
  cardWidth: 150,
  hasPoster: true,
}

describe("PosterCard — isRefreshing", () => {
  it("renders skeleton elements and hides card content when isRefreshing=true", () => {
    const { container } = render(<PosterCard {...baseProps} isRefreshing />)
    expect(container.querySelectorAll("[data-slot='skeleton']")).toHaveLength(3)
    expect(screen.queryByText("Movie")).not.toBeInTheDocument()
  })

  it("renders the display title when isRefreshing=false", () => {
    render(<PosterCard {...baseProps} isRefreshing={false} />, { wrapper })
    expect(screen.getByText("Movie")).toBeInTheDocument()
  })

  it("renders the display title when isRefreshing is not provided", () => {
    render(<PosterCard {...baseProps} />, { wrapper })
    expect(screen.getByText("Movie")).toBeInTheDocument()
  })

  it("skeleton image height matches cardWidth * 1.5", () => {
    const { container } = render(<PosterCard {...baseProps} cardWidth={200} isRefreshing />)
    const skeletons = container.querySelectorAll("[data-slot='skeleton']")
    const imgSkeleton = skeletons[0] as HTMLElement
    expect(imgSkeleton.style.height).toBe("300px")
  })
})
