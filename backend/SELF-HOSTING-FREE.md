# CCU Game Database — zero-monthly-hosting-cost plan

## Goal

Keep the public CCU website and Game Database available without a recurring hosting bill. Use the existing Windows laptop as the API/database machine and Cloudflare's free services for the website and network ingress.

This is a self-hosted design, not a managed-hosting design. The laptop must be powered on, awake, connected to the Internet, and running the database/API/tunnel whenever visitors need the Game Database.

## Services and cost

- **CCU website:** retain the current Cloudflare Workers/Pages free deployment.
- **API:** run FastAPI locally on the existing laptop.
- **Database/indexes:** keep files on the laptop's internal SSD; the existing PostgreSQL service is already installed, but the current relational schema is too large for the full 13.45-million-game source.
- **Network ingress:** use Cloudflare Tunnel. Quick Tunnels are free and require no account/domain, but are temporary test tunnels: the hostname changes whenever the process restarts and the URL stops working when the process exits. They have no uptime guarantee and a 200-in-flight-request limit. Do not mistake a Quick Tunnel for production-grade permanent hosting.
- **No Render, paid database, R2, or D1 is required for this plan.**

Current Cloudflare free-plan limits must be respected: Workers Free has 100,000 requests per day and 10 ms CPU time per invocation. D1 Free has a 500 MB maximum per database and 5 GB total account storage; R2's monthly free storage allowance is 10 GB-month. The 12.3 GB PGN source alone is larger than R2's free storage allowance, and the full searchable database cannot fit in D1 Free.

Official references:
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/
- https://developers.cloudflare.com/d1/platform/limits/
- https://developers.cloudflare.com/r2/pricing/

## Public URL considerations

A Quick Tunnel gives a temporary HTTPS URL on trycloudflare.com. It is useful for an initial public test, but it changes after restart. A persistent named Tunnel needs a hostname on a domain configured in the Cloudflare account. If CCU only has its workers.dev address and no custom domain, use the temporary tunnel for testing first; do not promise a permanent API URL until a stable hostname solution is available.

A stable Cloudflare Worker on the existing workers.dev address can act as a small reverse-proxy façade to the current Quick Tunnel origin, but the origin URL still has to be refreshed whenever the Quick Tunnel changes. Keep the origin in a Worker environment variable, never in browser-visible database credentials.

## Storage redesign required before full import

The measured benchmark of 10,000 actual OTB games using the first-30-moves relational position schema consumed about 150 MB in PostgreSQL. A straight-line extrapolation to 13,450,696 games is approximately 202 GB. That extrapolation is approximate (opening-transition uniqueness may grow non-linearly), but it proves that blindly importing the entire source into the current PostgreSQL tables could exhaust the laptop's disk.

Before importing the full source, replace the storage-heavy design with a compact on-disk index:

1. Keep the original 12.3 GB PGN file read-only. Do not store a second copy of every full PGN in the database.
2. Build a metadata index (SQLite or a compact equivalent) with game ID, player names, ratings, date, ECO, event/site, result, source headers, and byte offset/length into the original PGN. This keeps full-game search while retrieving the complete original game by seeking to its byte range.
3. Build a compact, sorted position index for the initial position and distinct main-line positions through ply 60 only (30 full moves). Keep game IDs and earliest matching ply. Do not index positions after ply 60.
4. Build opening-transition aggregates through ply 60, preserving win/draw/loss counts and average-rating aggregates.
5. Benchmark progressively (10k, 100k, then 500k games) and measure actual on-disk size, peak temporary space, run time, and query latency. Only then calculate a safe full-import budget with a large free-space reserve.
6. Keep each game's original Source header and include source attribution in the public interface after permission is verified.

The existing PostgreSQL benchmark data has been cleared. Do not run the old full-row PostgreSQL importer against the 13.45-million-game source.

## Local availability and power settings

For public visitors to reach the API, the laptop must stay awake and connected. Configure Windows sleep/power settings appropriately only after the owner understands the battery, heat, and electricity trade-offs. Closing the laptop lid or losing Internet/power will take the API offline. This is the cost-free trade-off instead of paying for an always-on host.

## Licence gate

Do not publish the Gigabase until the publisher confirms that the complete OTB Complete release, including the historical/independent components, may be shared as part of CCU's free, genuinely non-commercial database under the stated CC BY-NC 4.0 terms. Preserve each game's original source tags. The presence of a source tag is not itself proof of redistribution permission.

## Current state

- The local API is available at http://127.0.0.1:8000 for local testing.
- The local database is empty after benchmarks.
- The source PGN remains at C:\Users\anjan\Downloads\LumbrasGigabase_OTB_Complete\LumbrasGigabase_OTB_Complete.pgn.
- The tested importer indexes through 60 plies (30 full moves), but it still duplicates full PGNs into PostgreSQL and is not the compact offset-based importer described above.
- No full import or public API tunnel has been started.
