// lib/template-favorites.ts — server-only. Templates the user starred.
import { eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { templateFavorites } from "@/lib/schema"

/** Ids of the starred templates. */
export function favoriteTemplateIds(): Set<string> {
  return new Set(db.select({ id: templateFavorites.templateId }).from(templateFavorites).all().map((r) => r.id))
}

/** Stars or unstars a template; repeating a call changes nothing. */
export function setTemplateFavorite(templateId: string, favorite: boolean): void {
  if (favorite) {
    db.insert(templateFavorites).values({ templateId }).onConflictDoNothing().run()
  } else {
    db.delete(templateFavorites).where(eq(templateFavorites.templateId, templateId)).run()
  }
}
