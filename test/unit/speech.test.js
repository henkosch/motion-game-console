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

test('without one: a gentle female voice, then a male Indian one, then any English; never Hindi or joke voices', () => {
  // Chrome on a Mac: no Tara, but Rishi, Lekha (Hindi, reads numbers in Hindi) and Samantha
  assert.equal(chooseVoice([v('Rishi', 'en-IN'), v('Lekha', 'hi-IN'), v('Samantha', 'en-US')]).name, 'Samantha');
  assert.equal(chooseVoice([v('Lekha', 'hi-IN'), v('Albert', 'en-US'), v('Bad News', 'en-US'), v('Daniel', 'en-GB')]).name, 'Daniel');
  assert.equal(chooseVoice([v('Lekha', 'hi-IN')]), null);
  assert.equal(chooseVoice([v('Rishi', 'en-IN'), v('Samantha', 'en-US')]).name, 'Samantha');
  assert.equal(chooseVoice([v('Rishi', 'en-IN'), v('Daniel', 'en-GB')]).name, 'Rishi');
});

test('online voices are never used, even Indian English ones', () => {
  assert.equal(chooseVoice([v('Google English (India)', 'en-IN', false), v('Microsoft Neerja Online (Natural) - English (India)', 'en-IN', false)]), null);
});

test('Hungarian uses only a local Hungarian voice and never falls back to English', () => {
  const others = [v('Tara', 'en-IN'), v('Online', 'hu-HU', false)];
  assert.equal(chooseVoice(others, 'hu'), null);
  for (const tag of ['hu-HU', 'hu_HU', 'HU', 'hu']) {
    const local = v('Magyar', tag);
    assert.equal(chooseVoice([...others, local], 'hu'), local);
    assert.equal(chooseVoice([local]), null);
  }
});

// A pretend speech engine that behaves like Safari's: speaking right after cancel() is the bug we avoid, and
// it can "forget" to end an utterance (we unstick it ourselves).
function fakeSynth() {
  const log = [];
  const synth = {
    lastCancel: -1,
    speaking: false,
    getVoices: () => [{ name: 'Tara', lang: 'en-IN', localService: true }],
    addEventListener() {},
    resume() {},
    cancel() {
      synth.lastCancel = performance.now();
      synth.speaking = true; // Safari can leave this stuck on
      log.push('cancel');
    },
    speak(u) {
      log.push({ text: u.text, sinceCancel: performance.now() - synth.lastCancel, u });
    },
  };
  return { synth, log };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('speech keeps its own queue: never speaks straight after a cancel, keeps only the newest waiting line', async () => {
  const { synth, log } = fakeSynth();
  globalThis.speechSynthesis = synth;
  globalThis.SpeechSynthesisUtterance = class {
    constructor(text) {
      this.text = text;
    }
  };
  const sp = await import(`../../src/engine/speech.js?fake=${Date.now()}`);
  sp.say('one');
  assert.equal(log.at(-1).text, 'one');
  assert.equal(sp.speaking(), true);
  sp.say('two');
  sp.say('three'); // replaces "two": only the newest waiting line is kept
  log.at(-1).u.onend();
  await wait(100);
  assert.equal(log.at(-1).text, 'three', 'the newest waiting line is said next');
  sp.say('now!', { interrupt: true });
  assert.equal(log.at(-1), 'cancel');
  await wait(250);
  const said = log.at(-1);
  assert.equal(said.text, 'now!');
  assert.ok(said.sinceCancel >= 120, `waited after cancel (${said.sinceCancel.toFixed(0)} ms)`);
  said.u.onend();
  assert.equal(sp.speaking(), false, 'not "speaking" just because the browser says so');
  sp.hush();
});
