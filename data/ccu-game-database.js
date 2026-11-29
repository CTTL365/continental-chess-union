(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const root = $('database');
  if (!root) return;

  const API_BASE = String(window.CCU_GAME_API_BASE || 'https://dragonlp.taila53520.ts.net').replace(/\/+$/, '');
  const LIMIT = 50;
  let offset = 0;
  let total = 0;
  let requestNumber = 0;
  let activeController = null;

  const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));

  function setStatus(message, kind) {
    const node = $('cgdb-status');
    node.textContent = message;
    node.dataset.state = kind || 'info';
  }

  function setConnection(online, label) {
    const badge = $('cgdb-badge');
    badge.textContent = label || (online ? 'API ONLINE' : 'API OFFLINE');
    badge.dataset.state = online ? 'online' : 'offline';
    root.dataset.connection = online ? 'online' : 'offline';
  }

  function filters() {
    return {
      player: $('cgdb-player').value.trim(),
      event: $('cgdb-event').value.trim(),
      year: $('cgdb-year').value.trim(),
      eco: $('cgdb-eco').value.trim().toUpperCase()
    };
  }

  function hasFilters(f) {
    return Boolean(f.player || f.event || f.year || f.eco);
  }

  async function requestJson(path, signal) {
    const response = await fetch(API_BASE + path, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      credentials: 'omit',
      signal
    });
    let payload = null;
    try { payload = await response.json(); } catch (error) { /* handled below */ }
    if (!response.ok) {
      const detail = payload && payload.detail ? payload.detail : 'Request failed with HTTP ' + response.status;
      throw new Error(detail);
    }
    return payload;
  }

  function playerCell(name, elo) {
    return '<strong>' + esc(name || 'Unknown') + '</strong>' +
      (elo ? '<small>' + esc(elo) + '</small>' : '');
  }

  function renderRows(items, append) {
    const tbody = $('cgdb-results');
    if (!append) tbody.innerHTML = '';
    if (!items.length && !append) {
      const f = filters();
      const message = total === 0 && !hasFilters(f)
        ? 'The API is connected, but no games have been imported into the public collection yet.'
        : 'No games match these filters.';
      tbody.innerHTML = '<tr><td colspan="7" class="cgdb-empty">' + esc(message) + '</td></tr>';
      return;
    }

    const html = items.map((game) => {
      const date = game.played_date || (game.played_year ? String(game.played_year) : '—');
      const event = game.event || '—';
      const site = game.site || '';
      return '<tr>' +
        '<td>' + esc(date) + '</td>' +
        '<td>' + playerCell(game.white, game.white_elo) + '</td>' +
        '<td>' + playerCell(game.black, game.black_elo) + '</td>' +
        '<td class="cgdb-score">' + esc(game.result || '*') + '</td>' +
        '<td><strong>' + esc(event) + '</strong>' + (site ? '<small>' + esc(site) + '</small>' : '') + '</td>' +
        '<td>' + esc(game.eco || '—') + '</td>' +
        '<td><button type="button" class="cgdb-view" data-cgdb-view="' + esc(game.id) + '">View game</button></td>' +
      '</tr>';
    }).join('');
    tbody.insertAdjacentHTML('beforeend', html);
  }

  async function searchGames(append) {
    const version = ++requestNumber;
    if (activeController) activeController.abort();
    activeController = new AbortController();
    const signal = activeController.signal;
    const f = filters();

    if (!append) {
      offset = 0;
      $('cgdb-results').innerHTML = '<tr><td colspan="7" class="cgdb-empty">Searching the collection…</td></tr>';
      $('cgdb-selected').innerHTML = '<p class="cgdb-empty">Choose a game from the results to view its complete PGN.</p>';
      $('cgdb-next').hidden = true;
    }

    $('cgdb-search').disabled = true;
    $('cgdb-refresh').disabled = true;
    $('cgdb-next').disabled = true;
    setStatus('Searching the CCU Game Database…');

    const params = new URLSearchParams();
    if (f.player) params.set('player', f.player);
    if (f.event) params.set('event', f.event);
    if (f.year) params.set('year', f.year);
    if (f.eco) params.set('eco', f.eco);
    params.set('limit', String(LIMIT));
    params.set('offset', String(append ? offset : 0));

    try {
      const data = await requestJson('/api/games?' + params.toString(), signal);
      if (version !== requestNumber) return;
      const items = Array.isArray(data.items) ? data.items : [];
      total = Number(data.total || 0);
      renderRows(items, Boolean(append));
      offset = (append ? offset : 0) + items.length;

      $('cgdb-total').textContent = total.toLocaleString() + (total === 1 ? ' game' : ' games');
      $('cgdb-page').textContent = total
        ? 'Showing ' + Math.min(offset, total).toLocaleString() + ' of ' + total.toLocaleString()
        : 'No records yet';
      $('cgdb-next').hidden = offset >= total || items.length === 0;
      $('cgdb-next').disabled = false;

      setConnection(true);
      if (total === 0 && !hasFilters(f)) {
        setStatus('Connected successfully. The public collection is empty until its first approved import.', 'success');
      } else {
        setStatus('Search complete. ' + total.toLocaleString() + ' matching games found.', 'success');
      }
    } catch (error) {
      if (error && error.name === 'AbortError') return;
      if (version !== requestNumber) return;
      setConnection(false);
      setStatus('Could not reach the CCU Game Database: ' + (error.message || 'Network error') + '. Check that the host laptop and API are online.', 'error');
      if (!append) {
        $('cgdb-results').innerHTML = '<tr><td colspan="7" class="cgdb-empty">The game database is temporarily unavailable. Use Refresh to try again.</td></tr>';
      }
      $('cgdb-total').textContent = 'Unavailable';
      $('cgdb-page').textContent = '';
      $('cgdb-next').hidden = true;
    } finally {
      if (version === requestNumber) {
        $('cgdb-search').disabled = false;
        $('cgdb-refresh').disabled = false;
        $('cgdb-next').disabled = false;
      }
    }
  }

  async function showGame(gameId) {
    const panel = $('cgdb-selected');
    panel.innerHTML = '<p class="cgdb-empty">Loading the selected game…</p>';
    try {
      const game = await requestJson('/api/games/' + encodeURIComponent(gameId));
      const headers = game.headers && typeof game.headers === 'object' ? game.headers : {};
      const source = headers.Source ? ' · Source: ' + headers.Source : '';
      const date = game.played_date || (game.played_year ? String(game.played_year) : '');
      const pgn = String(game.pgn_text || '');
      const safeName = ('CCU-' + (game.white || 'White') + '-vs-' + (game.black || 'Black'))
        .replace(/[^a-z0-9_-]+/gi, '-').slice(0, 100);

      panel.innerHTML =
        '<div class="cgdb-game-head"><div>' +
          '<span class="cgdb-kicker">SELECTED GAME · #' + esc(game.id) + '</span>' +
          '<h3>' + esc(game.white || 'Unknown') + ' — ' + esc(game.black || 'Unknown') + '</h3>' +
          '<p>' + esc(game.event || 'Untitled event') + '</p>' +
          '<small>' + esc([date, game.site, game.round ? 'Round ' + game.round : '', game.eco ? 'ECO ' + game.eco : '', game.result, source].filter(Boolean).join(' · ')) + '</small>' +
        '</div><strong class="cgdb-game-score">' + esc(game.result || '*') + '</strong></div>' +
        '<div class="cgdb-actions">' +
          '<button type="button" class="lbc-action primary" id="cgdb-download">Download PGN</button>' +
          '<button type="button" class="lbc-action" id="cgdb-lichess">Analyse on Lichess ↗</button>' +
        '</div>' +
        '<div class="cgdb-notation"><b>Complete PGN</b><pre>' + esc(pgn || 'No PGN text is stored for this record.') + '</pre></div>';

      $('cgdb-download').addEventListener('click', () => {
        const blob = new Blob([pgn], { type: 'application/x-chess-pgn;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = safeName + '.pgn';
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
      });

      $('cgdb-lichess').addEventListener('click', () => {
        if (!pgn) return;
        window.open('https://lichess.org/analysis/pgn/' + encodeURIComponent(pgn), '_blank', 'noopener,noreferrer');
      });
    } catch (error) {
      panel.innerHTML = '<p class="cgdb-empty cgdb-error">Could not load this game: ' + esc(error.message || 'Network error') + '</p>';
    }
  }

  $('cgdb-form').addEventListener('submit', (event) => {
    event.preventDefault();
    searchGames(false);
  });

  $('cgdb-refresh').addEventListener('click', () => searchGames(false));
  $('cgdb-clear').addEventListener('click', () => {
    $('cgdb-form').reset();
    searchGames(false);
  });
  $('cgdb-next').addEventListener('click', () => searchGames(true));
  $('cgdb-results').addEventListener('click', (event) => {
    const button = event.target.closest('[data-cgdb-view]');
    if (button) showGame(button.dataset.cgdbView);
  });

  $('cgdb-eco').addEventListener('input', (event) => {
    event.target.value = event.target.value.toUpperCase().replace(/[^A-E][^0-9]/g, '').slice(0, 3);
  });

  async function boot() {
    setConnection(false, 'CONNECTING');
    setStatus('Connecting to the CCU Game Database API…');
    try {
      await requestJson('/health');
      setConnection(true);
      await searchGames(false);
    } catch (error) {
      setConnection(false);
      setStatus('The CCU API is offline or unreachable. The host laptop must be awake and connected to the internet.', 'error');
      $('cgdb-results').innerHTML = '<tr><td colspan="7" class="cgdb-empty">Could not connect. Use Refresh when the API is available.</td></tr>';
      $('cgdb-total').textContent = 'Unavailable';
    }
  }

  $('cgdb-total').textContent = 'Checking collection…';
  $('cgdb-page').textContent = '';
  $('cgdb-next').hidden = true;
  boot();
})();