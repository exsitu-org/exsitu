// Loads feed pictures ahead of their tiles. The Berlin museums' server (search.smb.museum)
// answers many requests at once with 429, and now and then stalls or errors on a picture it
// serves a moment later. Its pictures therefore wait in line, a few at a time, and one that
// fails goes to the back of the line for another try. Other hosts load straight away, once.
export type Picture = { src: string; ratio: number; width: number }
type Job = { sources: string[]; attempt: number; wanted: () => boolean; resolve: (picture: Picture | null) => void }

const QUEUED_HOST = "https://search.smb.museum/"
export const AT_ONCE = 4
const TIMEOUT_MS = 12000
// The wait before the second, third and fourth try.
const RETRY_MS = [1500, 5000, 12000]
// An error this quick is a refusal (429), not a missing picture: the whole line pauses.
const REFUSED_MS = 400
const PAUSE_MS = 2000

const waiting: Job[] = []
let active = 0
let pausedUntil = 0
let resume: ReturnType<typeof setTimeout> | null = null

function fetchPicture(src: string): Promise<Picture | null> {
  return new Promise((resolve) => {
    const img = new Image()
    const finish = (picture: Picture | null) => {
      clearTimeout(timer)
      img.onload = null
      img.onerror = null
      resolve(picture)
    }
    const timer = setTimeout(() => { finish(null); img.src = "" }, TIMEOUT_MS)
    img.onload = () => finish(img.naturalWidth && img.naturalHeight ? { src, ratio: img.naturalWidth / img.naturalHeight, width: img.naturalWidth } : null)
    img.onerror = () => finish(null)
    img.src = src
  })
}

async function run(job: Job) {
  active += 1
  const started = Date.now()
  const picture = await fetchPicture(job.sources[job.attempt % job.sources.length])
  active -= 1
  if (picture) job.resolve(picture)
  else {
    if (Date.now() - started < REFUSED_MS) pausedUntil = Date.now() + PAUSE_MS
    const wait = RETRY_MS[job.attempt]
    if (wait === undefined) job.resolve(null)
    else setTimeout(() => { job.attempt += 1; waiting.push(job); next() }, wait)
  }
  next()
}

function next() {
  const pause = pausedUntil - Date.now()
  if (pause > 0) {
    if (!resume) resume = setTimeout(() => { resume = null; next() }, pause)
    return
  }
  while (active < AT_ONCE && waiting.length > 0) {
    const job = waiting.shift()!
    // The feed has moved on to another place: its pictures are no longer needed.
    if (job.wanted()) void run(job)
    else job.resolve(null)
  }
}

export function loadPicture(src: string, wanted: () => boolean = () => true): Promise<Picture | null> {
  if (!src.startsWith(QUEUED_HOST)) return fetchPicture(src)
  // The 600px copy stands in when the 1200px one does not come.
  const sources = [src, src.replace("/thumbs/extra_large/", "/thumbs/large/")]
  return new Promise((resolve) => {
    waiting.push({ sources, attempt: 0, wanted, resolve })
    next()
  })
}

/** A tile has come into view: its picture goes to the front of the line. */
export function bringForward(src: string) {
  const i = waiting.findIndex((job) => job.sources[0] === src)
  if (i > 0) waiting.unshift(...waiting.splice(i, 1))
}
