// instrumentation.ts
// Next.js 15+ auto-detects this file — no config change needed.
// Guard against non-Node runtimes (Edge, etc.).
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startScheduler } = await import("./lib/scheduler")
    startScheduler()
    const { runStartupTasks } = await import("./lib/startup")
    runStartupTasks()
  }
}
