import { describe, it, expect } from "vitest"
import { splitTitle } from "@/lib/title-lines"

describe("splitTitle", () => {
  it.each([
    ["Fjord", ["Fjord", ""]],
    ["A Quiet Place", ["A Quiet Place", ""]],
    ["Swept from the Sea", ["Swept", "from the Sea"]],
    ["Mission: Impossible - Dead Reckoning", ["Mission: Impossible", "Dead Reckoning"]],
    ["The Lord of the Rings: The Return of the King", ["The Lord of the Rings", "The Return of the King"]],
    ["Once Upon a Time in Hollywood", ["Once Upon", "a Time in Hollywood"]],
    ["Harry Potter and the Philosopher's Stone", ["Harry Potter", "and the Philosopher's Stone"]],
    ["Everything Everywhere All at Once", ["Everything", "Everywhere All at Once"]],
    ["The Good, the Bad and the Ugly", ["The Good,", "the Bad and the Ugly"]],
    [null, ["", ""]],
  ] as const)("%s", (title, want) => {
    expect(splitTitle(title)).toEqual(want)
  })
})
