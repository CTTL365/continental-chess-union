# CCU Game Database API

This is the separate Python/PostgreSQL service for the CCU Game Database. The public website continues to run on Cloudflare Pages/Workers; this backend is deployed as a separate service and is not served as static website assets.

## Included

- PostgreSQL schema for games, main-line positions and opening statistics.
- Streaming PGN ingestion with exact-PGN SHA-256 deduplication.
- Polyglot Zobrist position lookup, including the initial position (ply 0).
- Read-only FastAPI endpoints for game search, game retrieval and position exploration.
- Environment-based database credentials and an explicit CORS allow-list.

## 1. Create and configure PostgreSQL

Create a PostgreSQL database and a dedicated application user. Run the schema:

\`\`\`bash
psql "$DATABASE_URL" -f schema.sql
\`\`\`

The schema enables PostgreSQL's \`pg_trgm\` extension for player and event substring searches. Your database provider must allow that extension.

## 2. Install and run locally

Python 3.10 or newer is recommended.

\`\`\`bash
python -m venv .venv
# Windows PowerShell:
.venv\\Scripts\\Activate.ps1
# macOS/Linux:
# source .venv/bin/activate

pip install -r requirements.txt
\`\`\`

Copy \`.env.example\` to \`.env\` and fill in your local database URL. The backend loads this file automatically. Do not commit a real \`.env\` file or paste a database password into source code.

Run the API:

\`\`\`bash
uvicorn main:app --reload --host 127.0.0.1 --port 8000
\`\`\`

Health check: \`http://127.0.0.1:8000/health\`

## 3. Import a permitted PGN collection

After running the schema:

\`\`\`bash
python ingest.py path/to/collection.pgn
\`\`\`

The importer:
- Stores the PGN and core searchable headers.
- Saves the initial position and each distinct main-line position through the first 30 full moves (60 plies).
- Builds opening statistics through the first 30 full moves (60 plies) by default.
- Stores complete PGNs and core headers, including source attribution, regardless of position-index depth.
- Skips exact repeated PGN records using a SHA-256 digest.
- Does not treat a repeated external \`GameId\` tag by itself as a duplicate.

To change batch size or opening depth:

\`\`\`bash
python ingest.py path/to/collection.pgn --batch-size 2000 --position-depth 60 --opening-depth 60
\`\`\`

## 4. API endpoints

- \`GET /health\`
- \`GET /api/games?player=Carlsen&eco=B90&year=2024&event=World\`
- \`GET /api/games/{game_id}\`
- \`GET /api/position?fen=<URL-encoded-FEN>\`

Search parameters can be combined. Results are paginated with \`limit\` (max 100) and \`offset\`.

## 5. Deploy separately from Cloudflare\n\nFor a no-monthly-hosting-cost approach using the existing laptop, local database, and Cloudflare Tunnel, see [SELF-HOSTING-FREE.md](SELF-HOSTING-FREE.md).\n

Deploy this \`backend/\` directory to a Python-capable host that can reach your PostgreSQL database. Configure:

- \`DATABASE_URL\`: the provider's PostgreSQL connection URL.
- \`CCU_CORS_ORIGINS\`: comma-separated exact origins for the deployed CCU website and any local development origin you use.
- \`PORT\`: optional; defaults to 8000.
- \`CCU_DB_POOL_MIN\` and \`CCU_DB_POOL_MAX\`: optional connection-pool bounds.

- CCU_POSITION_INDEX_MAX_PLIES: API-reported position-index depth. Keep it in sync with the ingestion --position-depth setting (default 60 plies = 30 full moves).

Example start command:

\`\`\`bash
uvicorn main:app --host 0.0.0.0 --port $PORT
\`\`\`

The backend is intentionally not wired into the live website yet: the API host URL and database credentials must be supplied by the site owner after choosing a backend host and PostgreSQL provider. Do not put database credentials in browser JavaScript. Only expose the read-only API endpoints publicly.

## Technical notes

- Position keys use Polyglot Zobrist hashes, stored as signed PostgreSQL BIGINT values.
- The default position/opening horizon is 60 plies (30 full moves). Position searches beyond that horizon are not guaranteed to return the game; full PGN notation remains available through game search and retrieval.
- The position table stores each distinct position once per game, recording its earliest main-line ply, to avoid storing repeated occurrences in the same game.
- Position lookups are based on exact board state (including side to move, castling rights and en-passant state as encoded by Polyglot).
- Position rows cover the PGN main line only through ply 60 (30 full moves). Full game moves, comments and side variations are preserved in the saved PGN text. A position after the indexed horizon is not guaranteed to be found by position search.
- Opening statistics are aggregated from decisive and drawn games only. Unfinished games remain searchable but do not affect win/draw/loss statistics.
- Re-running an import skips exact serialized PGN matches. It does not infer duplicates from names, dates or third-party IDs.