import test from 'node:test';
import assert from 'node:assert/strict';
import { language, setLanguage, tr } from '../../src/i18n.js';
import { cycle, loadSettings, saveSettings } from '../../src/engine/settings.js';
import { GAMES } from '../../src/games/index.js';
import { MOVES } from '../../src/moves.js';

test('old and invalid preferences default to English, language cycles and persists', () => {
  let saved = '{"players":2}';
  const storage = { getItem: () => saved, setItem: (_, value) => (saved = value) };
  const s = loadSettings(storage);
  assert.equal(s.language, 'en');
  s.language = cycle(s, 'language');
  saveSettings(s, storage);
  assert.equal(loadSettings(storage).language, 'hu');
  assert.equal(loadSettings(storage).players, 2);
  assert.equal(cycle(s, 'language'), 'en');
  saved = '{"language":"unknown"}';
  assert.equal(loadSettings(storage).language, 'en');
});

test('all games and move instructions switch at runtime with English fallback', () => {
  const keys = [
    ...GAMES.flatMap((game) => [game.title, ...game.howto]),
    ...Object.values(MOVES).flatMap((move) => [move.name, move.tell]),
  ];
  assert.equal(language(), 'en');
  setLanguage('hu');
  try {
    for (const key of keys) assert.notEqual(tr(key), key, key);
    assert.equal(tr('{0} left in {1}', '0:45', tr('Starfall')), 'Csillaghullás · Hátralévő idő: 0:45');
    assert.equal(tr('New game {0}', 7), 'New game 7');
  } finally {
    setLanguage('en');
  }
  for (const key of keys) assert.equal(tr(key), key);
});
