import { z } from "zod"

export const assetFolderTypeSchema = z.enum(["movie", "tv", "collection"])

export const createAssetFolderSchema = z.object({
  label: z.string().min(1, "Label is required"),
  type: assetFolderTypeSchema,
  path: z.string().trim().min(1, "Path is required"),
  plexLibraryKeys: z.array(z.string()).optional(),
  createDir: z.boolean().optional(),
})

export const updateAssetFolderSchema = z.object({
  label: z.string().min(1, "Label is required").optional(),
  type: assetFolderTypeSchema.optional(),
  plexLibraryKeys: z.array(z.string()).optional(),
})

export type CreateAssetFolderInput = z.infer<typeof createAssetFolderSchema>
export type UpdateAssetFolderInput = z.infer<typeof updateAssetFolderSchema>

export const updateSettingsSchema = z.object({
  tmdbApiKey: z.string().optional(),
  fanartApiKey: z.string().optional(),
  plexUrl: z.string().optional(),
  plexToken: z.string().optional(),
})

export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>

export const matchPosterSchema = z.object({
  title: z.string().min(1, "Title is required"),
  tmdbId: z.number().int().positive("tmdbId must be a positive integer"),
  mediaType: z.enum(["movie", "tv"]),
})

export type MatchPosterInput = z.infer<typeof matchPosterSchema>

export const matchCollectionSchema = z
  .object({
    dirTitle: z.string().min(1, "dirTitle is required"),
    plexRatingKey: z.string().nullable(),
    tmdbId: z.number().int().positive().nullable(),
    tmdbPosterPath: z.string().nullable(),
  })
  .refine((d) => d.plexRatingKey !== null || d.tmdbId !== null, {
    message: "At least one of plexRatingKey or tmdbId must be provided",
  })

export type MatchCollectionInput = z.infer<typeof matchCollectionSchema>

export const patchScheduledTaskSchema = z.object({
  enabled: z.boolean().optional(),
  cronExpr: z.string().min(1).optional(),
  runAfterLibrarySync: z.boolean().optional(),
})

export type PatchScheduledTaskInput = z.infer<typeof patchScheduledTaskSchema>
