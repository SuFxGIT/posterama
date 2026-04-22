"use client"

import { useQuery } from "@tanstack/react-query"
import type { ServerConfig } from "@/app/api/config/route"

export function useServerTimezone(): string {
  const { data } = useQuery<ServerConfig>({
    queryKey: ["server-config"],
    queryFn: async () => {
      const res = await fetch("/api/config")
      if (!res.ok) throw new Error(`config ${res.status}`)
      return res.json() as Promise<ServerConfig>
    },
    staleTime: Infinity,
  })
  return data?.timezone ?? "UTC"
}
