import type { Metadata } from "next"
import { Geist_Mono, Nunito_Sans } from "next/font/google"
import "./globals.css"
import { ThemeProvider } from "@/components/theme-provider"
import { TooltipProvider } from "@/components/ui/tooltip"
import { SidebarProvider, SidebarInset } from "@/components/ui/sidebar"
import { AppSidebar } from "@/components/app-sidebar"
import { Providers } from "@/components/providers"
import { Toaster } from "@/components/ui/sonner"
import { cn } from "@/lib/utils"

const nunitoSans = Nunito_Sans({ variable: "--font-sans", subsets: ["latin"] })
const fontMono = Geist_Mono({ subsets: ["latin"], variable: "--font-mono" })

export const metadata: Metadata = {
  title: { default: "Posterama", template: "%s — Posterama" },
  description: "Poster browser and generator for Plex server owners",
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={cn("antialiased", fontMono.variable, nunitoSans.variable, "font-sans")}
    >
      {/* Extensions (e.g. ColorZilla's cz-shortcut-listen) add attributes to <body>
          before React hydrates; ignore attribute mismatches on this element only */}
      <body suppressHydrationWarning>
        <Providers>
          <ThemeProvider>
            <TooltipProvider>
              <SidebarProvider className="h-svh">
                <AppSidebar />
                <SidebarInset className="min-h-0 overflow-y-auto">{children}</SidebarInset>
              </SidebarProvider>
            </TooltipProvider>
            <Toaster />
          </ThemeProvider>
        </Providers>
      </body>
    </html>
  )
}
