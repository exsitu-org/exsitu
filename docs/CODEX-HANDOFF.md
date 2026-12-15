# Codex handoff (2026-12-15)

Branch: `claude/blissful-planck-isdv4x`. Do not touch main directly. Run `cd frontend && pnpm test` and `pnpm lint` before pushing.

## Task 1 — Group cards: country, site and precise levels must behave the same

File: `frontend/components/minimal/group-cards.tsx` (`Card`, `loadCardImages`), driven from `feed-client.tsx` (changed in 432fd2b).

Observed on mobile (Egypt / Abusir, site level): cards render empty dark squares with a caption
("Totentempel des Sahure", "Aufweg zum Totentempel…", "mR2 und mR 3"), while at country level the
cards fill in their images after load. Expected: the site level and the precise-place level load
and show images exactly as the country level does.

Check and fix:
1. Country, site and precise levels all go through the same `loadCardImages` path with the right
   `country` / `site` / `precise` arguments (see the `useEffect` in `Card`). Compare what is passed at each level.
2. `group.count === 1` cards (`fd-single`): they must show the object's own image at every level. With
   `site` set, the click goes to `onPick(group.name)`; check that this still reaches the record when
   it is the last level, and that groups of 1 and objects without a site are listed as cards, not dropped.
3. Cards stay empty if `displayImageUrl` returns null. 0d5b2c8 fixed the SMB case (unmatched
   museum-digital images are shown again); confirm on a fresh build that Abusir cards fill in.
4. Add a test for each level so they cannot drift apart again.

## Task 2 — Crop the SMB caption bar on unmatched museum-digital images

Currently (`frontend/lib/image-src.ts`, `displayImage`) unmatched `smb.museum-digital.de` images
are shown as stored, with SMB's caption bar (logo, "Ident. Nr.", © line, CC icon) at the bottom.
Wanted: cut the bar off, without breaking anything else.

Measured on three Abusir papyrus images (500x556): the bar is the bottom ~60 px (~11%); content
ends at least ~15 px above it. Not measured on other SMB museums: sample 10-15 unmatched images
from different SMB collections first and confirm the ratio before cropping.

Constraints:
- Apply the crop in one place and use it in every display: feed (`feed-client.tsx`, including `measure`),
  group cards, place card, info panel, record page, entity page, `app/og/route.tsx`, MCP proxy.
- Matched SMB images (`search.smb.museum`) and every other museum stay untouched.
- A cropped image changes aspect ratio: layout measurement and og output must use the cropped size.
- Tests in `frontend/lib/image-src.test.ts`.

## Note
Commit 0d5b2c8 also deleted `docs/DATA-AUDIT.md` and `docs/DOMAIN-MIGRATION.md`. Restore them unless that was intended:
`git checkout 0d5b2c8^ -- docs/DATA-AUDIT.md docs/DOMAIN-MIGRATION.md`
