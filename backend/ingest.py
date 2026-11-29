from __future__ import annotations

import argparse
import hashlib
import os
import re
import sys
from pathlib import Path
from typing import Any

import chess
import chess.pgn
import chess.polyglot
import psycopg2
from dotenv import load_dotenv
from psycopg2.extras import Json, execute_values

load_dotenv()

VALID_RESULTS = {"1-0", "0-1", "1/2-1/2"}


def signed_64(value: int) -> int:
    return value - (1 << 64) if value >= (1 << 63) else value


def rating(header_value: str | None) -> int | None:
    try:
        value = int(header_value or "")
    except (TypeError, ValueError):
        return None
    return value if value > 0 else None


def year_from_date(date_tag: str | None) -> int | None:
    match = re.match(r"^(\d{4})\.", date_tag or "")
    if not match:
        return None
    year = int(match.group(1))
    return year if 1800 <= year <= 2100 else None


def export_pgn(game: chess.pgn.Game) -> str:
    exporter = chess.pgn.StringExporter(headers=True, variations=True, comments=True)
    return game.accept(exporter)


_POLYGLOT_RANDOM = chess.polyglot.POLYGLOT_RANDOM_ARRAY


def _polyglot_piece_key(piece: chess.Piece | None, square: chess.Square) -> int:
    if piece is None:
        return 0
    piece_index = (piece.piece_type - 1) * 2 + int(piece.color)
    return _POLYGLOT_RANDOM[64 * piece_index + square]


def _polyglot_state_key(board: chess.Board) -> int:
    value = 0
    if board.has_kingside_castling_rights(chess.WHITE):
        value ^= _POLYGLOT_RANDOM[768]
    if board.has_queenside_castling_rights(chess.WHITE):
        value ^= _POLYGLOT_RANDOM[769]
    if board.has_kingside_castling_rights(chess.BLACK):
        value ^= _POLYGLOT_RANDOM[770]
    if board.has_queenside_castling_rights(chess.BLACK):
        value ^= _POLYGLOT_RANDOM[771]

    if board.ep_square is not None:
        if board.turn == chess.WHITE:
            ep_mask = chess.shift_down(chess.BB_SQUARES[board.ep_square])
        else:
            ep_mask = chess.shift_up(chess.BB_SQUARES[board.ep_square])
        ep_mask = chess.shift_left(ep_mask) | chess.shift_right(ep_mask)
        if ep_mask & board.pawns & board.occupied_co[board.turn]:
            value ^= _POLYGLOT_RANDOM[772 + chess.square_file(board.ep_square)]

    if board.turn == chess.WHITE:
        value ^= _POLYGLOT_RANDOM[780]
    return value


def push_with_polyglot_hash(
    board: chess.Board,
    move: chess.Move,
    current_hash: int,
) -> int:
    """Push one move and update its Polyglot hash incrementally.

    Rare or non-standard moves fall back to python-chess's reference hasher.
    """
    if (
        move == chess.Move.null()
        or board.chess960
        or type(board) is not chess.Board
        or move.drop is not None
    ):
        board.push(move)
        return chess.polyglot.zobrist_hash(board)

    value = current_hash ^ _polyglot_state_key(board)
    moving_piece = board.piece_at(move.from_square)
    if moving_piece is None:
        board.push(move)
        return chess.polyglot.zobrist_hash(board)

    value ^= _polyglot_piece_key(moving_piece, move.from_square)

    if board.is_en_passant(move):
        capture_square = (
            move.to_square - 8
            if board.turn == chess.WHITE
            else move.to_square + 8
        )
    else:
        capture_square = move.to_square

    captured_piece = board.piece_at(capture_square)
    if captured_piece is not None:
        value ^= _polyglot_piece_key(captured_piece, capture_square)

    if board.is_castling(move):
        rank = chess.square_rank(move.from_square)
        if board.is_kingside_castling(move):
            rook_from = chess.square(7, rank)
            rook_to = chess.square(5, rank)
        else:
            rook_from = chess.square(0, rank)
            rook_to = chess.square(3, rank)
        rook = board.piece_at(rook_from)
        if rook is None:
            board.push(move)
            return chess.polyglot.zobrist_hash(board)
        value ^= _polyglot_piece_key(rook, rook_from)
        value ^= _polyglot_piece_key(rook, rook_to)

    promoted_type = move.promotion or moving_piece.piece_type
    promoted_piece = chess.Piece(promoted_type, board.turn)
    value ^= _polyglot_piece_key(promoted_piece, move.to_square)

    board.push(move)
    value ^= _polyglot_state_key(board)
    return value


def flush(
    cur: Any,
    positions: list[tuple[int, int, int]],
    openings: list[tuple[Any, ...]],
) -> None:
    if positions:
        execute_values(
            cur,
            """
            INSERT INTO game_positions (zobrist_hash, game_id, ply)
            VALUES %s
            ON CONFLICT DO NOTHING
            """,
            positions,
            page_size=5000,
        )
        positions.clear()

    if openings:
        # A single multi-row INSERT cannot update the same ON CONFLICT key twice.
        # Aggregate each transition across this transaction before sending it to PostgreSQL.
        totals: dict[tuple[int, str], list[Any]] = {}
        for row in openings:
            key = (row[0], row[1])
            if key not in totals:
                totals[key] = list(row)
            else:
                acc = totals[key]
                for index in range(4, 9):
                    acc[index] += row[index]

        aggregated = list(totals.values())
        execute_values(
            cur,
            """
            INSERT INTO opening_stats (
                parent_zobrist, move_uci, move_san, next_zobrist,
                white_wins, draws, black_wins, elo_sum, elo_count
            )
            VALUES %s
            ON CONFLICT (parent_zobrist, move_uci) DO UPDATE SET
                move_san = EXCLUDED.move_san,
                next_zobrist = EXCLUDED.next_zobrist,
                white_wins = opening_stats.white_wins + EXCLUDED.white_wins,
                draws = opening_stats.draws + EXCLUDED.draws,
                black_wins = opening_stats.black_wins + EXCLUDED.black_wins,
                elo_sum = opening_stats.elo_sum + EXCLUDED.elo_sum,
                elo_count = opening_stats.elo_count + EXCLUDED.elo_count
            """,
            aggregated,
            page_size=2000,
        )
        openings.clear()


