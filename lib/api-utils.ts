import { join, sep } from "path"

type TitleSanitizeOk = { ok: true; decodedTitle: string; titleDir: string }
type TitleSanitizeErr = { ok: false; status: 400 | 403 }

/**
 * Decodes and validates a URL-encoded title segment from a dynamic route param.
 * Returns the decoded title and resolved directory path, or an error status code.
 *
 * Guards against path traversal: `..`, `/`, `\`, and paths that escape `folderPath`.
 */
export function sanitizeTitlePath(
  title: string,
  folderPath: string
): TitleSanitizeOk | TitleSanitizeErr {
  let decodedTitle: string
  try {
    decodedTitle = decodeURIComponent(title)
  } catch {
    return { ok: false, status: 400 }
  }

  if (decodedTitle.includes("..") || decodedTitle.includes("/") || decodedTitle.includes("\\")) {
    return { ok: false, status: 400 }
  }

  const titleDir = join(folderPath, decodedTitle)
  if (!titleDir.startsWith(folderPath + sep)) {
    return { ok: false, status: 403 }
  }

  return { ok: true, decodedTitle, titleDir }
}
