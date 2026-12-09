import {
  Activity,
  Archive,
  Bell,
  LayoutDashboard,
  Network,
  Settings,
  Terminal,
  Users,
} from "lucide-react"

export const navigation = [
  {
    label: "Overview",
    items: [
      {
        title: "Dashboard",
        url: "/dashboard",
        icon: LayoutDashboard,
      },
    ],
  },
  {
    label: "Monitoring",
    items: [
      {
        title: "Customers",
        url: "/customers",
        icon: Users,
      },
      {
        title: "VPN Connections",
        url: "/vpn",
        icon: Network,
      },
      {
        title: "Ping History",
        url: "/history",
        icon: Activity,
      },
      {
        title: "Alerts",
        url: "/alerts",
        icon: Bell,
      },
    ],
  },
  {
    label: "System",
    items: [
      {
        title: "Backup",
        url: "/backup",
        icon: Archive,
      },
      {
        title: "Terminal",
        url: "/terminal",
        icon: Terminal,
      },
      {
        title: "Settings",
        url: "/settings",
        icon: Settings,
      },
    ],
  },
] as const
