// An optional postal address for the imprint, lines split by "|". It comes from the build's
// environment, so it is not in this repository. Without it the page shows the name and email.
export const IMPRINT_ADDRESS = (process.env.NEXT_PUBLIC_IMPRINT_ADDRESS ?? "").split("|").map((line) => line.trim()).filter(Boolean)
