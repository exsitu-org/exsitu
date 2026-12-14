// The strip takes the colour bars of the reference test card (yellow, cyan, green, magenta, red) with a blue between them, then four steps of a grey ramp (light to black). A card with no picture takes one by a stable hash of its name.
export const STRIP = ["#fbd704", "#5fc0d3", "#2096ed", "#00b304", "#e84b92", "#e43528", "#b3b5b4", "#7f7f7d", "#50504e", "#262725"]
const hex = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
// The map takes its two colours from the strip: the arcs and the museum are its blue, the place of origin its pink.
export const BLUE = STRIP[2]
export const PINK = STRIP[4]
export const BLUE_RGB = hex(BLUE)
export const PINK_RGB = hex(PINK)
export const stripFor = (name: string) => { let h = 0; for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) | 0; return STRIP[Math.abs(h) % STRIP.length] }
// Readable text on a strip colour: black on the light ones, white on the dark ones.
export const inkFor = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#000" : "#fff"
}
// Pictureless squares vary in proportion like the pictures do, by a stable hash of the id.
const RATIOS = [0.75, 1, 1.33, 1.5, 1]
export const ratioFor = (name: string) => { let h = 7; for (let i = 0; i < name.length; i++) h = (h * 33 + name.charCodeAt(i)) | 0; return RATIOS[Math.abs(h) % RATIOS.length] }
