# Analytics

exsitu uses self-hosted [Umami](https://umami.is) (v3) for page views and a few custom events.
It sets no cookies and stores no IP addresses or personal data. Sessions are a salted hash that
rotates, and the tracker honours Do Not Track. Nothing loads unless the env vars below are set, so
local development and forks send nothing.

Umami is commonly run without a consent banner for these reasons. Confirm that this holds for your
own setup.

## What is tracked

**Page views.** The query string and hash are stripped (`data-exclude-search`, `data-exclude-hash`),
so every feed page counts as `/`. The map keeps its state in the address (`?map=1`, `?map=full`)
through `history.replaceState`, which Umami would otherwise count. What is shown is covered by
`feed_view` instead.

**Leaving yourself out.** Open the site once with `?notrack` (e.g. `https://exsitu.org/?notrack`)
and that browser is no longer counted; `?notrack=0` counts it again. It is stored in the browser,
so do it once per device and browser. Clearing site data removes it, and Safari may drop it after
a week without a visit.

**People only.** Page views and events are held back until the visitor first touches, moves the
mouse, scrolls or types (`countPeopleOnly` in `lib/analytics.ts`). Crawlers that load a page in a
real browser and leave are not counted. Neither is a person who opens a page and closes it without
any input, so the numbers are a little low rather than far too high. Page views between 2026-12-23
and the day this went live are mostly crawlers; earlier days are close to right.

**Custom events** (`lib/analytics.ts` → `track()`):

| Event | Fired when | Data |
|---|---|---|
| `feed_view` | The feed shows a new set (place, site, collection, time, migration or display changes) | `place` (`all` when none), `site`, `institution`, `era`, `migration`, `view` |
| `search_open` | The search panel is opened (phone), or the search box gets focus (wide screens, where the panel is shown from the start) | none |
| `search_pick` | A result is picked in the search panel after typing (the typed text is not sent) | `kind` (`place` / `site` / `collection`) |
| `map_open` | The visitor opens the map, or switches it between half and full (a map opened by the address, `?map=`, is not counted) | `full` |
| `export` | An export is started | `format` |
| `outbound_source_click` | **The visitor leaves for the institution's own record** (tile, pick line, list row, search hit, object page) | `host` |
| `access_change` | An accessibility setting is changed | `setting`, `value` |

Events before v2.0.0 (`arc_click`, `territory_drilldown`, `artifact_open`,
`outbound_institution_click`, `share_click`, `command_palette_search`) came from the classic map
and are no longer sent.

Values are capped at 100 characters, empty values are dropped, and `track()` is a no-op if the
script is missing or blocked.

Useful views in the Umami dashboard: **Events**, filtered on `outbound_source_click` and broken
down by `host`, shows how many visits exsitu sends to each institution.

## Frontend configuration

`frontend/.env` (build time, because `NEXT_PUBLIC_*` values are inlined by `next build`):

```bash
NEXT_PUBLIC_UMAMI_SRC=https://stats.example.org/script.js
NEXT_PUBLIC_UMAMI_WEBSITE_ID=00000000-0000-0000-0000-000000000000
NEXT_PUBLIC_UMAMI_DOMAINS=exsitu.org
```

- `NEXT_PUBLIC_UMAMI_SRC`: the tracker URL. Its origin is added to the CSP `script-src` and
  `connect-src` in `next.config.js` automatically.
- `NEXT_PUBLIC_UMAMI_WEBSITE_ID`: from Umami → Settings → Websites → Add website.
- `NEXT_PUBLIC_UMAMI_DOMAINS`: hostnames to count. Anything else (localhost, previews) is ignored.

Rebuild and restart the frontend after changing these.

## Running Umami on the server (Docker)

Umami runs in its own containers with its own Postgres, separate from the Strapi database. It needs
about 300–500 MB of RAM.

`docker-compose.yml` (in its own directory on the server, e.g. `/opt/umami/`, not in this repo):

```yaml
services:
  umami:
    image: ghcr.io/umami-software/umami:3.4.0
    ports:
      - "127.0.0.1:3001:3000"   # only reachable through the reverse proxy
    environment:
      DATABASE_URL: postgresql://umami:${UMAMI_DB_PASSWORD}@db:5432/umami
      APP_SECRET: ${UMAMI_APP_SECRET}
      # Optional: names that ad-block lists don't match
      # TRACKER_SCRIPT_NAME: insights.js
    depends_on:
      db:
        condition: service_healthy
    init: true
    restart: always
    healthcheck:
      test: ["CMD-SHELL", "curl -f http://localhost:3000/api/heartbeat"]
      interval: 10s
      timeout: 5s
      retries: 5

  db:
    image: postgres:16-alpine
    environment:
      POSTGRES_DB: umami
      POSTGRES_USER: umami
      POSTGRES_PASSWORD: ${UMAMI_DB_PASSWORD}
    volumes:
      - umami-db:/var/lib/postgresql/data
    restart: always
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U umami -d umami"]
      interval: 10s
      timeout: 5s
      retries: 5

volumes:
  umami-db:
```

`.env` next to it (never commit it):

```bash
UMAMI_DB_PASSWORD=<openssl rand -hex 24>
UMAMI_APP_SECRET=<openssl rand -hex 32>
```

Then:

```bash
docker compose up -d
docker compose logs -f umami     # wait for "Ready"
```

### Reverse proxy and TLS

Give Umami its own subdomain (DNS A record → the server) and proxy it to `127.0.0.1:3001`.
Example for nginx (with certbot for TLS):

```nginx
server {
    server_name stats.example.org;
    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

```bash
certbot --nginx -d stats.example.org
```

With Caddy, the whole block is `stats.example.org { reverse_proxy 127.0.0.1:3001 }`.

### First login

1. Open `https://stats.example.org` and log in with `admin` / `umami`. **Change that password
   immediately** (Settings → Profile).
2. Settings → Websites → Add website: name `exsitu`, domain `exsitu.org`. Copy the Website ID.
3. Set the three `NEXT_PUBLIC_UMAMI_*` variables in `frontend/.env`, rebuild and restart the frontend.
4. Check: open exsitu.org with the browser's network tab open. You should see `script.js` load and
   a `POST …/api/send` on navigation and on an arc click. The Umami realtime view should show the visit.

### Backups and updates

- Back up: `docker compose exec db pg_dump -U umami umami | gzip > umami-$(date +%F).sql.gz`
- Update: change the image tag, then `docker compose pull && docker compose up -d`. Read the
  release notes before major versions.

## Adding an event

Call `track("event_name", { ... })` from `@/lib/analytics` and add the name to the
`AnalyticsEvent` type and to the table above. Never send free text without a length cap, and never
send anything that identifies a person.
