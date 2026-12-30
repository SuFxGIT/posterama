"use client"

import * as React from "react"
import Link from "next/link"
import { PosteramaLogo } from "@/components/posterama-logo"
import { usePathname } from "next/navigation"
import { useTheme } from "next-themes"
import { useQuery } from "@tanstack/react-query"
import { FolderOpen, Settings, Sun, Moon, Film, Tv, LibraryBig, LayoutDashboard, Clock, Loader2, LayoutTemplate, GitBranch, Activity, Users, BrushCleaning } from "lucide-react"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarSeparator,
} from "@/components/ui/sidebar"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import type { AssetFolder } from "@/lib/schema"
import type { ScheduledTaskResponse } from "@/app/api/schedule/route"
import { ActivityWindow } from "@/components/activity-window"
import { useActivityNewCount, useActivityStatus } from "@/hooks/use-activity"

async function fetchFolders(signal: AbortSignal): Promise<AssetFolder[]> {
  const res = await fetch("/api/asset-folders", { signal })
  if (!res.ok) return []
  return (await res.json()) as AssetFolder[]
}

async function fetchTasks(signal: AbortSignal): Promise<ScheduledTaskResponse[]> {
  const res = await fetch("/api/schedule", { signal })
  if (!res.ok) return []
  return (await res.json()) as ScheduledTaskResponse[]
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme()
  const [mounted, setMounted] = React.useState(false)

  React.useEffect(() => setMounted(true), [])

  const isDark = resolvedTheme === "dark"

  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={!mounted ? "Toggle theme" : isDark ? "Switch to light mode" : "Switch to dark mode"}
      onClick={() => setTheme(isDark ? "light" : "dark")}
      className="size-8"
      disabled={!mounted}
    >
      {mounted && isDark ? (
        <Sun aria-hidden="true" />
      ) : (
        <Moon aria-hidden="true" />
      )}
    </Button>
  )
}