def ingest_file(
    file_path: Path,
    database_url: str,
    batch_size: int = 2000,
    position_depth: int = 60,
    opening_depth: int = 60,
) -> tuple[int, int]:
    imported = 0
    duplicates = 0
    pending_positions: list[tuple[int, int, int]] = []
    pending_openings: list[tuple[int, str, str, int, int, int, int, int, int]] = []
    pending_games = 0

    with file_path.open("r", encoding="utf-8-sig", errors="replace") as pgn_file:
        with psycopg2.connect(database_url) as conn:
            with conn.cursor() as cur:
                while True:
                    game = chess.pgn.read_game(pgn_file)
                    if game is None:
                        break

                    headers = {str(k): str(v) for k, v in game.headers.items()}
                    white = headers.get("White", "").strip()
                    black = headers.get("Black", "").strip()
                    if not white or not black:
                        print("Skipping a game without both player names.", file=sys.stderr)
                        continue

                    result = headers.get("Result", "*")
                    white_elo = rating(headers.get("WhiteElo"))
                    black_elo = rating(headers.get("BlackElo"))
                    average_elo = (
                        (white_elo + black_elo) // 2
                        if white_elo is not None and black_elo is not None
                        else None
                    )

                    pgn_text = export_pgn(game).strip() + "\n"
                    digest = hashlib.sha256(pgn_text.encode("utf-8")).hexdigest()
                    played_date = headers.get("Date")
                    played_year = year_from_date(played_date)
                    eco = headers.get("ECO", "").strip().upper() or None

                    cur.execute(
                        """
                        INSERT INTO games (
                            pgn_sha256, white, black, white_elo, black_elo, result,
                            played_date, played_year, eco, event, site, round,
                            pgn_text, headers
                        )
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                        ON CONFLICT (pgn_sha256) DO NOTHING
                        RETURNING id
                        """,
                        (
                            digest, white, black, white_elo, black_elo, result,
                            played_date, played_year, eco, headers.get("Event"),
                            headers.get("Site"), headers.get("Round"), pgn_text, Json(headers),
                        ),
                    )
                    inserted = cur.fetchone()
                    if inserted is None:
                        duplicates += 1
                        continue

                    game_id = int(inserted[0])
                    imported += 1
                    pending_games += 1

                    board = game.board()
                    current_hash = chess.polyglot.zobrist_hash(board)
                    pending_positions.append((signed_64(current_hash), game_id, 0))

                    seen_transitions: set[tuple[int, str]] = set()
                    index_depth = max(position_depth, opening_depth)
                    for ply, move in enumerate(game.mainline_moves(), start=1):
                        if ply > index_depth:
                            break

                        parent_hash = current_hash
                        if ply <= opening_depth:
                            move_san = board.san(move)
                            move_uci = move.uci()

                        current_hash = push_with_polyglot_hash(board, move, current_hash)
                        next_hash = signed_64(current_hash)

                        if ply <= position_depth:
                            pending_positions.append((next_hash, game_id, ply))

                        if ply <= opening_depth and result in VALID_RESULTS:
                            transition = (signed_64(parent_hash), move_uci)
                            if transition not in seen_transitions:
                                seen_transitions.add(transition)
                                pending_openings.append(
                                    (
                                        signed_64(parent_hash), move_uci, move_san, next_hash,
                                        int(result == "1-0"),
                                        int(result == "1/2-1/2"),
                                        int(result == "0-1"),
                                        average_elo or 0,
                                        int(average_elo is not None),
                                    )
                                )

                    if pending_games >= batch_size:
                        flush(cur, pending_positions, pending_openings)
                        conn.commit()
                        pending_games = 0

                flush(cur, pending_positions, pending_openings)
                conn.commit()

    return imported, duplicates


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Import PGN games into the CCU PostgreSQL game database."
    )
    parser.add_argument("pgn_file", type=Path, help="Path to a .pgn file")
    parser.add_argument(
        "--batch-size", type=int, default=2000,
        help="Number of newly inserted games per database transaction (default: 2000)",
    )
    parser.add_argument(
        "--position-depth", type=int, default=60,
        help="Maximum half-move indexed for position searches (default: 60 = 30 full moves)",
    )
    parser.add_argument(
        "--opening-depth", type=int, default=60,
        help="Maximum half-move used for opening statistics (default: 60 = 30 full moves)",
    )
    args = parser.parse_args()

    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        parser.error("Set DATABASE_URL in the environment before running ingestion.")
    if not args.pgn_file.is_file():
        parser.error(f"PGN file does not exist: {args.pgn_file}")
    if args.batch_size < 1 or args.position_depth < 0 or args.opening_depth < 0:
        parser.error("--batch-size must be positive and index depths cannot be negative.")

    imported, duplicates = ingest_file(
        args.pgn_file,
        database_url,
        batch_size=args.batch_size,
        position_depth=args.position_depth,
        opening_depth=args.opening_depth,
    )
    print(f"Imported {imported:,} new games; skipped {duplicates:,} exact PGN duplicates.")


if __name__ == "__main__":
    main()