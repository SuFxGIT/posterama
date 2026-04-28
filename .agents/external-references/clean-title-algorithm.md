# CleanTitle Algorithm

Ported from [Radarr `FileNameBuilder.cs`](../.external-references/Radarr/src/NzbDrone.Core/Organizer/FileNameBuilder.cs). Implemented in [`src/naming.py`](../src/naming.py).

---

## Steps

### 1. `clean_title(title)` — punctuation + diacritics

Applied in this order:

1. Replace `&` → `and`
2. Replace `/` → ` ` (space)
3. Strip characters matching `ScenifyRemoveChars` — three groups:
   - **Surrounded by spaces** — remove: `, < > / \ ; : ' ' (U+2019) " \` | ~ ! ? @ $ % ^ * - _ =`
   - **End-of-word** (before space, end of string, or contractions like `'s` `'m` `'t` `'ve` `'ll` `'d` `'re`) — remove: `' ' (U+2019) \` : ? ,`
   - **Always** — remove: `( ) [ ] { }`
4. Strip diacritics — Unicode NFD decomposition, drop combining marks (é→e, ü→u, ñ→n, etc.)

> **Note:** Prior to this fix, the Python port had two bugs vs Radarr: missing U+2019 curly apostrophe in both groups, and `\\?` (optional backslash) instead of `\?` (literal `?`) in group 2. Both are now corrected.

### 2. `clean_folder_name(name)` — separator cleanup

Applied after `clean_title` when building folder names:

1. Collapse repeated separators: `--` → `-`, `  ` → ` `, `..` → `.` etc.
2. Strip leading/trailing spaces and dots

---

## Examples

| Input | Output (after `clean_title` + `clean_folder_name`) |
|-------|--------|
| `Yellowjackets (2021) - Specials` | `Yellowjackets 2021 Specials` |
| `Schitt's Creek (2015)` | `Schitts Creek 2015` |
| `Résistance (2020)` | `Resistance 2020` |
| `Marvel's Agents of S.H.I.E.L.D. (2013)` | `Marvels Agents of S.H.I.E.L.D. 2013` |
| `She-Hulk: Attorney at Law (2022)` | `She-Hulk Attorney at Law 2022` |
| `DC's Legends of Tomorrow (2016)` | `DCs Legends of Tomorrow 2016` |

---

## Folder name output

`build_folder_name(folder_format, title, year)` applies both steps:

```
"{CleanTitle} ({Release Year})" + "Yellowjackets (2021) - Specials" + ""
→ clean_title("Yellowjackets (2021) - Specials")
→ "Yellowjackets 2021 Specials"
→ clean_folder_name("Yellowjackets 2021 Specials ()")
→ "Yellowjackets 2021 Specials ()"
```
