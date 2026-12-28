import { fireEvent, render, screen } from "@testing-library/react"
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

describe("PosterCard — badge visibility", () => {
  it("renders year badge when cardWidth >= 200", () => {
    render(<PosterCard {...baseProps} cardWidth={200} year={2020} />, { wrapper })
    expect(screen.getByText("2020")).toBeInTheDocument()
  })

  it("hides year badge when cardWidth < 200", () => {
    render(<PosterCard {...baseProps} cardWidth={199} year={2020} />, { wrapper })
    expect(screen.queryByText("2020")).not.toBeInTheDocument()
  })

  it("hides season badge on collection cards", () => {
    render(
      <PosterCard
        {...baseProps}
        isCollection={true}
        numberOfSeasons={3}
        seasonPosterCount={1}
      />,
      { wrapper }
    )
    expect(screen.queryByText("1 / 3")).not.toBeInTheDocument()
  })

  it("renders season badge on non-collection cards", () => {
    render(
      <PosterCard
        {...baseProps}
        isCollection={false}
        numberOfSeasons={3}
        seasonPosterCount={1}
      />,
      { wrapper }
    )
    expect(screen.getByText("1 / 3")).toBeInTheDocument()
  })
})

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

describe("PosterCard — selecting", () => {
  it("toggles once per click and ignores the second click of a double-click", () => {
    const onToggleSelect = vi.fn()
    const { container } = render(<PosterCard {...baseProps} selectable onToggleSelect={onToggleSelect} />, { wrapper })
    const poster = container.querySelector(".cursor-pointer") as HTMLElement
    fireEvent.click(poster, { detail: 1 })
    fireEvent.click(poster, { detail: 2 })
    expect(onToggleSelect).toHaveBeenCalledTimes(1)
    fireEvent.click(poster, { detail: 1 })
    expect(onToggleSelect).toHaveBeenCalledTimes(2)
  })
})
