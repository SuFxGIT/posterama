<p align="center">
  <img src="public/icon.png" width="96" alt="Posterama logo">
</p>

<h1 align="center">Posterama</h1>

<p align="center">
  A self-hosted poster studio for Plex. Browse every poster in your asset folders, restyle one
  or a whole collection with templates, and put the original back whenever you like.
</p>

<p align="center">
  <a href="https://buymeacoffee.com/sufx"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy me a coffee" height="48"></a>
</p>

<p align="center">
  <img src="docs/screenshots/bulk.jpg" alt="Applying the Float template to every title in the Alien collection, with a preview of each poster" width="900">
</p>

## What it does

Posterama works on [Kometa](https://kometa.wiki)-style asset folders
(`Title (Year)/poster.jpg`, `Season01.jpg`, collection folders) and keeps them matched
to Plex and TMDB.

- **See every poster.** A fast poster grid for movie, TV and collection folders, with
  search, sort and filters for matched, unmatched, missing posters, titles, collections
  and titles that already belong to a collection.
- **Restyle one poster.** Pick a TMDB poster or backdrop and a logo, crop it, choose a
  template and see the result before you save.
- **Restyle a whole collection.** Right-click a collection and apply a template to every
  title in it, or select the titles you want. Posterama previews the posters first, then
  does the work in the background.
- **Never lose an original.** The first time a poster is replaced, the original is kept.
  Right-click → **Restore Original Poster** puts it back.
- **Use shared templates.** Templates are plain YAML on top of ImageMagick, loaded from a
  local folder or any git repository, so you can share them or write your own.
- **Browse the community.** The Community tab lists template repos people share on GitHub,
  with thumbnails, and adds one in a click.
- **Stay in sync.** Plex and TMDB matching, collection sync, recently added titles and a
  scheduler for every background task.
- **Keep the asset folders tidy.** **Housekeeping** lists folders nothing uses: posters in a
  folder Kometa doesn't read (merge them into the one it does), same-title duplicates,
  empty leftovers and folders no Plex title matches. Trashed folders can be restored for
  30 days. **Create Missing Asset Folders** makes an empty folder for every Plex title and
  collection that has none, named the way Kometa reads it.

## Templates

15 ready-made, design-only templates live in
[posterama/posterama-templates](https://github.com/posterama/posterama-templates). Add that repo
under **Repositories** and they show up in every template picker.

<p align="center">
  <img src="docs/screenshots/templates-gallery.jpg" alt="All 15 default templates" width="900">
</p>

The Collection template shows the collection's name or logo with a COLLECTION label. A
collection without a logo of its own borrows one from the film that carries its name. More
packs, such as [DarkMatte Variations](https://github.com/SuFxGIT/darkmatte-variations) and
[Musikmann Variations](https://github.com/SuFxGIT/musikmann-variations), are one click away in
the Community tab.

To make your own, click **Use this template** on the starter repo
[SuFxGIT/posterama-templates](https://github.com/SuFxGIT/posterama-templates) and follow its
[sharing guide](https://github.com/SuFxGIT/posterama-templates/blob/main/SHARING.md). With the
`posterama-templates` topic, your repo shows up in everyone's Community tab. The full reference is the
[template authoring guide](docs/guides/template-authoring.md).

## Screenshots

| | |
|---|---|
| <img src="docs/screenshots/dashboard.jpg" alt="Dashboard"> | <img src="docs/screenshots/grid.jpg" alt="Poster grid"> |
| **Dashboard.** Poster coverage, matching and what is still missing in each folder | **Poster grid.** Search, filters and card sizes for thousands of posters |
| <img src="docs/screenshots/editor.jpg" alt="Poster editor"> | <img src="docs/screenshots/bulk.jpg" alt="Bulk apply"> |
| **Editor.** Pick a textless poster and a logo, preview the template, save | **Bulk apply.** One template across a whole collection, previewed first |
| <img src="docs/screenshots/templates.jpg" alt="Templates"> | <img src="docs/screenshots/templates-gallery.jpg" alt="Template gallery"> |
| **Templates.** Local and repository templates side by side | **Gallery.** Every template in the shared repository |

## Install

### Docker Compose

```yaml
services:
  posterama:
    image: ghcr.io/sufxgit/posterama:latest
    container_name: posterama
    user: "99:100"
    ports:
      - "5174:5174"
    volumes:
      - /path/to/config:/config        # database, thumbnails, templates, kept originals
      - /path/to/assets:/assets:rw     # your poster asset folders
    environment:
      - TZ=Etc/UTC
      - LOG_LEVEL=info
    restart: unless-stopped
```

Change the paths on the left to yours, run `docker compose up -d` and open
`http://<your-server>:5174`. The same file is in the repo as
[`docker-compose.yml`](docker-compose.yml).

### Unraid

Copy the template, then add it from **Docker → Add Container → Template**:

```bash
cp unraid/posterama.xml /boot/config/plugins/dockerMan/templates-user/my-Posterama.xml
```

### Folders

| Container path | What to map it to |
|---|---|
| `/assets` | The folder that holds your asset folders. Must be writable. |
| `/config` | Posterama's database, thumbnail cache, templates and kept originals. |

Run it as `99:100` on Unraid, so saved posters belong to `nobody:users`.

> [!TIP]
> Try Posterama on a copy of your asset folder first. Templates and bulk apply write real
> poster files.

## First run

1. Open **Settings** and enter your **Plex URL**, **Plex token** and **TMDB API key**.
2. Under **System → Asset Folders**, add each asset folder (a folder under `/assets`) with
   its label and type.
3. Under **Repositories**, add `https://github.com/posterama/posterama-templates` for the
   ready-made templates.
4. Open a folder. Posterama scans it, matches each title and builds thumbnails.

## Using it

- **Edit one poster.** Click a poster, pick an image and a logo, choose a template, click
  **Generate Preview**, then **Save**.
- **Apply to a collection.** Right-click a collection → **Apply Template to Titles in
  Collection…**. Choose a template, and whether to start from a clean textless TMDB poster
  or the current poster. Check the previews, then apply.
- **Apply to a selection.** Click **Select**, tick titles (or **Select All Shown** after
  filtering), then **Apply Template…**.
- **Season posters.** In a TV library, bulk apply can do **Show posters**, **Shows +
  seasons** or **Seasons only**. Each aired season gets its own poster (its textless TMDB
  season art, else the show's), and templates print `seasonLabel` on it: "Season 1",
  "Specials". One season at a time: pick it in the editor's season menu.
- **Undo.** Right-click a poster → **Restore Original Poster**.
- **Tidy up.** **Housekeeping** → tick folders → **Merge** or **Move to trash**. Empty and
  misplaced folders start ticked; folders holding posters are your call. Mount a trash
  folder at `/trash` (outside the assets folder: Kometa searches several levels deep).
- **Follow progress.** Bulk jobs run in the background. **Activity** shows what is
  running and everything Posterama has changed.

## Development

Node 24 on glibc, not Alpine: better-sqlite3 and sharp are native modules.

```bash
npm ci
npm run dev        # http://localhost:5174
npm run typecheck
npm test
npm run build
```

`docker-compose.dev.yml` runs the dev server in a container with the source mounted.

Built with Next.js 16 (App Router), TypeScript, shadcn/ui and Tailwind v4, TanStack Query,
drizzle-orm with better-sqlite3, sharp and ImageMagick.

Every push to `main` builds `ghcr.io/sufxgit/posterama:latest` and a commit-sha tag. Tag
`v1.2.3` to also publish `1.2.3`, `1.2` and `1`.

## Credits

Posterama was started by [Alsharad](https://github.com/Alsharad) and is continued here
with permission. Posters, logos and metadata come from
[TMDB](https://www.themoviedb.org). This product uses the TMDB API but is not endorsed or
certified by TMDB.

## Support

If Posterama saves you time, you can [buy me a coffee](https://buymeacoffee.com/sufx).
Bugs and ideas go to [Issues](https://github.com/SuFxGIT/posterama/issues).
