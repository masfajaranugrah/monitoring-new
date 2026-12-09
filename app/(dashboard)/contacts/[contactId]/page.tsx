
import { Suspense } from "react"
import { notFound } from "next/navigation"

import { contacts } from "@/components/contacts/contacts-data"
import { ContactDetailsClient } from "@/components/contacts/details/contact-details-client"

export function generateStaticParams() {
  return contacts.map((contact) => ({
    contactId: contact.id,
  }))
}

type PageProps = {
  params: Promise<{ contactId: string }>
}

export default function ContactDetailsPage({ params }: PageProps) {
  return (
    <Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center p-8">
          <p className="text-sm text-muted-foreground">
            Loading contact details...
          </p>
        </div>
      }
    >
      <ContactDetailsContent params={params} />
    </Suspense>
  )
}

async function ContactDetailsContent({ params }: PageProps) {
  const { contactId } = await params

  const contact = contacts.find((item) => item.id === contactId)

  if (!contact) {
    notFound()
  }

  return <ContactDetailsClient contact={contact} />
}
