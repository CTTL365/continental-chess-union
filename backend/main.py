from __future__ import annotations

import os
from contextlib import asynccontextmanager, contextmanager
from typing import Any, Iterator

import chess
import chess.polyglot
import psycopg2
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from psycopg2.extras import RealDictCursor
from psycopg2.pool import ThreadedConnectionPool

load_dotenv()

POSITION_INDEX_MAX_PLIES = int(os.environ.get("CCU_POSITION_INDEX_MAX_PLIES", "60"))


def signed_64(value: int) -> int:
    """Convert an unsigned Polyglot hash to PostgreSQL's signed BIGINT range."""
    return value - (1 << 64) if value >= (1 << 63) else value


def fen_to_hash(fen: str) -> int:
    try:
        board = chess.Board(fen)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=f"Invalid FEN: {exc}") from exc
    if not board.is_valid():
        raise HTTPException(status_code=422, detail="FEN describes an invalid chess position.")
    return signed_64(chess.polyglot.zobrist_hash(board))


@asynccontextmanager
async def lifespan(app: FastAPI):
    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        raise RuntimeError("DATABASE_URL must be configured before the API starts.")

    minconn = int(os.environ.get("CCU_DB_POOL_MIN", "1"))
    maxconn = int(os.environ.get("CCU_DB_POOL_MAX", "10"))
    if minconn < 1 or maxconn < minconn:
        raise RuntimeError("Invalid database pool configuration.")

    app.state.db_pool = ThreadedConnectionPool(minconn, maxconn, database_url)
    try:
        yield
    finally:
        app.state.db_pool.closeall()


app = FastAPI(
    title="CCU Game Database API",
    version="1.0.0",
    description="Search complete chess games and query positions/openings through the first 30 full moves.",
    lifespan=lifespan,
)

origins = [
    origin.strip()
    for origin in os.environ.get(
        "CCU_CORS_ORIGINS",
        "https://continental-chess-union.ccuchess.workers.dev,http://localhost:8787",
    ).split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=False,
    allow_methods=["GET", "OPTIONS"],
    allow_headers=["*"],
)


@contextmanager
def db_cursor() -> Iterator[RealDictCursor]:
    pool: ThreadedConnectionPool = app.state.db_pool
    conn = pool.getconn()
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            yield cur
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        pool.putconn(conn)


@app.get("/health")
def health() -> dict[str, str]:
    with db_cursor() as cur:
        cur.execute("SELECT 1")
        cur.fetchone()
    return {"status": "ok", "service": "ccu-game-database"}


@app.get("/api/games")
def search_games(
    player: str | None = Query(default=None, max_length=160),
    eco: str | None = Query(default=None, min_length=3, max_length=3),
    year: int | None = Query(default=None, ge=1800, le=2100),
    event: str | None = Query(default=None, max_length=200),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=1_000_000),
) -> dict[str, Any]:
    conditions: list[str] = []
    params: list[Any] = []

    if player:
        conditions.append("(lower(white) LIKE lower(%s) OR lower(black) LIKE lower(%s))")
        pattern = f"%{player.strip()}%"
        params.extend([pattern, pattern])
    if eco:
        conditions.append("eco = %s")
        params.append(eco.strip().upper())
    if year is not None:
        conditions.append("played_year = %s")
        params.append(year)
    if event:
        conditions.append("(lower(COALESCE(event, '')) LIKE lower(%s) OR lower(COALESCE(site, '')) LIKE lower(%s))")
        pattern = f"%{event.strip()}%"
        params.extend([pattern, pattern])

    where_sql = " WHERE " + " AND ".join(conditions) if conditions else ""
    with db_cursor() as cur:
        cur.execute(f"SELECT COUNT(*) AS total FROM games{where_sql}", params)
        total = int(cur.fetchone()["total"])
        cur.execute(
            """
            SELECT id, white, black, white_elo, black_elo, result,
                   played_date, played_year, eco, event, site, round
            FROM games
            """
            + where_sql
            + """
            ORDER BY played_date DESC NULLS LAST, id DESC
            LIMIT %s OFFSET %s
            """,
            params + [limit, offset],
        )
        items = cur.fetchall()

    return {"items": items, "total": total, "limit": limit, "offset": offset}


@app.get("/api/games/{game_id}")
def get_game(game_id: int) -> dict[str, Any]:
    with db_cursor() as cur:
        cur.execute(
            """
            SELECT id, white, black, white_elo, black_elo, result,
                   played_date, played_year, eco, event, site, round, pgn_text, headers
            FROM games
            WHERE id = %s
            """,
            (game_id,),
        )
        game = cur.fetchone()
    if game is None:
        raise HTTPException(status_code=404, detail="Game not found.")
    return game


@app.get("/api/position")
def lookup_position(
    fen: str = Query(..., min_length=10, max_length=120),
) -> dict[str, Any]:
    position_hash = fen_to_hash(fen)
    with db_cursor() as cur:
        cur.execute(
            """
            SELECT move_san, move_uci, white_wins, draws, black_wins,
                   (white_wins + draws + black_wins) AS total_games,
                   CASE WHEN elo_count > 0
                        THEN ROUND(elo_sum::numeric / elo_count)::int
                        ELSE NULL END AS average_elo
            FROM opening_stats
            WHERE parent_zobrist = %s
            ORDER BY total_games DESC, move_uci
            LIMIT 15
            """,
            (position_hash,),
        )
        moves = cur.fetchall()

        cur.execute(
            """
            SELECT g.id, g.white, g.black, g.white_elo, g.black_elo,
                   g.result, g.played_date, g.eco, g.event, gp.ply
            FROM game_positions AS gp
            JOIN games AS g ON g.id = gp.game_id
            WHERE gp.zobrist_hash = %s
            ORDER BY GREATEST(COALESCE(g.white_elo, 0), COALESCE(g.black_elo, 0)) DESC,
                     g.played_date DESC NULLS LAST
            LIMIT 25
            """,
            (position_hash,),
        )
        games = cur.fetchall()

    return {
        "moves": moves,
        "games": games,
        "position_index": {
            "max_full_moves": POSITION_INDEX_MAX_PLIES // 2,
            "max_plies": POSITION_INDEX_MAX_PLIES,
        },
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=int(os.environ.get("PORT", "8000")),
        reload=False,
    )