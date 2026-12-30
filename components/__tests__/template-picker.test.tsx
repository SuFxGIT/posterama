import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import * as React from "react"
import { TemplatePicker, type TemplateEntry } from "../template-picker"

// jsdom lacks these; cmdk and the popover use them
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
Element.prototype.scrollIntoView ??= function () {}

const templates: TemplateEntry[] = [
  { id: "repos/a/b/Alpha", name: "Alpha" },
  { id: "repos/a/b/Beta", name: "Beta", favorite: true },
]

function setup(onChange = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  qc.setQueryData(["templates"], templates)
  const fetchMock = vi.fn(() => Promise.resolve(new Response(JSON.stringify({ ok: true }))))
  vi.stubGlobal("fetch", fetchMock)
  render(
    <QueryClientProvider client={qc}>
      <TemplatePicker value="" onChange={onChange} />
    </QueryClientProvider>,
  )
  fireEvent.click(screen.getByRole("combobox"))
  return { qc, fetchMock, onChange }
}

describe("TemplatePicker favourites", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("lists favourites first, under their own heading", () => {
    setup()
    const group = screen.getByText("Favourites").closest("[cmdk-group]") as HTMLElement
    expect(within(group).getByText("Beta")).toBeInTheDocument()
    expect(within(group).queryByText("Alpha")).toBeNull()
    expect(screen.getByText("All templates")).toBeInTheDocument()
  })

  it("stars a template without choosing it", async () => {
    const { fetchMock, onChange, qc } = setup()
    fireEvent.click(screen.getByRole("button", { name: "Add Alpha to favourites" }))
    expect(onChange).not.toHaveBeenCalled()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(fetchMock).toHaveBeenCalledWith("/api/template-favorites", expect.objectContaining({ method: "POST" }))
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string))
      .toEqual({ templateId: "repos/a/b/Alpha", favorite: true })
    expect(qc.getQueryData<TemplateEntry[]>(["templates"])?.find((t) => t.id === "repos/a/b/Alpha")?.favorite).toBe(true)
  })
})
