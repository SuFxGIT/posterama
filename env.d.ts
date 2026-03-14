declare namespace NodeJS {
  interface ProcessEnv {
    NODE_ENV: "development" | "production" | "test"
    LOG_LEVEL?: "trace" | "debug" | "info" | "warn" | "error" | "fatal"
    DB_PATH?: string
    ASSETS_PATH?: string
    THUMBS_PATH?: string
  }
}
