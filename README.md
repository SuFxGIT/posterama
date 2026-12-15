# Posterama

Self-hosted poster manager for Plex libraries. Point it at your Kometa-style asset folders
(`<Title (Year)>/poster.*`, `Season01.*`, collection folders) and it scans them, matches each
folder to Plex and TMDB, and shows everything in a fast virtualised poster grid.

Originally written by [Alsharad](https://github.com/Alsharad); continued here with his permission.

## Features

- **Poster grid** for movie, TV and collection folders: search, filters, sort, adjustable card size
- **Matching** against Plex libraries and TMDB, with matched / unmatched / missing-poster counts
- **Poster editor**: pick TMDB posters, backdrops and logos, crop, and render through templates
  (ImageMagick) with a live preview; per-season posters for TV; value overrides for unmatched items
- **Bulk templates**: apply a template to a whole Plex collection (right-click → Apply Template to
  Collection) or to any selection (Select), starting from a clean textless TMDB poster or the original
  poster, with a preview first
- **Originals kept**: the first time Posterama replaces a poster it keeps the original in
  `/config/originals`; right-click → Restore Original Poster puts it back
- **Templates** loaded from local folders or git template repositories
  (see [docs/guides/template-authoring.md](docs/guides/template-authoring.md))
- **Plex sync**: recently added, collection sync into asset folders
- **Scheduler** for sync, Plex, cache and repo tasks; cached WebP thumbnails via sharp

## Run with Docker

```yaml
services:
  posterama:
    image: ghcr.io/sufxgit/posterama:latest
    container_name: posterama
    ports:
      - "5174:5174"
    volumes:
      - /path/to/config:/config        # database, thumbnails, templates
      - /path/to/assets:/assets:rw     # your poster asset folders
    environment:
      TZ: UTC
      LOG_LEVEL: info
    user: "99:100"
    restart: unless-stopped
```

Then open `http://<host>:5174`, add your Plex and TMDB details in Settings, and register asset
folders (paths under `/assets`). An Unraid template is in [unraid/posterama.xml](unraid/posterama.xml).

## Development

Node 24 (glibc, not Alpine: better-sqlite3 and sharp are native modules).

```bash
npm ci
npm run dev        # http://localhost:5174
npm run typecheck
npm test
npm run build
```

`docker-compose.dev.yml` runs the dev server in a container with the source mounted.

Stack: Next.js 16 (App Router), TypeScript, shadcn/ui + Tailwind v4, TanStack Query,
drizzle-orm + better-sqlite3, sharp, ImageMagick.

## Releases

Every push to `main` builds `ghcr.io/sufxgit/posterama:latest` (and a commit-sha tag) via
GitHub Actions. Tag `v1.2.3` to also publish `1.2.3`, `1.2` and `1`.
