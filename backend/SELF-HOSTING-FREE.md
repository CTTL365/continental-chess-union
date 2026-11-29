# CCU Game Database — zero-monthly-hosting-cost plan

## Goal

Keep the public CCU website and Game Database available without a recurring hosting bill. Use the existing Windows laptop as the API/database machine, Cloudflare Workers/Pages for the static website, and Tailscale Funnel to expose the local API using a stable HTTPS hostname.

This is self-hosted. The laptop must be powered on, awake, connected to the Internet, and running PostgreSQL, FastAPI, and Tailscale whenever visitors need the Game Database.

## Services and cost

- **CCU website:** retain the current Cloudflare Workers/Pages deployment on its existing free workers.dev address.
- **API:** run FastAPI locally on the existing Windows laptop.
- **Database/indexes:** keep files on the laptop's internal SSD. PostgreSQL is already installed, but the current relational schema is too large for the full source.
- **Public HTTPS access:** use Tailscale Funnel. Tailscale's Personal plan is free for non-commercial personal use (up to six users), and Funnel is available on all plans. Funnel publishes a local service using a stable hostname in the tailnet's ts.net domain. The Personal plan is appropriate only while CCU remains genuinely non-commercial.
- **No Render, paid database, Cloudflare R2, or Cloudflare D1 is required.**

Official references:
- Tailscale Personal plan and pricing: https://tailscale.com/pricing
- Tailscale Funnel overview and requirements: https://tailscale.com/docs/features/tailscale-funnel
- Tailscale Funnel CLI: https://tailscale.com/docs/reference/tailscale-cli/funnel
- Cloudflare Workers limits: https://developers.cloudflare.com/workers/platform/limits/
- Cloudflare D1 limits: https://developers.cloudflare.com/d1/platform/limits/
- Cloudflare R2 pricing: https://developers.cloudflare.com/r2/pricing/

Cloudflare D1 Free has a 500 MB maximum per database and 5 GB total account storage, so it cannot hold the whole game database. R2 includes 10 GB-month of Standard storage, less than the 12.3 GB PGN source file alone. Keep the source and indexes on the laptop instead.

## Public API endpoint

After a parent/guardian signs in to the Tailscale client with the free Personal account, enables MagicDNS/HTTPS and allows Funnel for this device, expose the local API on HTTPS port 443:

```powershell
tailscale funnel --bg --https=443 http://127.0.0.1:8000
tailscale funnel status
```

The public URL will be shown by Tailscale and will use the stable form:
`https://<device-name>.<tailnet-name>.ts.net`

Funnel can listen on ports 443, 8443, or 10000; it supports TLS and has a non-configurable bandwidth limit. The service only works while the laptop, Tailscale, API and database are running. Funnel is public, so only expose the read-only CCU API; never expose PostgreSQL itself.

Set the website API base URL to the Funnel HTTPS URL once it exists. The API already has the current CCU workers.dev origin in its CORS allow-list. Do not put DATABASE_URL or any database password into website JavaScript.

## Storage redesign required before full import

The measured benchmark of 10,000 actual OTB games using the first-30-moves relational position schema consumed about 150 MB in PostgreSQL. A straight-line extrapolation to 13,450,696 games is approximately 202 GB. That extrapolation is approximate (opening-transition uniqueness may grow non-linearly), but it proves that blindly importing the entire source into the current PostgreSQL tables could exhaust the laptop's disk.

Before importing the full source, replace the storage-heavy design with a compact on-disk index:

1. Keep the original 12.3 GB PGN file read-only. Do not store a second copy of every full PGN in the database.
2. Build a metadata index (SQLite or a compact equivalent) with game ID, player names, ratings, date, ECO, event/site, result, source headers, and byte offset/length into the original PGN. This keeps full-game search while retrieving the complete original game by seeking to its byte range.
3. Build a compact, sorted position index for the initial position and distinct main-line positions through ply 60 only (30 full moves). Keep game IDs and earliest matching ply. Do not index positions after ply 60.
4. Build opening-transition aggregates through ply 60, preserving win/draw/loss counts and average-rating aggregates.
5. Benchmark progressively (10k, 100k, then 500k games) and measure actual on-disk size, peak temporary space, run time, and query latency. Only then calculate a safe full-import budget with a large free-space reserve.
6. Keep each game's original Source header and include source attribution in the public interface after permission is verified.

The current PostgreSQL database is empty after benchmarks. Do not run the old full-row PostgreSQL importer against the 13.45-million-game source.

## Local availability and power settings

For public visitors to reach the API, the laptop must stay awake and connected. Closing the laptop lid, losing Internet/power, or stopping the Tailscale/API/PostgreSQL services will take the API offline. This is the cost-free trade-off instead of paying for an always-on host.

## Licence gate

The publisher's current Sources page labels Lumbra's Gigabase **CC BY-NC-SA 4.0** and lists `LumbrasGigaBase` as games from existing databases whose origin cannot be clarified; it also lists sources with restrictions or uncertain availability. Do not publish the OTB Complete file to CCU until the publisher confirms in writing that this exact release and its included upstream components may be redistributed in CCU's free, genuinely non-commercial database under the stated license. If permission is confirmed, include attribution and the CC BY-NC-SA 4.0 license, describe changes, preserve every original source tag, and exclude any component not covered by that permission. Licensing contact listed by the publisher: business@lumbrasgigabase.com. A source tag is provenance metadata, not by itself proof of redistribution permission.

## Current state

- The local API is available at http://127.0.0.1:8000 for local testing.
- The local database is empty after benchmarks.
- Tailscale 1.104.7 is installed and its Windows service is running, but it is logged out. No account has been created or connected and Funnel has not been enabled.
- The source PGN remains at C:\Users\anjan\Downloads\LumbrasGigabase_OTB_Complete\LumbrasGigabase_OTB_Complete.pgn.
- The tested importer indexes through 60 plies (30 full moves), but it still duplicates full PGNs into PostgreSQL and is not the compact offset-based importer described above.
- No full import or public API Funnel has been started.
