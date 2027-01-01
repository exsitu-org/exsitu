"use client"

import { ArrowLeft } from "lucide-react"
import { useTranslations } from "next-intl"
import { useSearchParams } from "next/navigation"
import { Link } from "@/i18n/navigation"
import type { CitableArtifact } from "@/lib/cite"
import { WalkNav } from "./artifact-walk"

// Back to the search the artifact was opened from, or else through the list it was opened from.
export function RecordBackLink({ id, artifact }: { id: string; artifact?: CitableArtifact }) {
  const t = useTranslations("record")
  const results = useSearchParams().get("results")
  if (!results?.startsWith("/?")) return <WalkNav id={id} artifact={artifact} />

  return (
    <Link href={results} replace className="fd-rec-back">
      <ArrowLeft size={16} aria-hidden="true" />
      {t("back")}
    </Link>
  )
}
