"use client"

import { ArrowLeft } from "lucide-react"
import { useTranslations } from "next-intl"
import { useSearchParams } from "next/navigation"
import { Link } from "@/i18n/navigation"

export function RecordBackLink() {
  const t = useTranslations("record")
  const results = useSearchParams().get("results")
  if (!results?.startsWith("/?")) return null

  return (
    <Link href={results} replace className="fd-rec-back">
      <ArrowLeft size={16} aria-hidden="true" />
      {t("back")}
    </Link>
  )
}
