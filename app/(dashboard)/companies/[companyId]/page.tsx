
import { Suspense } from "react"
import { notFound } from "next/navigation"

import { companies } from "@/components/companies/companies-data"
import { CompanyDetailsClient } from "@/components/companies/details/company-details-client"

export function generateStaticParams() {
  return companies.map((company) => ({
    companyId: company.id,
  }))
}

type PageProps = {
  params: Promise<{ companyId: string }>
}

export default function CompanyDetailsPage({ params }: PageProps) {
  return (
    <Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center p-8">
          <p className="text-sm text-muted-foreground">
            Loading company details...
          </p>
        </div>
      }
    >
      <CompanyDetailsContent params={params} />
    </Suspense>
  )
}

async function CompanyDetailsContent({ params }: PageProps) {
  const { companyId } = await params

  const company = companies.find((item) => item.id === companyId)

  if (!company) {
    notFound()
  }

  return <CompanyDetailsClient company={company} />
}
