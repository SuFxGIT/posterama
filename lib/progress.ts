// lib/progress.ts — server-only
export interface TaskProgress {
  current: number
  total: number
}

const g = global as typeof globalThis & {
  _posteramaProgress?: Map<string, TaskProgress>
}
if (!g._posteramaProgress) g._posteramaProgress = new Map()
const store = g._posteramaProgress

export function setProgress(taskId: string, progress: TaskProgress): void {
  store.set(taskId, { ...progress })
}

export function getProgress(taskId: string): TaskProgress | null {
  return store.get(taskId) ?? null
}

export function clearProgress(taskId: string): void {
  store.delete(taskId)
}
