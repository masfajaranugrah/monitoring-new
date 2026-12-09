"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import {
  ActivityIcon,
  ArchiveIcon,
  BellIcon,
  LayoutDashboardIcon,
  NetworkIcon,
  RouterIcon,
  SearchIcon,
  SettingsIcon,
  TerminalIcon,
  UsersIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command"
import { api, getToken } from "@/lib/monitoring-api"

type SearchCustomer = {
  id: number
  customer_code?: string
  customer_name: string
  ip_address: string
  status?: string
}

const MENU_ROUTES = [
  { label: "Dashboard", url: "/dashboard", icon: LayoutDashboardIcon, section: "Overview" },
  { label: "Customers", url: "/customers", icon: UsersIcon, section: "Monitoring" },
  { label: "VPN Connections", url: "/vpn", icon: NetworkIcon, section: "Monitoring" },
  { label: "Ping History", url: "/history", icon: ActivityIcon, section: "Monitoring" },
  { label: "Alerts", url: "/alerts", icon: BellIcon, section: "Monitoring" },
  { label: "Backup & Restore", url: "/backup", icon: ArchiveIcon, section: "System" },
  { label: "Server Terminal", url: "/terminal", icon: TerminalIcon, section: "System" },
  { label: "Settings", url: "/settings", icon: SettingsIcon, section: "System" },
]

export function HeaderSearch() {
  const router = useRouter()
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [customers, setCustomers] = React.useState<SearchCustomer[]>([])

  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        setOpen((value) => !value)
      }
    }
    document.addEventListener("keydown", handleKeyDown)
    return () => document.removeEventListener("keydown", handleKeyDown)
  }, [])

  React.useEffect(() => {
    if (!open || !getToken()) return
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ page: "1", page_size: "12" })
        if (query.trim()) params.set("search", query.trim())
        const res = await api.get<{ data?: SearchCustomer[] }>(`/api/customers?${params.toString()}`)
        setCustomers(res?.data || [])
      } catch {
        setCustomers([])
      }
    }, 180)
    return () => clearTimeout(timer)
  }, [open, query])

  const go = (url: string) => {
    setOpen(false)
    router.push(url)
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="
          relative hidden w-64 md:block
          rounded-lg
          outline-none
          focus-visible:ring-1
          focus-visible:ring-ring
        "
      >
        <SearchIcon className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <div
          className="
            flex h-8 w-full items-center
            rounded-lg
            border border-border/70
            bg-muted/30
            pl-8 pr-12
            text-left text-sm
            text-muted-foreground
            shadow-none
            transition-colors
            hover:bg-muted/50
          "
        >
          Search customers, IP...
        </div>
        <kbd
          className="
            pointer-events-none
            absolute right-2 top-1/2
            flex h-5 -translate-y-1/2
            items-center gap-0.5
            rounded border border-border/70
            bg-background
            px-1.5
            text-[10px]
            font-medium
            text-muted-foreground
          "
        >
          <span>⌘</span>
          <span>K</span>
        </kbd>
      </button>

      <Button
        variant="ghost"
        size="icon"
        className="size-8 text-muted-foreground hover:bg-muted hover:text-foreground md:hidden"
        aria-label="Search"
        onClick={() => setOpen(true)}
      >
        <SearchIcon className="size-4" />
      </Button>

      <CommandDialog open={open} onOpenChange={setOpen}>
        <Command shouldFilter={false}>
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder="Cari pelanggan, kode, IP, atau menu..."
          />

          <CommandList>
            <CommandEmpty>Tidak ada hasil ditemukan.</CommandEmpty>

            {customers.length > 0 && (
              <CommandGroup heading="Customers">
                {customers.map((c) => (
                  <CommandItem
                    key={c.id}
                    value={`${c.customer_name} ${c.customer_code || ""} ${c.ip_address}`}
                    onSelect={() => go(`/customers/${c.id}`)}
                  >
                    <RouterIcon />
                    <span className="min-w-0 flex-1 truncate">{c.customer_name}</span>
                    <span className="font-mono text-xs text-muted-foreground">{c.ip_address}</span>
                    <span className="ml-2 w-16 shrink-0 text-right text-xs text-muted-foreground">
                      {c.status || "-"}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            <CommandSeparator />

            <CommandGroup heading="Navigation">
              {MENU_ROUTES.filter((item) =>
                !query.trim() || item.label.toLowerCase().includes(query.trim().toLowerCase()),
              ).map((item) => {
                const Icon = item.icon
                return (
                  <CommandItem key={item.url} value={item.label} onSelect={() => go(item.url)}>
                    <Icon />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    <span className="text-xs text-muted-foreground">{item.section}</span>
                  </CommandItem>
                )
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  )
}
