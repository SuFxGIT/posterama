# Logo "None" Card — Design Spec

## Problem

The Logos tab in the Poster Editor dialog has no way to deselect a logo once one is chosen. The only available interactions are selecting a TMDB logo or uploading a file. There is no explicit "no logo" option.

## Goal

Add a pinned "None" card to the Logos tab grid that allows the user to explicitly clear their logo selection. The card is always visible at slot [1] (after the Upload card) and reflects the current unselected state.

---

## Design

### Grid order — Logos tab only

```
[Upload] [None] [TMDB logo 0] [TMDB logo 1] …
```

- Upload remains slot [0], consistent with the Images tab.
- None occupies slot [1].
- TMDB logos fill the remaining slots.
- The Images tab is **not changed**.

### "None" card appearance

- Same `aspect-[2/3]` dimensions as all other cards.
- Visual: dashed border (`Card` with `border-dashed`), centered `Ban` icon from lucide-react + `"No logo"` label in `text-xs text-muted-foreground`.
- Active ring: `ring-2 ring-primary` when `selectedLogo === null`.
- Hover ring: `ring-2 ring-transparent hover:ring-muted-foreground` when not selected (same as TMDB cards).
- Implemented as a `NoneCard` sub-component inside the dialog file (co-located, not extracted — single use).

### Initial state

`selectedLogo` initialises as `null`. On dialog open, the None card is pre-selected by default.

### Click behaviour

Clicking the None card:
1. Revokes the blob URL if `selectedLogo?.source === "upload"`.
2. Calls `setSelectedLogo(null)`.

### Phase reset on logo change

Any change to `selectedLogo` (including clearing it to `null`) while `phase === "previewed"` resets `phase` to `"ready"`. This matches the existing behaviour of the `useEffect` that watches `selectedImage`.

The existing effect:
```ts
React.useEffect(() => {
  if (phase === "previewed") {
    setPhase("ready")
    setPreviewKey(null)
    setPreviewUrl(null)
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [selectedImage])
```

A parallel effect for `selectedLogo` is added with the same body and the same eslint-disable comment.

### Selection indicator on Logos tab

The green `Check` indicator on the Logos tab currently shows when `selectedLogo !== null`. This remains correct — None selected means `null`, so the indicator disappears.

---

## Out of Scope

- No "None" card on the Images tab (generating a preview requires an image).
- No deselect-by-reclick toggle behaviour.
- No changes to the save or preview mutation logic.
