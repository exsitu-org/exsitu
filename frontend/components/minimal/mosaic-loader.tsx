// The loading mark: a small mosaic in the strip colours whose colours change in a spiral towards the centre.
// CSS only (minimal.css), so it moves before the page's scripts have run.
import { STRIP } from "./palette"

const [YELLOW, CYAN, BLUE, GREEN, PINK, RED, LIGHT, GREY, DARK, BLACK] = STRIP

// In spiral order: left, top, size (percent), then the three colours the square takes in turn.
const CELLS: [number, number, number, string, string, string][] = [
  [0, 0, 50, GREEN, BLUE, YELLOW],
  [50, 0, 50, PINK, LIGHT, RED],
  [75, 50, 25, GREY, CYAN, PINK],
  [75, 75, 25, BLACK, YELLOW, BLUE],
  [50, 75, 25, DARK, PINK, GREEN],
  [0, 50, 50, RED, GREEN, CYAN],
  [50, 50, 25, LIGHT, RED, GREY],
]

export function MosaicLoader() {
  return (
    <span className="fd-loader" aria-hidden="true">
      {CELLS.map(([left, top, size, a, b, c], i) => (
        <i key={i} style={{ left: `${left}%`, top: `${top}%`, width: `${size}%`, height: `${size}%`, animationDelay: `${i * 130 - 900}ms`, "--a": a, "--b": b, "--c": c } as React.CSSProperties} />
      ))}
    </span>
  )
}
