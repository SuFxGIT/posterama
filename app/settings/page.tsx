"use client"

import * as React from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Check, XCircle, KeyRound, PanelLeft } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Card, CardContent, CardDescription, CardHeader, CardTitle,
} from "@/components/ui/card"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"
import { SidebarTrigger } from "@/components/ui/sidebar"

// ---------- types & fetch helpers ----------

type SettingsData = {
  tmdbApiKey: string | null
  fanartApiKey: string | null
  plexUrl: string | null
  plexToken: string | null
  showActivityCounter?: boolean
}
type TestResult = { ok: boolean; message?: string }

async function fetchSettings(): Promise<SettingsData> {
  const res = await fetch("/api/settings")
  if (!res.ok) throw new Error("Failed to load settings")
  return (await res.json()) as SettingsData
}

// ---------- helpers ----------

function useAutoReset(reset: () => void, active: boolean) {
  React.useEffect(() => {
    if (!active) return
    const t = setTimeout(reset, 3000)
    return () => clearTimeout(t)
  }, [active, reset])
}

// ---------- InterfaceSection ----------

function InterfaceSection({ showActivityCounter }: { showActivityCounter: boolean }) {
  const qc = useQueryClient()
  const save = useMutation({
    mutationFn: async (value: boolean) => {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ showActivityCounter: value }),
      })
      if (!res.ok) throw new Error("Failed to save")
    },
    onMutate: (value) => {
      qc.setQueryData<SettingsData>(["settings"], (old) => (old ? { ...old, showActivityCounter: value } : old))
    },
    onError: () => { toast.error("Failed to save setting") },
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["settings"] }) },
  })

  return (
    <label className="flex items-start gap-3 text-sm">
      <Checkbox
        checked={showActivityCounter}
        onCheckedChange={(v) => save.mutate(v === true)}
        disabled={save.isPending}
        className="mt-0.5"
      />
      <span className="flex flex-col gap-1">
        <span className="font-medium">Show activity counter</span>
        <span className="text-xs text-muted-foreground">
          The number of new Activity entries next to Activity in the sidebar.
        </span>
      </span>
    </label>
  )
}

// ---------- per-integration form schema ----------

const integrationSchema = z.object({ key: z.string() })
type IntegrationForm = z.infer<typeof integrationSchema>

// ---------- IntegrationSection ----------

type IntegrationSectionProps = {
  apiName: "tmdb" | "fanart"
  label: string
  description: string
  initialKey: string
}

