// lib/housekeeping/api.ts — server-only helpers for the Housekeeping routes.
import { z } from "zod"

const itemSchema = z.object({ lib: z.string().min(1), folder: z.string().min(1) })
const trashItemSchema = itemSchema.extend({ batch: z.string().min(1) })

export const itemsBody = z.object({ items: z.array(itemSchema).min(1).max(5000) })
export const trashItemsBody = z.object({ items: z.array(trashItemSchema).min(1).max(5000) })

export const label = (it: { lib: string; folder: string }) => `${it.lib}/${it.folder}`
export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`
