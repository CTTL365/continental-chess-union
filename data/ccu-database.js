(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const fileInput = $('ccu-db-file');
  if (!fileInput) return;

  let games = [];
  let filtered = [];
  let visibleCount = 50;
  let selectedIndex = -1;

  const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));

  function openLocalStore() {
    return new Promise((resolve) => {
      if (!('indexedDB' in window)) return resolve(null);
      let request;
      try {
        request = indexedDB.open('ccu-game-library', 1);
      } catch (error) {
        return resolve(null);
      }
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('files')) {
          request.result.createObjectStore('files');
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    });
  }

  async function saveLocalPgn(raw) {
    const db = await openLocalStore();
    if (!db) return false;
    return new Promise((resolve) => {
      let tx;
      try {
        tx = db.transaction('files', 'readwrite');
        tx.objectStore('files').put(raw, 'main-pgn');
      } catch (error) {
        db.close();
        return resolve(false);
      }
      tx.oncomplete = () => { db.close(); resolve(true); };
      tx.onerror = tx.onabort = () => { db.close(); resolve(false); };
    });
  }

  async function readLocalPgn() {
    const db = await openLocalStore();
    if (!db) return '';
    return new Promise((resolve) => {
      let request;
      try {
        request = db.transaction('files', 'readonly').objectStore('files').get('main-pgn');
      } catch (error) {
        db.close();
        return resolve('');
      }
      request.onsuccess = () => { const value = request.result || ''; db.close(); resolve(value); };
      request.onerror = () => { db.close(); resolve(''); };
    });
  }

  async function clearLocalPgn() {
    const db = await openLocalStore();
    if (!db) return false;
    return new Promise((resolve) => {
      let tx;
      try {
        tx = db.transaction('files', 'readwrite');
        tx.objectStore('files').delete('main-pgn');
      } catch (error) {
        db.close();
        return resolve(false);
      }
      tx.oncomplete = () => { db.close(); resolve(true); };
      tx.onerror = tx.onabort = () => { db.close(); resolve(false); };
    });
  }

  function parsePgn(rawText) {
    const text = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const starts = Array.from(text.matchAll(/^\[Event\s+"/gm));
    if (!starts.length) return [];

    return starts.map((match, index) => {
      const end = index + 1 < starts.length ? starts[index + 1].index : text.length;
      const raw = text.slice(match.index, end).trim();
      const headerMatches = Array.from(raw.matchAll(/^\[([A-Za-z][A-Za-z0-9_]*)\s+"((?:\\.|[^"])*)"\]\s*$/gm));
      const tags = {};
      headerMatches.forEach((header) => {
        tags[header[1]] = header[2].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
      });
      const lastHeader = headerMatches[headerMatches.length - 1];
      const moves = lastHeader ? raw.slice(lastHeader.index + lastHeader[0].length).trim() : '';
      return { raw: raw + '\n', tags, moves, index };
    }).filter((game) => Object.keys(game.tags).length > 0);
  }

  function dateLabel(date) {
    return String(date || '').replace(/\./g, '-');
  }

  function setStatus(message, kind) {
    const status = $('ccu-db-status');
    status.textContent = message;
    status.className = 'ccu-db-status' + (kind ? ' ' + kind : '');
  }

  function renderSummary() {
    const events = new Set(games.map((g) => g.tags.Event).filter(Boolean));
    const players = new Set();
    const ecos = new Set();
    games.forEach((g) => {
      if (g.tags.White) players.add(g.tags.White);
      if (g.tags.Black) players.add(g.tags.Black);
      if (g.tags.ECO) ecos.add(g.tags.ECO);
    });
    $('ccu-db-summary').innerHTML = [
      '<div><b>' + games.length.toLocaleString() + '</b><span>Games loaded</span></div>',
      '<div><b>' + players.size.toLocaleString() + '</b><span>Players</span></div>',
      '<div><b>' + events.size.toLocaleString() + '</b><span>Events</span></div>',
      '<div><b>' + ecos.size.toLocaleString() + '</b><span>ECO codes</span></div>'
    ].join('');
  }

  function getFilters() {
    return {
      player: $('ccu-db-player').value.trim().toLocaleLowerCase(),
      event: $('ccu-db-event').value.trim().toLocaleLowerCase(),
      eco: $('ccu-db-eco').value.trim().toLocaleLowerCase(),
      result: $('ccu-db-result').value
    };
  }

  function renderResults() {
    const filters = getFilters();
    filtered = games.map((game, index) => ({ game, index })).filter(({ game }) => {
      const t = game.tags;
      const playerText = (String(t.White || '') + ' ' + String(t.Black || '')).toLocaleLowerCase();
      const eventText = (String(t.Event || '') + ' ' + String(t.Site || '')).toLocaleLowerCase();
      if (filters.player && !playerText.includes(filters.player)) return false;
      if (filters.event && !eventText.includes(filters.event)) return false;
      if (filters.eco && !String(t.ECO || '').toLocaleLowerCase().includes(filters.eco)) return false;
      if (filters.result && String(t.Result || '*') !== filters.result) return false;
      return true;
    });

    const shown = filtered.slice(0, visibleCount);
    $('ccu-db-match-count').textContent = filtered.length.toLocaleString() + ' matching games';
    $('ccu-db-results').innerHTML = shown.length ? shown.map(({ game, index }) => {
      const t = game.tags;
      return '<tr>' +
        '<td>' + esc(dateLabel(t.Date || '—')) + '</td>' +
        '<td>' + esc(t.White || 'Unknown') + (t.WhiteElo ? '<small>' + esc(t.WhiteElo) + '</small>' : '') + '</td>' +
        '<td>' + esc(t.Black || 'Unknown') + (t.BlackElo ? '<small>' + esc(t.BlackElo) + '</small>' : '') + '</td>' +
        '<td class="ccu-db-result">' + esc(t.Result || '*') + '</td>' +
        '<td>' + esc(t.Event || '—') + '<small>' + esc(t.Site || '') + '</small></td>' +
        '<td>' + esc(t.ECO || '—') + '</td>' +
        '<td><button type="button" class="ccu-db-open" data-open-game="' + index + '">View</button></td>' +
      '</tr>';
    }).join('') : '<tr><td colspan="7" class="ccu-db-empty">No games match these filters.</td></tr>';

    $('ccu-db-more').hidden = filtered.length <= visibleCount;
    $('ccu-db-more').textContent = 'Show next ' + Math.min(50, Math.max(0, filtered.length - visibleCount)) + ' games';
  }

  function loadGames(raw, message) {
    const parsed = parsePgn(raw);
    if (!parsed.length) {
      setStatus('No PGN games were found. Check that the file contains standard [Event "..."] headers.', 'error');
      return false;
    }
    games = parsed;
    selectedIndex = -1;
    visibleCount = 50;
    $('ccu-db-selected').innerHTML = '<p class="ccu-db-empty">Choose a game from the results to see its moves and analysis options.</p>';
    renderSummary();
    renderResults();
    setStatus(message || ('Loaded ' + games.length.toLocaleString() + ' games. The file is saved in this browser only.'), 'success');
    return true;
  }

  function showGame(index) {
    const game = games[index];
    if (!game) return;
    selectedIndex = index;
    const t = game.tags;
    const meta = [
      dateLabel(t.Date),
      t.Site,
      t.Round ? 'Round ' + t.Round : '',
      t.ECO ? 'ECO ' + t.ECO : '',
      t.Result
    ].filter(Boolean).join(' · ');
    $('ccu-db-selected').innerHTML =
      '<div class="ccu-db-game-head"><div><span class="ccu-db-kicker">SELECTED GAME</span>' +
      '<h3>' + esc(t.White || 'Unknown') + ' — ' + esc(t.Black || 'Unknown') + '</h3>' +
      '<p>' + esc(t.Event || 'Untitled event') + '</p><small>' + esc(meta) + '</small></div>' +
      '<strong class="ccu-db-score">' + esc(t.Result || '*') + '</strong></div>' +
      '<div class="ccu-db-game-actions">' +
      '<button type="button" class="lbc-action primary" id="ccu-db-download">Download PGN</button>' +
      '<button type="button" class="lbc-action" id="ccu-db-analyse">Analyse on Lichess ↗</button>' +
      '</div><div class="ccu-db-moves"><b>Game notation</b><pre>' + esc(game.moves || 'No move text in this record.') + '</pre></div>';
    $('ccu-db-download').addEventListener('click', () => {
      const blob = new Blob([game.raw], { type: 'application/x-chess-pgn;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'ccu-game-' + (t.Date || 'game').replace(/[^0-9A-Za-z.-]/g, '-') + '.pgn';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    });
    $('ccu-db-analyse').addEventListener('click', () => {
      const url = 'https://lichess.org/analysis/pgn/' + encodeURIComponent(game.raw);
      window.open(url, '_blank', 'noopener,noreferrer');
    });
    $('analysis').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    setStatus('Reading ' + file.name + ' locally…');
    try {
      const raw = await file.text();
      if (loadGames(raw, 'Loaded ' + games.length.toLocaleString() + ' games from ' + file.name + '. The file is saved in this browser only.')) {
        const saved = await saveLocalPgn(raw);
        if (!saved) setStatus('Loaded ' + games.length.toLocaleString() + ' games for this session. Browser storage is unavailable, so import the file again next time.', 'success');
      }
    } catch (error) {
      setStatus('Could not read this file: ' + error.message, 'error');
    }
    fileInput.value = '';
  });

  ['ccu-db-player', 'ccu-db-event', 'ccu-db-eco', 'ccu-db-result'].forEach((id) => {
    $(id).addEventListener('input', () => { visibleCount = 50; renderResults(); });
    $(id).addEventListener('change', () => { visibleCount = 50; renderResults(); });
  });

  $('ccu-db-more').addEventListener('click', () => {
    visibleCount += 50;
    renderResults();
  });

  $('ccu-db-results').addEventListener('click', (event) => {
    const button = event.target.closest('[data-open-game]');
    if (button) showGame(Number(button.dataset.openGame));
  });

  $('ccu-db-clear').addEventListener('click', async () => {
    await clearLocalPgn();
    games = [];
    filtered = [];
    visibleCount = 50;
    selectedIndex = -1;
    $('ccu-db-summary').innerHTML = '';
    $('ccu-db-match-count').textContent = '0 matching games';
    $('ccu-db-results').innerHTML = '<tr><td colspan="7" class="ccu-db-empty">Import a PGN file to begin.</td></tr>';
    $('ccu-db-selected').innerHTML = '<p class="ccu-db-empty">Choose a game from the results to see its moves and analysis options.</p>';
    $('ccu-db-more').hidden = true;
    setStatus('The saved game file has been cleared from this browser.', 'success');
  });

  $('ccu-db-match-count').textContent = '0 matching games';
  $('ccu-db-results').innerHTML = '<tr><td colspan="7" class="ccu-db-empty">Import a PGN file to begin.</td></tr>';
  $('ccu-db-more').hidden = true;

  readLocalPgn().then((raw) => {
    if (raw) loadGames(raw, 'Restored ' + parsePgn(raw).length.toLocaleString() + ' games from this browser’s local storage.');
  });
})();