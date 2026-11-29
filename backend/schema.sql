-- CCU Game Database schema
-- Run once against the PostgreSQL database configured for the API.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS games (
    id BIGSERIAL PRIMARY KEY,
    pgn_sha256 CHAR(64) NOT NULL UNIQUE,
    white VARCHAR(160) NOT NULL,
    black VARCHAR(160) NOT NULL,
    white_elo INT,
    black_elo INT,
    result VARCHAR(10) NOT NULL DEFAULT '*',
    played_date VARCHAR(20),
    played_year SMALLINT,
    eco VARCHAR(5),
    event TEXT,
    site TEXT,
    round VARCHAR(40),
    pgn_text TEXT NOT NULL,
    headers JSONB NOT NULL DEFAULT '{}'::jsonb,
    imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_games_white_trgm
    ON games USING GIN (lower(white) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_games_black_trgm
    ON games USING GIN (lower(black) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_games_event_trgm
    ON games USING GIN (lower(COALESCE(event, '')) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_games_eco
    ON games (eco);
CREATE INDEX IF NOT EXISTS idx_games_played_year
    ON games (played_year);
CREATE INDEX IF NOT EXISTS idx_games_played_date
    ON games (played_date DESC);

-- A row exists for every position in each game's main line.
-- Ply 0 is the initial position, which is important for opening searches.
CREATE TABLE IF NOT EXISTS game_positions (
    zobrist_hash BIGINT NOT NULL,
    game_id BIGINT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    ply SMALLINT NOT NULL,
    PRIMARY KEY (zobrist_hash, game_id, ply)
);

CREATE INDEX IF NOT EXISTS idx_game_positions_game
    ON game_positions (game_id);

CREATE TABLE IF NOT EXISTS opening_stats (
    parent_zobrist BIGINT NOT NULL,
    move_uci VARCHAR(10) NOT NULL,
    move_san VARCHAR(20) NOT NULL,
    next_zobrist BIGINT NOT NULL,
    white_wins INT NOT NULL DEFAULT 0,
    draws INT NOT NULL DEFAULT 0,
    black_wins INT NOT NULL DEFAULT 0,
    elo_sum BIGINT NOT NULL DEFAULT 0,
    elo_count INT NOT NULL DEFAULT 0,
    PRIMARY KEY (parent_zobrist, move_uci)
);

CREATE INDEX IF NOT EXISTS idx_opening_stats_parent
    ON opening_stats (parent_zobrist);
