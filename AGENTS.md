# Ex Situ project instructions

Read CLAUDE.md (when present) and METHODOLOGY.md before changing Ex Situ.

## Localisation

English is the source language and default for unprefixed site URLs. The address, rather than a cookie or browser preference, determines the locale. Keep German at /de and Turkish at /tr.

When adding, changing or removing user-facing text, update the English, German and Turkish messages in the same change. Translate and review every affected locale before opening a PR. This includes labels, accessibility text, empty and error states, metadata, share previews and human-readable exports. Use next-intl and the locale-aware navigation helpers. Preserve message keys, placeholders, rich-text tags and plural rules across locales.

Update the matching DE and TR Markdown whenever English About or Methodology changes. Preserve slots, anchors and link targets. Use formal Sie in German and natural Turkish with consistent museum terminology. Keep the public copy short. Use the existing UN/ICJ country-name rule and correction flow.

Treat translated place names and aliases as a display and search layer. Preserve raw place data, canonical filters, slugs and public API/CSV/JSON schemas. Leave historical names and unreviewed names in their existing form.

Run frontend type checking and pnpm test. Check the affected EN, DE and TR routes, the English default with a non-English Accept-Language header, and any changed layout at 375px. For release work, also run the production build and check the built server locally.

The localisation CI check tracks the English source with a snapshot. If it changes, review the DE and TR translations, then run `pnpm exec vitest run lib/messages.test.ts -u` from frontend to record the review. Do not refresh it in place of translating the changes.
