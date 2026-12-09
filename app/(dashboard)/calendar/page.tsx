
"use client"

import { useEffect, useState } from "react"

import { CalendarPage } from "@/components/calendar/calendar-page"

export default function CalendarRoute() {
  // Render the calendar after mounting to avoid server/client
  // hydration mismatches caused by local date and time zone differences.
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  if (!mounted) {
    return <div className="flex-1" />
  }

  return <CalendarPage />
}
