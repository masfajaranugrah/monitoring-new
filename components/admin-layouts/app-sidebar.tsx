"use client"

import * as React from "react"
import { ActivityIcon, NetworkIcon, RadioTowerIcon } from "lucide-react"

import { navigation } from "@/components/config/navigation"
import { NavMain } from "@/components/admin-layouts/nav-main"
import { NavUser } from "@/components/admin-layouts/nav-user"
import { TeamSwitcher } from "@/components/admin-layouts/team-switcher"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarRail,
} from "@/components/ui/sidebar"
import { api, getCurrentUser } from "@/lib/monitoring-api"

const teams = [
  {
    name: "Nexora NOC",
    logo: <RadioTowerIcon className="size-4" />,
    plan: "ISP Monitoring",
  },
  {
    name: "VPN Tunnels",
    logo: <NetworkIcon className="size-4" />,
    plan: "Infrastructure",
  },
  {
    name: "Ping Engine",
    logo: <ActivityIcon className="size-4" />,
    plan: "Real-time",
  },
]

export function AppSidebar({
  ...props
}: React.ComponentProps<typeof Sidebar>) {
  const [user, setUser] = React.useState({
    name: "NOC Operator",
    email: "OPERATOR",
    avatar: "",
  })

  React.useEffect(() => {
    const loadMe = () => {
      const localNow = getCurrentUser()
      if (localNow?.username) {
        setUser({
          name: localNow.full_name || localNow.username,
          email: `${localNow.username}${localNow.role ? ` · ${localNow.role}` : ""}`,
          avatar: "",
        })
      }
      api
        .get<{ username?: string; full_name?: string; role?: string }>("/api/auth/me")
        .then((me) => {
          if (!me?.username) return
          setUser((prev) => ({
            name: me.full_name || localNow?.full_name || me.username || prev.name,
            email: `${me.username}${me.role ? ` · ${me.role}` : ""}`,
            avatar: "",
          }))
        })
        .catch(() => {})
    }
    const timer = window.setTimeout(loadMe, 0)
    window.addEventListener("nexora:user-updated", loadMe)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener("nexora:user-updated", loadMe)
    }
  }, [])

  return (
    <Sidebar variant="inset" {...props} collapsible="icon">
      <SidebarHeader>
        <TeamSwitcher teams={teams} />
      </SidebarHeader>

      <SidebarContent>
        <ScrollArea className="h-full">
          <NavMain groups={navigation} />
        </ScrollArea>
      </SidebarContent>

      <SidebarFooter>
        <NavUser user={user} />
      </SidebarFooter>

      <SidebarRail className="hover:bg-transparent hover:after:bg-transparent" />
    </Sidebar>
  )
}