export function AppSidebar() {
  const pathname = usePathname()

  const { data: folders = [] } = useQuery({
    queryKey: ["asset-folders"],
    queryFn: ({ signal }) => fetchFolders(signal),
  })

  const { data: tasks = [] } = useQuery({
    queryKey: ["scheduled-tasks"],
    queryFn: ({ signal }) => fetchTasks(signal),
    refetchInterval: (query) => {
      const data = query.state.data as ScheduledTaskResponse[] | undefined
      return data?.some((t) => t.running) ? 1_000 : 2_000
    },
    refetchIntervalInBackground: false,
  })

  const runningTasks = tasks.filter((t) => t.running)
  const activity = useActivityStatus()
  const { data: uiSettings } = useQuery({
    queryKey: ["settings"],
    queryFn: async () => {
      const res = await fetch("/api/settings")
      if (!res.ok) throw new Error("Failed to load settings")
      return (await res.json()) as { showActivityCounter?: boolean }
    },
  })
  const activityCount = useActivityNewCount(activity.latest)
  const newCount = uiSettings?.showActivityCounter === false ? 0 : activityCount
  const onActivityPage = pathname === "/activity"

  return (
    <Sidebar collapsible="icon">
      {/* Logo / App name */}
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild tooltip="Posterama">
              <Link href="/dashboard">
                <PosteramaLogo className="size-7 group-data-[collapsible=icon]:size-8" />
                <span className="font-semibold tracking-tight">Posterama</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        {/* Dashboard */}
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  isActive={pathname === "/dashboard"}
                  tooltip="Dashboard"
                >
                  <Link href="/dashboard">
                    <LayoutDashboard aria-hidden="true" />
                    <span>Dashboard</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarSeparator />

        {/* Asset Folders */}
        <SidebarGroup>
          <SidebarGroupLabel>Asset Folders</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {folders.map((folder) => {
                const Icon = folder.type === "movie" ? Film : folder.type === "collection" ? LibraryBig : Tv
                const href = `/asset-folders/${folder.id}`
                return (
                  <SidebarMenuItem key={folder.id}>
                    <SidebarMenuButton
                      asChild
                      isActive={pathname === href}
                      tooltip={folder.label}
                    >
                      <Link href={href}>
                        <Icon aria-hidden="true" />
                        <span>{folder.label}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarSeparator />

        {/* Templates */}
        <SidebarGroup>
          <SidebarGroupLabel>Templates</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  isActive={pathname === "/templates"}
                  tooltip="Templates"
                >
                  <Link href="/templates">
                    <LayoutTemplate aria-hidden="true" />
                    <span>Templates</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  isActive={pathname === "/repositories"}
                  tooltip="Repositories"
                >
                  <Link href="/repositories">
                    <GitBranch aria-hidden="true" />
                    <span>Repositories</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  isActive={pathname === "/community"}
                  tooltip="Community"
                >
                  <Link href="/community">
                    <Users aria-hidden="true" />
                    <span>Community</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarSeparator />

        {/* System */}
        <SidebarGroup>
          <SidebarGroupLabel>System</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  isActive={pathname === "/asset-folders"}
                  tooltip="Asset Folders"
                >
                  <Link href="/asset-folders">
                    <FolderOpen aria-hidden="true" />
                    <span>Asset Folders</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  isActive={onActivityPage}
                  tooltip={activity.jobs.length ? `Activity (${activity.jobs.length} running)` : "Activity"}
                >
                  <Link href="/activity">
                    {activity.jobs.length > 0
                      ? <Loader2 className="animate-spin text-primary" aria-hidden="true" />
                      : <Activity aria-hidden="true" />}
                    <span>Activity</span>
                  </Link>
                </SidebarMenuButton>
                {!onActivityPage && newCount > 0 && (
                  <SidebarMenuBadge className="bg-primary text-primary-foreground" title={`${newCount} new since you last opened Activity`}>
                    {newCount > 99 ? "99+" : newCount}
                  </SidebarMenuBadge>
                )}
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  isActive={pathname === "/housekeeping"}
                  tooltip="Housekeeping"
                >
                  <Link href="/housekeeping">
                    <BrushCleaning aria-hidden="true" />
                    <span>Housekeeping</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  isActive={pathname === "/schedule"}
                  tooltip="Tasks"
                >
                  <Link href="/schedule">
                    <Clock aria-hidden="true" />
                    <span>Tasks</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  asChild
                  isActive={pathname.startsWith("/settings")}
                  tooltip="Settings"
                >
                  <Link href="/settings">
                    <Settings aria-hidden="true" />
                    <span>Settings</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <ActivityWindow jobs={activity.jobs} newCount={onActivityPage ? 0 : newCount} />
      </SidebarContent>

      {/* Footer: running tasks + theme toggle */}
      <SidebarFooter>
        {runningTasks.length > 0 && (
          <>
            <SidebarSeparator className="group-data-[collapsible=icon]:hidden" />
            <SidebarMenu>
              {runningTasks.map((task, i) => {
                const hasProgress = task.progress != null && task.progress.total > 0
                const tooltipLabel = hasProgress
                  ? `${task.label} (${task.progress!.current} / ${task.progress!.total})`
                  : task.label

                return (
                  <SidebarMenuItem
                    key={task.id}
                    className={i > 0 ? "border-t mx-2 pt-1 group-data-[collapsible=icon]:mx-0 group-data-[collapsible=icon]:border-t-0 group-data-[collapsible=icon]:pt-0" : "mx-2 group-data-[collapsible=icon]:mx-0"}
                  >
                    <SidebarMenuButton asChild tooltip={tooltipLabel} className="h-auto group-data-[collapsible=icon]:h-8">
                      <Link href="/schedule" className="items-start group-data-[collapsible=icon]:items-center">
                        <Loader2 className="animate-spin shrink-0" aria-hidden="true" />
                        <div className="flex flex-col gap-1 min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
                          <span className="text-xs font-medium truncate">{task.label}</span>
                          {hasProgress ? (
                            <>
                              <Progress
                                value={Math.round((task.progress!.current / task.progress!.total) * 100)}
                                className="h-1"
                              />
                              <span className="text-xs text-muted-foreground tabular-nums">
                                {task.progress!.current} / {task.progress!.total}
                              </span>
                            </>
                          ) : (
                            <span className="text-xs text-muted-foreground">Running…</span>
                          )}
                        </div>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )
              })}
            </SidebarMenu>
          </>
        )}
        <SidebarSeparator />
        <div className="flex items-center justify-end px-2 py-1">
          <ThemeToggle />
        </div>
      </SidebarFooter>

      <SidebarRail />
    </Sidebar>
  )
}
