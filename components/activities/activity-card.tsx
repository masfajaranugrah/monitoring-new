
"use client"

import {
  Phone,
  Mail,
  Calendar,
  CheckSquare,
  FileText,
  MoreHorizontal,
  CheckCircle,
  Trash2,
  Eye,
} from "lucide-react"

import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

import type { Activity } from "./activity-data"

interface ActivityCardProps {
  activity: Activity
  onView: (activity: Activity) => void
  onComplete: (activity: Activity) => void
  onDelete: (activity: Activity) => void
}

const activityIcons = {
  Call: Phone,
  Email: Mail,
  Meeting: Calendar,
  Task: CheckSquare,
  Note: FileText,
}

const activityStyles = {
  Call: "bg-blue-500/10 text-blue-600 dark:text-blue-400 dark:bg-blue-500/20",
  Email: "bg-amber-500/10 text-amber-600 dark:text-amber-400 dark:bg-amber-500/20",
  Meeting: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 dark:bg-emerald-500/20",
  Task: "bg-purple-500/10 text-purple-600 dark:text-purple-400 dark:bg-purple-500/20",
  Note: "bg-rose-500/10 text-rose-600 dark:text-rose-400 dark:bg-rose-500/20",
}

export function ActivityCard({
  activity,
  onView,
  onComplete,
  onDelete,
}: ActivityCardProps) {
  const Icon = activityIcons[activity.type] || FileText
  const iconStyle =
    activityStyles[activity.type] || "bg-muted text-muted-foreground"

  return (
    <div className="group relative flex items-start justify-between gap-4 rounded-lg border bg-card p-4 transition-colors hover:bg-accent/40">
      <div className="flex min-w-0 items-start gap-3.5">
        <div
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${iconStyle}`}
        >
          <Icon className="h-4 w-4" />
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex items-center gap-2">
            <button
              onClick={() => onView(activity)}
              className="truncate text-left text-sm font-semibold hover:underline"
            >
              {activity.title}
            </button>

            <Badge
              variant={
                activity.status === "Completed"
                  ? "secondary"
                  : activity.status === "Overdue"
                    ? "destructive"
                    : "outline"
              }
              className="h-5 px-2 py-0 text-[11px] font-normal"
            >
              {activity.status}
            </Badge>
          </div>

          <p className="line-clamp-1 text-sm text-muted-foreground">
            {activity.description}
          </p>

          {activity.relatedTo && (
            <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">
                {activity.relatedTo.type}:
              </span>
              <span className="cursor-pointer hover:underline">
                {activity.relatedTo.name}
              </span>
            </div>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-4">
        <div className="flex flex-col items-end gap-1 text-xs text-muted-foreground">
          <span>{activity.date}</span>

          <div className="flex items-center gap-1.5">
            <Avatar className="h-5 w-5">
              <AvatarImage src="" />
              <AvatarFallback className="text-[10px]">
                {activity.owner?.slice(0, 2).toUpperCase()}
              </AvatarFallback>
            </Avatar>

            <span className="hidden sm:inline">{activity.owner}</span>
          </div>
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger className="inline-flex h-8 w-8 items-center justify-center rounded-md text-sm font-medium opacity-0 transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring group-hover:opacity-100">
            <MoreHorizontal className="h-4 w-4" />
          </DropdownMenuTrigger>

          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => onView(activity)}>
              <Eye className="mr-2 h-4 w-4" />
              View Details
            </DropdownMenuItem>

            {activity.status !== "Completed" && (
              <DropdownMenuItem onClick={() => onComplete(activity)}>
                <CheckCircle className="mr-2 h-4 w-4" />
                Mark Completed
              </DropdownMenuItem>
            )}

            <DropdownMenuItem
              onClick={() => onDelete(activity)}
              className="text-destructive focus:text-destructive"
            >
              <Trash2 className="mr-2 h-4 w-4" />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}
