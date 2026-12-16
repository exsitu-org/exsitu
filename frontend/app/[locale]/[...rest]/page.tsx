import { notFound } from "next/navigation"

// Any other address gets the site's own "page not found", in the reader's language.
export default function Unknown() {
  notFound()
}
