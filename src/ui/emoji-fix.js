// Colour emoji in Safari. Safari sometimes can't draw colour emoji into a (graphics-card) canvas: it draws the
// emoji font's plain black outlines instead, or an empty box where there is none. So at start-up we draw a red
// emoji on the game canvas and look: if it isn't red, every emoji drawn with fillText from then on is drawn as a
// small picture instead (an SVG image of the emoji, which Safari renders in colour like on a web page). Text is
// still drawn as text. Other browsers pass the check and are left alone. `?emoji=images` forces the pictures.
import { splitEmoji } from './theme.js';

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣|️/u;
const FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
const SVG_NS = 'http://www.w3.org/2000/svg';
const pictures = new Map(); // emoji -> { img, ready }

/** Does this canvas draw colour emoji? (Draws a red circle emoji in a corner, reads it back, clears it.) */
export function drawsColourEmoji(ctx) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, 48, 48);
  ctx.font = `40px ${FONT}`;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#000';
  ctx.fillText('\u{1F534}', 2, 2);
  let red = 0;
  try {
    const d = ctx.getImageData(0, 0, 48, 48).data;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 150 && d[i + 1] < 110 && d[i + 2] < 110 && d[i + 3] > 128) red++;
  } catch {
    red = 1; // can't tell: leave things as they are
  }
  ctx.clearRect(0, 0, 48, 48);
  ctx.restore();
  return red > 20;
}

function picture(ch) {
  let p = pictures.get(ch);
  if (p) return p;
  const svg = `<svg xmlns="${SVG_NS}" width="160" height="160"><text x="80" y="84" font-size="128" text-anchor="middle" dominant-baseline="central" font-family='${FONT}'>${ch}</text></svg>`;
  const img = new Image();
  p = { img, ready: false };
  img.onload = () => (p.ready = true);
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  pictures.set(ch, p);
  return p;
}

const fontPx = (font) => Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 16);

/** Top of a line of text of this size, for the current textBaseline. */
function topFor(ctx, y, size) {
  switch (ctx.textBaseline) {
    case 'top':
    case 'hanging':
      return y;
    case 'middle':
      return y - size / 2;
    case 'bottom':
    case 'ideographic':
      return y - size;
    default:
      return y - size * 0.8; // alphabetic
  }
}

/**
 * Switches every canvas to emoji pictures (Safari), after checking `ctx` can't draw them in colour.
 * @returns {boolean} whether the pictures are used
 */
export function fixEmoji(ctx, force = false) {
  if (!force && drawsColourEmoji(ctx)) return false;
  const proto = Object.getPrototypeOf(ctx);
  const fill = proto.fillText;
  const stroke = proto.strokeText;
  proto.fillText = function (s, x, y, maxWidth) {
    s = String(s);
    if (!EMOJI.test(s)) return fill.call(this, s, x, y, maxWidth);
    runs(this, s, x, y, (r, at) => {
      if (!r.emoji) return fill.call(this, r.text, at, y);
      const size = fontPx(this.font);
      let ex = at;
      for (const ch of graphemes(r.text)) {
        const w = this.measureText(ch).width;
        const p = picture(ch);
        if (p.ready) this.drawImage(p.img, ex + (w - size * 1.1) / 2, topFor(this, y, size) - size * 0.05, size * 1.1, size * 1.1);
        ex += w;
      }
    });
  };
  // outlines go around the letters only, never around an emoji
  proto.strokeText = function (s, x, y, maxWidth) {
    s = String(s);
    if (!EMOJI.test(s)) return stroke.call(this, s, x, y, maxWidth);
    runs(this, s, x, y, (r, at) => {
      if (!r.emoji) stroke.call(this, r.text, at, y);
    });
  };
  return true;
}

const segmenter = globalThis.Intl?.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const graphemes = (s) => (segmenter ? [...segmenter.segment(s)].map((g) => g.segment) : Array.from(s));

/** Lays the runs of a string out as the whole string would be, then draws each with `draw(run, x)`. */
function runs(ctx, s, x, y, draw) {
  const parts = splitEmoji(s);
  const widths = parts.map((r) => ctx.measureText(r.text).width);
  const total = widths.reduce((a, w) => a + w, 0);
  const align = ctx.textAlign;
  const dir = ctx.direction === 'rtl';
  let at =
    align === 'center' ? x - total / 2 : align === 'right' || (align === 'end' && !dir) || (align === 'start' && dir) ? x - total : x;
  ctx.textAlign = 'left';
  parts.forEach((r, i) => {
    draw(r, at);
    at += widths[i];
  });
  ctx.textAlign = align;
}
