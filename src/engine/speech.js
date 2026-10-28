// Reading instructions out loud, for kids who can't read yet. Uses only the voices built into this computer
// (voice.localService): some browsers also offer online voices, which would send the text to a server, so
// those are never used. If there is no local voice, nothing is said (the text and animation still show).
let voice = null;
let enabled = true;
let picked = false;

// A soft, female Indian English voice first. Apple: Tara, Isha, Veena, Sangeeta; Windows: Heera, Neerja, Kajal.
// Lekha is a Hindi voice that reads English with an Indian accent. Then other gentle female English voices,
// then male Indian English voices, then whatever English voice there is.
const FEMALE_IN = ['Tara', 'Isha', 'Veena', 'Sangeeta', 'Microsoft Heera', 'Microsoft Neerja', 'Microsoft Kajal', 'Heera', 'Neerja', 'Kajal'];
const MALE_IN = ['Rishi', 'Aman', 'Ravi', 'Prabhat', 'Hemant', 'Madhur', 'Microsoft Ravi', 'Microsoft Prabhat'];
const FEMALE_OTHER = ['Samantha', 'Karen', 'Moira', 'Tessa', 'Fiona', 'Microsoft Aria', 'Microsoft Jenny', 'Microsoft Zira'];

/**
 * The voice to use from those the browser offers. Only voices built into this computer (localService).
 * @param {SpeechSynthesisVoice[]} voices
 */
export function chooseVoice(voices) {
  const local = voices.filter((v) => v.localService);
  const named = (names, list) => names.map((n) => list.find((v) => v.name === n || v.name.startsWith(`${n} `))).find(Boolean);
  const english = local.filter((v) => /^en/i.test(v.lang));
  const indian = english.filter((v) => /^en[-_]IN/i.test(v.lang));
  const isMale = (v) => MALE_IN.some((n) => v.name === n || v.name.startsWith(`${n} `));
  return (
    named(FEMALE_IN, indian) ??
    indian.find((v) => !isMale(v)) ??
    named(['Lekha'], local) ??
    named(FEMALE_OTHER, english) ??
    indian[0] ??
    english[0] ??
    null
  );
}

function pick() {
  const synth = globalThis.speechSynthesis;
  if (!synth) return null;
  voice = chooseVoice(synth.getVoices());
  picked = true;
  return voice;
}

globalThis.speechSynthesis?.addEventListener?.('voiceschanged', pick);

export function setVoiceEnabled(on) {
  enabled = on;
  if (!on) globalThis.speechSynthesis?.cancel();
}

/**
 * Say something. `interrupt` cuts off whatever is being said (a new screen); otherwise it waits its turn.
 * @param {string} text
 * @param {{ interrupt?: boolean }} [o]
 */
export function say(text, { interrupt = false } = {}) {
  const synth = globalThis.speechSynthesis;
  if (!enabled || !synth || !text) return;
  if (!picked || !voice) pick();
  if (!voice) return;
  if (interrupt) synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.voice = voice;
  u.lang = voice.lang;
  // soft and unhurried: a little slower than normal, natural pitch, not at full volume
  u.rate = 0.88;
  u.pitch = 1.0;
  u.volume = 0.9;
  synth.speak(u);
}

export function hush() {
  globalThis.speechSynthesis?.cancel();
}

export const speaking = () => !!globalThis.speechSynthesis?.speaking;
