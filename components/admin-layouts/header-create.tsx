"use client"

import Link from "next/link"
import {
  ArchiveIcon,
  NetworkIcon,
  PlusIcon,
  TerminalIcon,
  UserPlusIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

export function HeaderCreate() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button size="sm" className="gap-1.5 rounded-full px-4">
            <PlusIcon className="size-4" />
            <span>Quick Action</span>
          </Button>
        }
      />

      <DropdownMenuContent align="end" className="w-52 p-2" sideOffset={6}>
        <DropdownMenuGroup>
          <DropdownMenuItem render={<Link href="/customers?action=new" />} className="gap-2">
            <UserPlusIcon className="size-4" />
            <span>Add Customer</span>
          </DropdownMenuItem>

          <DropdownMenuItem render={<Link href="/vpn?action=new" />} className="gap-2">
            <NetworkIcon className="size-4" />
            <span>Add VPN Tunnel</span>
          </DropdownMenuItem>
        </DropdownMenuGroup>

        <DropdownMenuSeparator />

        <DropdownMenuGroup>
          <DropdownMenuItem render={<Link href="/backup" />} className="gap-2">
            <ArchiveIcon className="size-4" />
            <span>Database Backup</span>
          </DropdownMenuItem>

          <DropdownMenuItem render={<Link href="/terminal" />} className="gap-2">
            <TerminalIcon className="size-4" />
            <span>Server Terminal</span>
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
