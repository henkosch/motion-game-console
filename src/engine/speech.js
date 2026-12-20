// Reading instructions out loud, for kids who can't read yet. Uses only the voices built into this computer
// (voice.localService): some browsers also offer online voices, which would send the text to a server, so
// those are never used. If there is no local voice, nothing is said (the text and animation still show).
let voice = null;
let enabled = true;
let picked = false;
let voiceLanguage = 'en';
let nextTimer;

export function setVoiceLanguage(lang) {
  if (lang === voiceLanguage) return;
  hush();
  voiceLanguage = lang;
  pick();
}

// A soft, female Indian English voice first. Apple: Tara, Isha, Veena, Sangeeta; Windows: Heera, Neerja, Kajal.
// Then other gentle female English voices, then male Indian English voices, then whatever English voice there is.
// Never a Hindi voice such as Lekha (all Chrome offers on a Mac without Tara): it reads the numbers in Hindi.
const FEMALE_IN = ['Tara', 'Isha', 'Veena', 'Sangeeta', 'Microsoft Heera', 'Microsoft Neerja', 'Microsoft Kajal', 'Heera', 'Neerja', 'Kajal'];
const MALE_IN = ['Rishi', 'Aman', 'Ravi', 'Prabhat', 'Hemant', 'Madhur', 'Microsoft Ravi', 'Microsoft Prabhat'];
const FEMALE_OTHER = ['Samantha', 'Karen', 'Moira', 'Tessa', 'Fiona', 'Microsoft Aria', 'Microsoft Jenny', 'Microsoft Zira'];
// Apple's joke voices, which Chrome lists among the English ones
const NOVELTY = /^(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Good News|Jester|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox)\b/;

/**
 * The voice to use from those the browser offers. Only voices built into this computer (localService).
 * @param {SpeechSynthesisVoice[]} voices
 * @param {string} [lang]
 */
export function chooseVoice(voices, lang = 'en') {
  const local = voices.filter((v) => v.localService);
  if (lang === 'hu') return local.find((v) => /^hu(?:[-_]|$)/i.test(v.lang)) ?? null;
  const named = (names, list) => names.map((n) => list.find((v) => v.name === n || v.name.startsWith(`${n} `))).find(Boolean);
  const english = local.filter((v) => /^en/i.test(v.lang) && !NOVELTY.test(v.name));
  const indian = english.filter((v) => /^en[-_]IN/i.test(v.lang));
  const isMale = (v) => MALE_IN.some((n) => v.name === n || v.name.startsWith(`${n} `));
  return (
    named(FEMALE_IN, indian) ??
    indian.find((v) => !isMale(v)) ??
    named(FEMALE_OTHER, english) ??
    indian[0] ??
    english[0] ??
    null
  );
}

function pick() {
  const synth = globalThis.speechSynthesis;
  if (!synth) return null;
  voice = chooseVoice(synth.getVoices(), voiceLanguage);
  picked = true;
  return voice;
}

globalThis.speechSynthesis?.addEventListener?.('voiceschanged', pick);

export function setVoiceEnabled(on) {
  enabled = on;
  if (!on) hush();
}

// We keep our own queue of at most one waiting line, and speak one utterance at a time. Browsers' own queues
// get stuck (Safari especially): an utterance spoken straight after cancel() is dropped, an utterance nobody
// holds on to can be garbage-collected mid-sentence (its end never comes, so the queue stalls), and
// speechSynthesis.speaking can stay true after speech has ended. So: hold every utterance until it ends, wait a
// moment after cancel() before speaking again, and if an utterance takes far longer than it could, unstick it.
let current = null; // { u, startedAt, timer }
let waiting = null; // the next line to say (newer lines replace older ones: they'd be out of date)
let restartAt = 0;

function speakNow(text) {
  const synth = globalThis.speechSynthesis;
  if (!picked || !voice) pick();
  if (!voice || !synth) return;
  const u = new SpeechSynthesisUtterance(text);
  u.voice = voice;
  u.lang = voice.lang;
  // soft and unhurried: a little slower than normal, natural pitch, not at full volume
  u.rate = 0.88;
  u.pitch = 1.0;
  u.volume = 0.9;
  const entry = { u, startedAt: performance.now(), timer: 0 };
  const done = () => {
    if (current !== entry) return;
    clearTimeout(entry.timer);
    current = null;
    if (waiting) {
      const next = waiting;
      waiting = null;
      nextTimer = setTimeout(() => speakNow(next), 60);
    }
  };
  u.onend = done;
  u.onerror = done;
  // about 12 characters a second at this rate; anything much longer than that is stuck
  entry.timer = setTimeout(() => {
    if (current !== entry) return;
    synth.cancel();
    done();
  }, 4000 + text.length * 120);
  current = entry;
  synth.resume?.(); // Safari can be left paused
  synth.speak(u);
}

/**
 * Say something. `interrupt` cuts off whatever is being said (a new screen); otherwise it is said next, after
 * the current line (only the newest waiting line is kept).
 * @param {string} text
 * @param {{ interrupt?: boolean }} [o]
 */
export function say(text, { interrupt = false } = {}) {
  const synth = globalThis.speechSynthesis;
  if (!enabled || !synth || !text) return;
  if (interrupt) {
    waiting = null;
    if (current) {
      clearTimeout(current.timer);
      current = null;
      synth.cancel();
      restartAt = performance.now() + 150;
    }
  }
  if (current) {
    waiting = text;
    return;
  }
  const delay = Math.max(0, restartAt - performance.now());
  if (delay > 0) {
    // a moment after cancel(), or Safari drops it; held as "current" so nothing else jumps in meanwhile
    const hold = { u: null, startedAt: performance.now(), timer: 0 };
    current = hold;
    hold.timer = setTimeout(() => {
      if (current !== hold) return;
      current = null;
      speakNow(text);
    }, delay);
    return;
  }
  speakNow(text);
}

export function hush() {
  clearTimeout(nextTimer);
  waiting = null;
  if (current) clearTimeout(current.timer);
  current = null;
  globalThis.speechSynthesis?.cancel();
  restartAt = performance.now() + 150;
}

/** Is the console talking now (from our own bookkeeping: the browser's flag can stay stuck on)? */
export const speaking = () => !!current;
