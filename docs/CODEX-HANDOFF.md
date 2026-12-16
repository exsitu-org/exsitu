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

## Decision on SMB caption bars (done, not a task)
Unmatched `smb.museum-digital.de` images stay hidden (no crop): the card shows a strip colour by inventory number with the number on it, as in the feed. Done in `image-src.ts` and `group-cards.tsx` (single-object cards).
Remaining for Codex: check that the blank card looks right in every grid type and at country, site and precise levels (colour, ink, number size), and that the mosaic cards with few images look fine.

## Note
Commit 0d5b2c8 also deleted `docs/DATA-AUDIT.md` and `docs/DOMAIN-MIGRATION.md`. Restore them unless that was intended:
`git checkout 0d5b2c8^ -- docs/DATA-AUDIT.md docs/DOMAIN-MIGRATION.md`
