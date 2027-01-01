"use client"

import { useTranslations } from "next-intl"
import { usePathname } from "@/i18n/navigation"
import { useShareLink } from "./record"

/** Shares (or copies) the address of the place or collection page it stands on. */
export function SharePageButton({ title }: { title: string }) {
  const t = useTranslations("record")
  const { share, shared } = useShareLink(usePathname(), title)
  return <button type="button" onClick={share} aria-live="polite">{shared || t("share")}</button>
}
