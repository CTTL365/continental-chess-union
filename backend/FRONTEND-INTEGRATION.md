# Connecting the Cloudflare website to this API

The website and API are separate services. Once the backend is deployed, set its public HTTPS origin in the website's configuration as **CCU_GAME_API_BASE**. Do not place **DATABASE_URL** or any database password in browser code.

## Search games

~~~js
const API = window.CCU_GAME_API_BASE.replace(/\/$/, "");

async function searchGames({ player, eco, year, event, limit = 50, offset = 0 } = {}) {
  const params = new URLSearchParams();
  if (player) params.set("player", player);
  if (eco) params.set("eco", eco);
  if (year) params.set("year", String(year));
  if (event) params.set("event", event);
  params.set("limit", String(limit));
  params.set("offset", String(offset));

  const response = await fetch(API + "/api/games?" + params.toString());
  if (!response.ok) throw new Error("Game search failed: " + response.status);
  return response.json();
}
~~~

## Load a game

~~~js
async function getGame(gameId) {
  const response = await fetch(API + "/api/games/" + encodeURIComponent(gameId));
  if (!response.ok) throw new Error("Could not load game: " + response.status);
  return response.json(); // Includes pgn_text
}
~~~

## Query a position

~~~js
async function getPosition(fen) {
  const params = new URLSearchParams({ fen });
  const response = await fetch(API + "/api/position?" + params.toString());
  if (!response.ok) throw new Error("Position lookup failed: " + response.status);
  return response.json(); // { moves, games, position_index: { max_full_moves: 30, max_plies: 60 } }
}
~~~

The browser must send requests from an origin listed in **CCU_CORS_ORIGINS**. The API only exposes read endpoints; ingest PGN files on the backend host or a trusted local machine, never through a public browser endpoint.