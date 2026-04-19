declare module "jexl" {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type TransformFn = (value: unknown, ...args: any[]) => unknown
  class Jexl {
    addTransform(name: string, fn: TransformFn): void
    eval(expression: string, context?: Record<string, unknown>): Promise<unknown>
  }
  export { Jexl }
}

declare namespace NodeJS {
  interface ProcessEnv {
    NODE_ENV: "development" | "production" | "test"
    LOG_LEVEL?: "trace" | "debug" | "info" | "warn" | "error" | "fatal"
    DB_PATH?: string
    ASSETS_PATH?: string
    THUMBS_PATH?: string
  }
}
