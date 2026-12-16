export const GROUP_TURN_HEIGHT_TO_WIDTH = 2.2

// Lay narrow photos sideways. Cap the resulting width-to-height ratio at 8:1.
export function turnedImageRatio(ratio: number | null, heightToWidth = 4): number | undefined {
  if (ratio !== null && ratio < 1 / heightToWidth) return Math.max(ratio, 1 / 8)
}
