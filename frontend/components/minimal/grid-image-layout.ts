const TURN_HEIGHT_TO_WIDTH = 2.2

// Lay narrow photos sideways. Cap the resulting width-to-height ratio at 8:1.
export function turnedImageRatio(ratio: number | null): number | undefined {
  if (ratio !== null && ratio < 1 / TURN_HEIGHT_TO_WIDTH) return Math.max(ratio, 1 / 8)
}
