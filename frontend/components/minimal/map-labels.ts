import type { ExpressionSpecification, StyleSpecification } from "maplibre-gl"
import { localizedCountryLabels } from "@/lib/origin-display"

// The basemap's labels in a plain sans (Noto Sans, the closest self-hosted match to Arial)
// instead of the shared style's monospace. For the maps of this interface.
export function sansLabels(style: StyleSpecification, locale = "en"): StyleSpecification {
  const [first, ...rest] = localizedCountryLabels(locale)
  const countryText: ExpressionSpecification | undefined = first
    ? ["match", ["get", "name"], first[0], first[1], ...rest.flat(), ["get", "name"]]
    : undefined
  return {
    ...style,
    layers: style.layers.map((layer) => (layer.type === "symbol" && layer.layout?.["text-font"]
      ? { ...layer, layout: { ...layer.layout, "text-font": ["Noto Sans Regular"], "text-letter-spacing": 0, ...(layer.id === "country-labels" && countryText ? { "text-field": countryText } : {}) } }
      : layer)),
  }
}
