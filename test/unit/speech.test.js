// The coach's voice: a soft female Indian English voice when the computer has one, and never an online voice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseVoice } from '../../src/engine/speech.js';

const v = (name, lang, localService = true) => ({ name, lang, localService });

test('a female Indian English voice is chosen first (this Mac: Tara over Rishi and Aman)', () => {
  const mac = [v('Samantha', 'en-US'), v('Rishi', 'en-IN'), v('Aman', 'en-IN'), v('Tara', 'en-IN'), v('Lekha', 'hi-IN'), v('Google हिन्दी', 'hi-IN', false)];
  assert.equal(chooseVoice(mac).name, 'Tara');
  assert.equal(chooseVoice([v('Microsoft Ravi - English (India)', 'en-IN'), v('Microsoft Heera - English (India)', 'en-IN')]).name, 'Microsoft Heera - English (India)');
});

test('without one: Lekha (reads English with an Indian accent), then a gentle female voice, then any English', () => {
  assert.equal(chooseVoice([v('Rishi', 'en-IN'), v('Lekha', 'hi-IN'), v('Samantha', 'en-US')]).name, 'Lekha');
  assert.equal(chooseVoice([v('Rishi', 'en-IN'), v('Samantha', 'en-US')]).name, 'Samantha');
  assert.equal(chooseVoice([v('Rishi', 'en-IN'), v('Daniel', 'en-GB')]).name, 'Rishi');
});

test('online voices are never used, even Indian English ones', () => {
  assert.equal(chooseVoice([v('Google English (India)', 'en-IN', false), v('Microsoft Neerja Online (Natural) - English (India)', 'en-IN', false)]), null);
});