function IntegrationSection({ apiName, label, description, initialKey }: IntegrationSectionProps) {
  const qc = useQueryClient()
  const settingsField = apiName === "tmdb" ? "tmdbApiKey" : "fanartApiKey"
  const [lastTestedKey, setLastTestedKey] = React.useState("")

  const { register, handleSubmit, watch, formState: { errors }, reset } =
    useForm<IntegrationForm>({
      resolver: zodResolver(integrationSchema),
      defaultValues: { key: initialKey },
    })

  React.useEffect(() => {
    reset({ key: initialKey })
  }, [initialKey, reset])

  const currentKey = watch("key")

  const saveMutation = useMutation({
    mutationFn: async (key: string) => {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [settingsField]: key }),
      })
      if (!res.ok) throw new Error("Failed to save")
    },
    onSuccess: () => {
      toast.success("API key saved")
      void qc.invalidateQueries({ queryKey: ["settings"] })
    },
    onError: () => {
      toast.error("Failed to save API key")
    },
  })

  const testMutation = useMutation<TestResult, Error, string>({
    mutationFn: async (key: string) => {
      const res = await fetch(`/api/integrations/${apiName}/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key }),
      })
      if (!res.ok) throw new Error("Test request failed")
      return (await res.json()) as TestResult
    },
    onMutate: (key) => { setLastTestedKey(key) },
  })

  const isPending = saveMutation.isPending || testMutation.isPending
  const showTestResult = currentKey === lastTestedKey && testMutation.status !== "idle"
  const testOk = showTestResult && testMutation.isSuccess && testMutation.data?.ok === true
  const testFailed = showTestResult && (testMutation.isError || (testMutation.isSuccess && !testMutation.data?.ok))

  useAutoReset(saveMutation.reset, saveMutation.isSuccess)
  useAutoReset(testMutation.reset, testMutation.isSuccess || testMutation.isError)

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <p className="text-xs font-medium">{label}</p>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>

      <form onSubmit={handleSubmit((v) => saveMutation.mutate(v.key))}>
        <FieldGroup>
          <Field data-invalid={!!errors.key}>
            <div className="flex gap-2">
              <Input
                id={`${apiName}-key`}
                type="password"
                autoComplete="off"
                placeholder="Paste your API key…"
                className="flex-1"
                aria-invalid={!!errors.key}
                {...register("key")}
              />
              <Button
                type="submit"
                variant={saveMutation.isSuccess ? "success" : "outline"}
                size="sm"
                disabled={isPending || saveMutation.isSuccess}
              >
                {saveMutation.isPending ? "Saving…" : saveMutation.isSuccess ? (
                  <><Check data-icon="inline-start" />Saved</>
                ) : "Save"}
              </Button>
              <Button
                type="button"
                variant={testOk ? "success" : testFailed ? "destructive" : "outline"}
                size="sm"
                disabled={isPending || !currentKey || showTestResult}
                onClick={() => testMutation.mutate(currentKey)}
              >
                {testMutation.isPending ? "Testing…" : testOk ? (
                  <><Check data-icon="inline-start" />Connected</>
                ) : testFailed ? (
                  <><XCircle data-icon="inline-start" />Failed</>
                ) : "Test"}
              </Button>
            </div>
            <FieldError errors={[errors.key]} />
          </Field>
        </FieldGroup>
      </form>

      {testFailed && (
        <p className="text-xs text-destructive">
          {testMutation.isSuccess
            ? (testMutation.data?.message ?? "Connection failed")
            : (testMutation.error?.message ?? "Connection failed")}
        </p>
      )}
    </div>
  )
}

// ---------- PlexSection ----------

type PlexForm = { url: string; token: string }
const plexSchema = z.object({
  url: z.string(),
  token: z.string(),
})

type PlexSectionProps = { initialUrl: string; initialToken: string }

function PlexSection({ initialUrl, initialToken }: PlexSectionProps) {
  const qc = useQueryClient()
  const [lastTestedUrl, setLastTestedUrl] = React.useState("")
  const [lastTestedToken, setLastTestedToken] = React.useState("")

  const { register, handleSubmit, watch, formState: { errors }, reset } =
    useForm<PlexForm>({
      resolver: zodResolver(plexSchema),
      defaultValues: { url: initialUrl, token: initialToken },
    })

  React.useEffect(() => {
    reset({ url: initialUrl, token: initialToken })
  }, [initialUrl, initialToken, reset])

  const currentUrl = watch("url")
  const currentToken = watch("token")

  const saveMutation = useMutation({
    mutationFn: async (values: PlexForm) => {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plexUrl: values.url, plexToken: values.token }),
      })
      if (!res.ok) throw new Error("Failed to save")
    },
    onSuccess: () => {
      toast.success("Plex settings saved")
      void qc.invalidateQueries({ queryKey: ["settings"] })
    },
    onError: () => { toast.error("Failed to save Plex settings") },
  })

  const testMutation = useMutation<TestResult, Error, PlexForm>({
    mutationFn: async (values) => {
      const res = await fetch("/api/integrations/plex/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: values.url, token: values.token }),
      })
      if (!res.ok) throw new Error("Test request failed")
      return (await res.json()) as TestResult
    },
    onMutate: (values) => {
      setLastTestedUrl(values.url)
      setLastTestedToken(values.token)
    },
  })

  const isPending = saveMutation.isPending || testMutation.isPending
  const isCurrentlyTested =
    currentUrl === lastTestedUrl && currentToken === lastTestedToken
  const showTestResult = isCurrentlyTested && testMutation.status !== "idle"

  useAutoReset(saveMutation.reset, saveMutation.isSuccess)
  useAutoReset(testMutation.reset, testMutation.isSuccess || testMutation.isError)

  const testOk =
    showTestResult && testMutation.isSuccess && testMutation.data?.ok === true
  const testFailed =
    showTestResult &&
    (testMutation.isError || (testMutation.isSuccess && !testMutation.data?.ok))

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <p className="text-xs font-medium">Plex Media Server</p>
        <p className="text-xs text-muted-foreground">
          Connect to your Plex server to create poster-folder stubs from your library.
        </p>
      </div>

      <form onSubmit={handleSubmit((v) => saveMutation.mutate(v))}>
        <FieldGroup>
          <Field data-invalid={!!errors.url}>
            <FieldLabel htmlFor="plex-url">Server URL</FieldLabel>
            <Input
              id="plex-url"
              type="url"
              autoComplete="off"
              placeholder="http://192.168.1.10:32400"
              aria-invalid={!!errors.url}
              {...register("url")}
            />
            <FieldError errors={[errors.url]} />
          </Field>
          <Field data-invalid={!!errors.token}>
            <FieldLabel htmlFor="plex-token">Token</FieldLabel>
            <div className="flex gap-2">
              <Input
                id="plex-token"
                type="password"
                autoComplete="off"
                placeholder="Your Plex token"
                className="flex-1"
                aria-invalid={!!errors.token}
                {...register("token")}
              />
              <Button
                type="submit"
                variant={saveMutation.isSuccess ? "success" : "outline"}
                size="sm"
                disabled={isPending || saveMutation.isSuccess}
              >
                {saveMutation.isPending
                  ? "Saving…"
                  : saveMutation.isSuccess
                  ? <><Check data-icon="inline-start" />Saved</>
                  : "Save"}
              </Button>
              <Button
                type="button"
                variant={
                  testOk ? "success" : testFailed ? "destructive" : "outline"
                }
                size="sm"
                disabled={isPending || !currentUrl || !currentToken || showTestResult}
                onClick={() => testMutation.mutate({ url: currentUrl, token: currentToken })}
              >
                {testMutation.isPending
                  ? "Testing…"
                  : testOk
                  ? <><Check data-icon="inline-start" />Connected</>
                  : testFailed
                  ? <><XCircle data-icon="inline-start" />Failed</>
                  : "Test"}
              </Button>
            </div>
            <FieldError errors={[errors.token]} />
          </Field>
        </FieldGroup>
      </form>

      {testFailed && (
        <p className="text-xs text-destructive">
          {testMutation.isSuccess
            ? (testMutation.data?.message ?? "Connection failed")
            : (testMutation.error?.message ?? "Connection failed")}
        </p>
      )}
    </div>
  )
}

// ---------- Page ----------

export default function SettingsPage() {
  const { data: settingsData, isLoading } = useQuery({
    queryKey: ["settings"],
    queryFn: fetchSettings,
  })

  const tmdbKey = settingsData?.tmdbApiKey ?? ""
  const fanartKey = settingsData?.fanartApiKey ?? ""
  const plexUrl = settingsData?.plexUrl ?? ""
  const plexToken = settingsData?.plexToken ?? ""

  return (
    <div className="flex flex-1 flex-col">
      <header className="flex h-14 items-center gap-2 px-4 border-b shrink-0">
        <SidebarTrigger aria-label="Toggle sidebar" className="-ml-1" />
        <Separator orientation="vertical" className="h-4" />
        <h1 className="text-sm font-medium">Settings</h1>
      </header>

      <main id="main-content" className="flex-1 p-6">
        <div className="flex flex-col gap-6 max-w-2xl">

          {/* Integrations */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <KeyRound className="size-4" aria-hidden="true" />
                Integrations
              </CardTitle>
              <CardDescription>
                API keys for external metadata services. Keys are stored locally and never shared.
              </CardDescription>
            </CardHeader>
            <Separator />
            <CardContent>
              {isLoading ? (
                <p className="text-xs text-muted-foreground">Loading…</p>
              ) : (
                <div className="flex flex-col gap-6">
                  <IntegrationSection
                    apiName="tmdb"
                    label="TMDB API Key"
                    description="Used to fetch movie and TV show metadata from The Movie Database."
                    initialKey={tmdbKey}
                  />
                  <Separator />
                  <IntegrationSection
                    apiName="fanart"
                    label="Fanart.tv API Key"
                    description="Used to fetch high-quality artwork from Fanart.tv."
                    initialKey={fanartKey}
                  />
                  <Separator />
                  <PlexSection initialUrl={plexUrl} initialToken={plexToken} />
                </div>
              )}
            </CardContent>
          </Card>

          {/* Interface */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <PanelLeft className="size-4" aria-hidden="true" />
                Interface
              </CardTitle>
            </CardHeader>
            <Separator />
            <CardContent>
              {isLoading ? (
                <p className="text-xs text-muted-foreground">Loading…</p>
              ) : (
                <InterfaceSection showActivityCounter={settingsData?.showActivityCounter !== false} />
              )}
            </CardContent>
          </Card>

        </div>
      </main>
    </div>
  )
}
