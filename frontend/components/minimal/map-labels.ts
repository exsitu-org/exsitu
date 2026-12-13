import type { StyleSpecification } from "maplibre-gl"

// The basemap's labels in a plain sans (Noto Sans, the closest self-hosted match to Arial)
// instead of the shared style's monospace. For the maps of this interface.
export function sansLabels(style: StyleSpecification): StyleSpecification {
  return {
    ...style,
    layers: style.layers.map((layer) => (layer.type === "symbol" && layer.layout?.["text-font"]
      ? { ...layer, layout: { ...layer.layout, "text-font": ["Noto Sans Regular"], "text-letter-spacing": 0 } }
      : layer)),
  }
}
