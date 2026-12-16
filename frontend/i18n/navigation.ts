import { createNavigation } from "next-intl/navigation"
import { routing } from "./routing"

// Use these instead of next/link and next/navigation, so a link keeps the reader's language.
export const { Link, usePathname, useRouter, getPathname } = createNavigation(routing)
