# Reminder: `fetchRecentlyAdded` TV bug

**Context:** After completing plan `docs/superpowers/plans/2026-03-29-tv-folder-creation.md`.

## Problem

`fetchRecentlyAdded` in `lib/plex.ts` has the same root bug that `fetchPagedItems` had: it uses `type=2` (shows) for TV, but show items have no `Media.Part.file`. Every TV item is silently skipped — `plex-recently-added-sync` (`lib/plex-watcher.ts`) never creates or matches any TV show.

## Fix approach

- Switch TV from `type=2` to `type=4` (episodes) for file-path extraction — `dirNameFromFile` (added in this plan's task 1) already handles the correct depth
- Episode items carry **episode-level** TMDB GUIDs, not show-level — the same `grandparentRatingKey` join used in `fetchPlexTmdbMap` TV mode is needed to get the correct show TMDB ID, OR fall back to a TMDB title search when the episode-level GUID can't be resolved to a show
- Deduplication by show folder already exists in `fetchRecentlyAdded` (the `Set` filter) — remains correct

## ⚠️ Critical implementation note

**Pass 1 (show items, type=2) must NOT apply the `addedAt>>=` filter.** A show created months ago can have a brand-new episode added today — that show won't appear under `addedAt>=sinceSeconds`. Only Pass 2 (episode items, type=4) should carry the `addedAt` constraint. If the filter is accidentally applied to Pass 1, the `ratingKey → tmdbId` map will be empty for shows older than the sync window and all their recently-added episodes will be silently skipped.

## Reusable from this plan

- `fetchPlexPage` helper (raw fetch boilerplate)
- `dirNameFromFile` helper (dirname depth logic)
- Two-pass `grandparentRatingKey` pattern from `fetchPlexTmdbMap` TV mode

## Next step

New brainstorm → spec → plan.
