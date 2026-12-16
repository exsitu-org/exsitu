// The name of a time bucket in the reader's language, from its id ("ce-14", "bce-5"). Other
// ids (an exact year) keep the label they came with. `t` translates the "era" messages.
export function eraLabel(id: string, label: string, t: (key: "ce" | "bce" | "ancient" | "undated", values?: { n: number }) => string): string {
  if (id === "ancient") return t("ancient")
  if (id === "undated" || id === "unknown") return t("undated")
  const century = /^(bce|ce)-(\d+)$/.exec(id)
  return century ? t(century[1] as "ce" | "bce", { n: Number(century[2]) }) : label
}
