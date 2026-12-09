"use client"

import { usePathname } from "next/navigation"

import { HeaderCreate } from "@/components/admin-layouts/header-create"
import { HeaderNotifications } from "@/components/admin-layouts/header-notifications"
import { HeaderSearch } from "@/components/admin-layouts/header-search"
import { SidebarTrigger } from "@/components/ui/sidebar"

function resolvePageTitle(pathname: string): string {
  if (pathname.startsWith("/customers/")) return "Customer Detail"
  if (pathname.startsWith("/customers")) return "Customers"
  if (pathname.startsWith("/vpn")) return "VPN Connections"
  if (pathname.startsWith("/history")) return "Ping History"
  if (pathname.startsWith("/alerts")) return "Alerts"
  if (pathname.startsWith("/backup")) return "Backup & Restore"
  if (pathname.startsWith("/terminal")) return "Server Terminal"
  if (pathname.startsWith("/settings")) return "Settings"
  return "Dashboard"
}

export function AppHeader() {
  const pathname = usePathname()
  const title = resolvePageTitle(pathname || "/dashboard")

  return (
    <header className="flex h-14 shrink-0 items-center border-b">
      <div className="flex w-full items-center gap-3 px-4">
        <SidebarTrigger className="size-8 shrink-0" />

        <div className="h-5 w-px bg-border" />

        <div className="flex min-w-0 items-center">
          <h1 className="truncate text-sm font-medium">{title}</h1>
        </div>

        <div className="ml-auto flex items-center gap-2">
          <HeaderSearch />
          <HeaderNotifications />
          <HeaderCreate />
        </div>
      </div>
    </header>
  )
}
