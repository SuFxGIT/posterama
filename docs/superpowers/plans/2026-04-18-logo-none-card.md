# Logo "None" Card Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a pinned "None" card at slot [1] of the Logos tab grid so users can explicitly clear their logo selection.

**Architecture:** A `NoneCard` sub-component is co-located in `poster-editor-dialog.tsx`, rendered only in the Logos tab between the `UploadCard` and TMDB logo items. A new `useEffect` mirrors the existing phase-reset effect but watches `selectedLogo`.

**Tech Stack:** React, lucide-react (`Ban`), shadcn/ui (`Card`, `CardContent`), Tailwind v4

---

## Files

- Modify: `components/poster-editor-dialog.tsx`
  - Add `NoneCard` sub-component (before `toPayloadImage`)
  - Add `Ban` to lucide-react import
  - Add `useEffect` for `selectedLogo` phase reset
  - Insert `NoneCard` at slot [1] in Logos tab grid

---

### Task 1: Implement `NoneCard` and wire it into the Logos tab

**Skills:** `shadcn`, `next-best-practices`

**Files:**
- Modify: `components/poster-editor-dialog.tsx`

- [ ] **Step 1: Load skills**

  Read the following skills in full before proceeding:
  - `.agents/skills/shadcn/SKILL.md`
  - `.agents/skills/next-best-practices/SKILL.md`

- [ ] **Step 2: Add `Ban` to the lucide-react import**

  Current line in `poster-editor-dialog.tsx`:
  ```ts
  import { Check, Upload } from "lucide-react"
  ```
  Change to:
  ```ts
  import { Ban, Check, Upload } from "lucide-react"
  ```

- [ ] **Step 3: Add `NoneCard` sub-component**

  Insert the following before the `toPayloadImage` function:

  ```tsx
  type NoneCardProps = {
    isSelected: boolean
    onSelect: () => void
  }

  function NoneCard({ isSelected, onSelect }: NoneCardProps) {
    return (
      <button
        aria-label="No logo"
        onClick={onSelect}
        className={cn(
          "aspect-[2/3] rounded overflow-hidden ring-2 transition-all",
          isSelected
            ? "ring-primary"
            : "ring-transparent hover:ring-muted-foreground"
        )}
      >
        <Card className="h-full border-dashed rounded-none">
          <CardContent className="h-full flex flex-col items-center justify-center gap-1.5 p-2">
            <Ban className="text-muted-foreground size-5" />
            <span className="text-xs text-muted-foreground text-center leading-tight">No logo</span>
          </CardContent>
        </Card>
      </button>
    )
  }
  ```

- [ ] **Step 4: Add `useEffect` for `selectedLogo` phase reset**

  After the existing phase-reset effect that watches `selectedImage` (lines ~196–204), add a parallel one for `selectedLogo`:

  ```ts
  React.useEffect(() => {
    if (phase === "previewed") {
      setPhase("ready")
      setPreviewKey(null)
      setPreviewUrl(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLogo])
  ```

- [ ] **Step 5: Insert `NoneCard` at slot [1] in the Logos tab grid**

  In the Logos tab branch, the current grid order is `[UploadCard] [TMDB logos…]`.

  Find the logos `UploadCard` callsite:
  ```tsx
                  ) : (
                    <UploadCard
                      isUploading={uploadingLogo}
                      selected={selectedLogo}
                      onUpload={(file) => void handleUpload(file, "logos")}
                    />
                  )}
  ```

  Add `NoneCard` immediately after it (inside the same grid, before the TMDB logos map):

  ```tsx
                  ) : (
                    <>
                      <UploadCard
                        isUploading={uploadingLogo}
                        selected={selectedLogo}
                        onUpload={(file) => void handleUpload(file, "logos")}
                      />
                      <NoneCard
                        isSelected={selectedLogo === null}
                        onSelect={() => {
                          if (selectedLogo?.source === "upload") {
                            URL.revokeObjectURL(selectedLogo.blobUrl)
                          }
                          setSelectedLogo(null)
                        }}
                      />
                    </>
                  )}
  ```

- [ ] **Step 6: Verify no TypeScript errors**

  Run:
  ```bash
  npm run typecheck 2>&1 | tail -20
  ```
  Expected: `Found 0 errors`.

- [ ] **Step 7: Commit**

  ```bash
  git add components/poster-editor-dialog.tsx
  git commit -m "feat: add None card to logos tab for deselecting logo"
  ```
