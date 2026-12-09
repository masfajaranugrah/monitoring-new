
"use client"

import { useState } from "react"

import { CompanyEditSheet } from "./company-edit-sheet"
import { CompanyDetailsHeader } from "./company-details-header"
import { CompanyInformationCard } from "./company-information-card"
import { CompanyAboutCard } from "./company-about-card"
import { CompanyContactsCard } from "./company-contacts-card"
import { CompanyDealsCard } from "./company-deals-card"
import { CompanyActivityCard } from "./company-activity-card"

import type { companies } from "../companies-data"

type Company = (typeof companies)[number]

export function CompanyDetailsClient({
  company,
}: {
  company: Company
}) {
  const [editOpen, setEditOpen] = useState(false)

  return (
    <div className="flex flex-1 flex-col gap-4">
      <CompanyDetailsHeader
        company={company}
        onEdit={() => setEditOpen(true)}
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <CompanyContactsCard company={company} />
          <CompanyDealsCard />
          <CompanyActivityCard />
        </div>

        <div className="space-y-4 lg:col-span-1">
          <CompanyInformationCard company={company} />
          <CompanyAboutCard company={company} />
        </div>
      </div>

      <CompanyEditSheet
        company={company}
        open={editOpen}
        onOpenChange={setEditOpen}
      />
    </div>
  )
}
