import { tr } from '../i18n.js';
// Whack-a-Mole: every kid stands in front of their own big grassy mole hill with six burrows around them: two
// up high (reach up), two out at the sides (arms out) and two down by the knees (squat down to reach them).
// Moles pop up for a moment; bop one with a hand before it ducks away. Golden moles with a crown are worth 3,
// moles in a hard hat need two bops (the first knocks the hat off). Half-way: a mole party, lots at once.
// In the final rush they pop up faster and more often.
import { rand, clamp, handTouch, sky } from './kit.js';

const UP = 1.6; // s a mole stays up at level 1
const RISE = 0.24; // s to pop up
const SINK = 0.28; // s to duck back down
const DIZZY = 0.75; // s a bopped mole stays up, seeing stars
const LAUGH = 0.5; // s a mole that got away laughs before it ducks
const PARTY = 8; // s the mole party lasts
const FONT = '"Arial Rounded MT Bold","Trebuchet MS",sans-serif';

// Burrows around the kid, in body units (s): x from the lane centre, y from the standing shoulder line (which is
// 3.92 s above the floor in a lane). A kid's hand reaches ~1.35 s from a shoulder (shoulders at +-0.44 s).
// The low ones are out of reach standing up (2.4 s from the shoulder) and right at hand when squatting.
const HOLES = [
  { dx: -1.15, dy: -1.2, kind: 'high' },
  { dx: 1.15, dy: -1.2, kind: 'high' },
  { dx: -1.65, dy: -0.05, kind: 'side' },
  { dx: 1.65, dy: -0.05, kind: 'side' },
  { dx: -1.2, dy: 2.25, kind: 'low' },
  { dx: 1.2, dy: 2.25, kind: 'low' },
];
const HIT = { high: 0.62, side: 0.62, low: 0.42 }; // touch radius (s) around a mole's face, plus the hand's own

const FUR = { plain: ['#b07a52', '#7a4a2c'], gold: ['#ffe27a', '#e0a400'], hat: ['#b07a52', '#7a4a2c'] };
const LINE = { plain: '#3d2210', gold: '#7a4a00', hat: '#3d2210' };

export default {
  id: 'whack-a-mole',
  title: 'Whack-a-Mole',
  icon: '🐹',
  color: '#d9822b',
  moves: ['reach', 'squat'],
  howto: ['Moles pop up all around you!', 'Bop them with your hands: reach up high and out wide...', 'and squat down low for the ones by your knees!'],
  layout: 'columns',
  hearts: 0,
  stars: [60, 130, 200],

  create(ctx) {
    const { W, H, rng } = ctx;
    const floor = ctx.floorY;
    const slots = Math.max(1, ctx.slots ? ctx.slots() : Math.round(W / ctx.lane(1).w));
    const lanes = new Map(); // n -> { moles, nextIn, last, geo }
    const bits = []; // flying dirt
    const hats = []; // knocked-off hard hats
    const bonks = []; // impact flashes
    let partyAt = -1;
    let partyUntil = -1;

    const clouds = Array.from({ length: 6 }, (_, i) => ({ x: (i + 0.5) * (W / 6) + rand(rng, -80, 80), y: rand(rng, 70, 260), k: rand(rng, 0.7, 1.2), sp: rand(rng, 8, 18) }));
    const trees = Array.from({ length: 9 }, (_, i) => ({ x: (i + 0.3) * (W / 8.5) + rand(rng, -50, 50), r: rand(rng, 40, 62), c: i % 2 ? '#5fb84a' : '#4ea83e' }));
    const bushes = Array.from({ length: 12 }, (_, i) => ({ x: (i + 0.5) * (W / 12) + rand(rng, -40, 40), r: rand(rng, 34, 50) }));
    const flowers = Array.from({ length: 34 }, (_, i) => ({ x: (i + 0.5) * (W / 34) + rand(rng, -18, 18), y: rand(rng, 985, 1055), kind: i % 3, c: ['#ff5d73', '#ffc93c', '#b37bff', '#ff8fd0', '#ffffff'][Math.floor(rng() * 5)], ph: rand(rng, 0, 6) }));
    const confetti = Array.from({ length: 70 }, () => ({ x: rand(rng, 0, W), ph: rand(rng, 0, 1), sp: rand(rng, 120, 220), c: ['#ff5d73', '#ffc93c', '#5ee08a', '#3fb6ff', '#b37bff'][Math.floor(rng() * 5)], r: rand(rng, 0, 6) }));

    /** Where everything is in player n's lane (fixed for the round). */
    function geo(n) {
      const L = ctx.lane(n);
      const s = Math.min(L.w * 0.16, 95);
      const shY = floor - 3.92 * s;
      const holes = HOLES.map((h, i) => {
        const x = L.cx + h.dx * s;
        const y = shY + h.dy * s;
        return { i, kind: h.kind, x, y, rimY: y + 0.43 * s, rx: 0.6 * s, ry: 0.2 * s };
      });
      return { L, s, shY, holes, hw: 3.0 * s, top: shY - 2.0 * s, base: floor + 40 };
    }

    function laneOf(n) {
      if (!lanes.has(n)) lanes.set(n, { moles: [], nextIn: 1.2, last: -1, geo: geo(n) });
      return lanes.get(n);
    }

    const party = () => ctx.t() < partyUntil;
    const isUp = (m) => m.phase === 'up' || (m.phase === 'rise' && m.t > RISE * 0.4);

    /** How far out of its hole a mole is (0 hidden .. 1 up, with a little overshoot when it pops). */
    function outOf(m) {
      if (m.phase === 'rise') {
        const k = clamp(m.t / RISE, 0, 1);
        return 1 + 1.6 * Math.pow(k - 1, 3) + 0.6 * Math.pow(k - 1, 2); // back-out ease
      }
      if (m.phase === 'sink') return Math.max(0, 1 - Math.pow(m.t / SINK, 2));
      return 1;
    }

    function spawn(st, wantLow = null) {
      const busy = new Set(st.moles.map((m) => m.hole));
      const free = st.geo.holes.filter((h) => !busy.has(h.i));
      if (!free.length) return;
      const low = wantLow ?? rng() < 0.36;
      let pool = free.filter((h) => (h.kind === 'low') === low && h.i !== st.last);
      if (!pool.length) pool = free.filter((h) => h.i !== st.last);
      if (!pool.length) pool = free;
      const hole = pool[Math.floor(rng() * pool.length)];
      st.last = hole.i;
      const roll = rng();
      const kind = roll < 0.11 ? 'gold' : ctx.progress() > 0.25 && roll < 0.24 ? 'hat' : 'plain';
      const lvl = ctx.level();
      const stay = clamp(UP / Math.pow(lvl, 0.85), 0.75, 1.9) + (kind === 'hat' ? 0.7 : 0);
      st.moles.push({ hole: hole.i, kind, phase: 'rise', t: 0, stay, hatOff: false, coolUntil: 0, party: party(), blink: rand(rng, 0, 3), wob: rand(rng, 0, 6) });
      const s = st.geo.s;
      for (let i = 0; i < 7; i++) {
        bits.push({ x: hole.x + rand(rng, -0.4, 0.4) * s, y: hole.rimY, vx: rand(rng, -260, 260), vy: rand(rng, -520, -260), life: rand(rng, 0.45, 0.8), r: rand(rng, 0.05, 0.1) * s, c: rng() < 0.5 ? '#8a5530' : '#6b3e1f' });
      }
    }

    function bop(p, st, m, hole, hand) {
      const t = ctx.t();
      const s = st.geo.s;
      bonks.push({ x: (hand.x + hole.x) / 2, y: (hand.y + hole.y) / 2, t0: t, s, big: m.kind === 'gold' });
      if (m.kind === 'hat' && !m.hatOff) {
        m.hatOff = true;
        m.coolUntil = t + 0.3;
        m.stay += 0.5;
        hats.push({ x: hole.x, y: hole.y - 0.45 * s, vx: (hole.x < st.geo.L.cx ? -1 : 1) * rand(rng, 250, 380), vy: -620, rot: 0, vr: rand(rng, -9, 9), s, life: 1.4 });
        ctx.sfx.boing();
        ctx.fx.pop(tr('CLANK! Again!'), hole.x, hole.y - 1.1 * s, '#ffd23f');
        ctx.report.good(p.n);
        return;
      }
      const pts = m.kind === 'gold' ? 3 : m.kind === 'hat' ? 2 : 1;
      m.phase = 'bonk';
      m.t = 0;
      ctx.report.score(p.n, pts, hole.x, hole.y - 1.1 * s, m.kind === 'gold' ? tr('GOLD BONK! +{0}', pts) : tr('BONK! +{0}', pts));
      ctx.fx.burst(hole.x, hole.y, m.kind === 'gold' ? '#ffd23f' : '#fff3b0', m.kind === 'gold' ? 26 : 14);
      if (m.kind === 'gold') ctx.sfx.gold();
      else ctx.sfx.bonk();
    }

    // ---------- drawing helpers ----------

    function star(g, x, y, r, rot, fill, stroke = '#7a4a00') {
      g.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = rot + (i * Math.PI) / 5 - Math.PI / 2;
        const rr = i % 2 ? r * 0.45 : r;
        g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      }
      g.closePath();
      g.fillStyle = fill;
      g.fill();
      g.lineWidth = Math.max(2, r * 0.18);
      g.strokeStyle = stroke;
      g.stroke();
    }

    function cloud(g, x, y, k) {
      const puffs = [[-70, 10, 45], [-25, -18, 60], [35, -10, 55], [80, 12, 40], [10, 18, 50]];
      g.fillStyle = '#d4ecfb';
      g.beginPath();
      for (const [dx, dy, r] of puffs) g.arc(x + dx * k, y + dy * k + 8 * k, r * k, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#ffffff';
      g.beginPath();
      for (const [dx, dy, r] of puffs) g.arc(x + dx * k, y + dy * k, r * k, 0, Math.PI * 2);
      g.fill();
    }

    function sun(g, x, y, r, t) {
      g.save();
      g.translate(x, y);
      g.rotate(t * 0.25);
      g.fillStyle = '#ffd23f';
      for (let i = 0; i < 12; i++) {
        g.rotate(Math.PI / 6);
        g.beginPath();
        g.moveTo(-14, -r - 8);
        g.lineTo(0, -r - 50 - 8 * Math.sin(t * 3 + i));
        g.lineTo(14, -r - 8);
        g.fill();
      }
      g.restore();
      g.fillStyle = '#ffe066';
      g.strokeStyle = '#f2a900';
      g.lineWidth = 6;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      // a happy face
      g.fillStyle = '#7a4a00';
      g.beginPath();
      g.ellipse(x - r * 0.32, y - r * 0.12, r * 0.08, r * 0.12, 0, 0, Math.PI * 2);
      g.ellipse(x + r * 0.32, y - r * 0.12, r * 0.08, r * 0.12, 0, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#7a4a00';
      g.lineWidth = 5;
      g.lineCap = 'round';
      g.beginPath();
      g.arc(x, y + r * 0.05, r * 0.38, 0.2 * Math.PI, 0.8 * Math.PI);
      g.stroke();
      g.fillStyle = 'rgba(255, 120, 120, 0.45)';
      g.beginPath();
      g.arc(x - r * 0.55, y + r * 0.18, r * 0.13, 0, Math.PI * 2);
      g.arc(x + r * 0.55, y + r * 0.18, r * 0.13, 0, Math.PI * 2);
      g.fill();
    }

    function fence(g, y0, y1) {
      g.fillStyle = '#fffaf0';
      g.strokeStyle = '#b8a487';
      g.lineWidth = 4;
      g.fillRect(0, y0 + 22, W, 14);
      g.strokeRect(-4, y0 + 22, W + 8, 14);
      g.fillRect(0, y1 - 30, W, 14);
      g.strokeRect(-4, y1 - 30, W + 8, 14);
      for (let x = 10; x < W; x += 52) {
        g.beginPath();
        g.moveTo(x, y1);
        g.lineTo(x, y0 + 12);
        g.lineTo(x + 15, y0);
        g.lineTo(x + 30, y0 + 12);
        g.lineTo(x + 30, y1);
        g.closePath();
        g.fill();
        g.stroke();
      }
    }

    function flower(g, f, t) {
      const sway = Math.sin(t * 1.6 + f.ph) * 4;
      g.strokeStyle = '#2f8f46';
      g.lineWidth = 6;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(f.x, f.y + 30);
      g.quadraticCurveTo(f.x + sway * 0.5, f.y + 12, f.x + sway, f.y);
      g.stroke();
      const x = f.x + sway;
      const y = f.y;
      if (f.kind === 0) {
        // daisy
        g.fillStyle = f.c === '#ffffff' ? '#ffffff' : f.c;
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2 + f.ph;
          g.beginPath();
          g.ellipse(x + Math.cos(a) * 11, y + Math.sin(a) * 11, 9, 6, a, 0, Math.PI * 2);
          g.fill();
        }
        g.fillStyle = '#ffb703';
        g.beginPath();
        g.arc(x, y, 7, 0, Math.PI * 2);
        g.fill();
      } else if (f.kind === 1) {
        // tulip
        g.fillStyle = f.c === '#ffffff' ? '#ff5d73' : f.c;
        g.strokeStyle = 'rgba(0,0,0,0.25)';
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(x - 13, y - 14);
        g.lineTo(x - 6, y - 4);
        g.lineTo(x, y - 16);
        g.lineTo(x + 6, y - 4);
        g.lineTo(x + 13, y - 14);
        g.quadraticCurveTo(x + 14, y + 10, x, y + 10);
        g.quadraticCurveTo(x - 14, y + 10, x - 13, y - 14);
        g.fill();
        g.stroke();
      } else {
        // little leafy tuft
        g.fillStyle = '#3fae4a';
        for (const a of [-0.6, 0, 0.6]) {
          g.save();
          g.translate(x, y + 12);
          g.rotate(a + sway * 0.02);
          g.beginPath();
          g.ellipse(0, -14, 6, 16, 0, 0, Math.PI * 2);
          g.fill();
          g.restore();
        }
      }
    }

    function sunflower(g, x, t) {
      const top = H * 0.42;
      const sway = Math.sin(t * 1.1 + x) * 6;
      g.strokeStyle = '#2f8f46';
      g.lineWidth = 14;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(x, floor + 120);
      g.quadraticCurveTo(x + sway, (top + floor) / 2, x + sway, top);
      g.stroke();
      g.fillStyle = '#3fae4a';
      for (const [dy, side] of [[0.65, -1], [0.45, 1]]) {
        g.save();
        g.translate(x + sway * dy, top + (floor - top) * dy);
        g.rotate(side * 0.9);
        g.beginPath();
        g.ellipse(0, -26, 14, 30, 0, 0, Math.PI * 2);
        g.fill();
        g.restore();
      }
      const hx = x + sway;
      g.fillStyle = '#ffc93c';
      g.strokeStyle = '#e09a00';
      g.lineWidth = 3;
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2 + t * 0.2;
        g.beginPath();
        g.ellipse(hx + Math.cos(a) * 46, top + Math.sin(a) * 46, 26, 12, a, 0, Math.PI * 2);
        g.fill();
        g.stroke();
      }
      g.fillStyle = '#7a4a2c';
      g.strokeStyle = '#4a2a14';
      g.lineWidth = 4;
      g.beginPath();
      g.arc(hx, top, 34, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      g.fillStyle = '#ffe9b0';
      g.beginPath();
      g.arc(hx - 11, top - 6, 4.5, 0, Math.PI * 2);
      g.arc(hx + 11, top - 6, 4.5, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#ffe9b0';
      g.lineWidth = 3.5;
      g.beginPath();
      g.arc(hx, top + 2, 13, 0.2 * Math.PI, 0.8 * Math.PI);
      g.stroke();
    }

    function carrots(g, cx, y, w, t) {
      g.fillStyle = '#8a5530';
      g.strokeStyle = '#5b3416';
      g.lineWidth = 4;
      for (let row = 0; row < 3; row++) {
        const ry = y + row * 52;
        const rw = w * (0.8 + row * 0.1);
        g.beginPath();
        g.ellipse(cx, ry, rw / 2, 16, 0, 0, Math.PI * 2);
        g.fill();
        g.stroke();
        const count = Math.max(2, Math.floor(rw / 70));
        for (let i = 0; i < count; i++) {
          const x = cx - rw / 2 + ((i + 0.5) * rw) / count;
          g.fillStyle = '#ff8c2b';
          g.beginPath();
          g.arc(x, ry - 4, 9, Math.PI, 0);
          g.fill();
          g.fillStyle = '#3fae4a';
          for (const a of [-0.5, 0, 0.5]) {
            g.save();
            g.translate(x, ry - 8);
            g.rotate(a + Math.sin(t * 2 + x) * 0.08);
            g.beginPath();
            g.ellipse(0, -16, 6, 16, 0, 0, Math.PI * 2);
            g.fill();
            g.restore();
          }
          g.fillStyle = '#8a5530';
        }
      }
    }

    /** One kid's mole hill: a big grassy mound with a flag in the kid's colour on top. */
    function hill(g, G, color, t) {
      const { L, hw, top, base } = G;
      const h = base - top;
      const pts = [];
      for (let i = 0; i <= 40; i++) {
        const u = -1 + (2 * i) / 40;
        pts.push([L.cx + u * hw, base - h * Math.cbrt(Math.max(0, 1 - Math.abs(u) ** 3))]);
      }
      const grad = g.createLinearGradient(0, top, 0, base);
      grad.addColorStop(0, '#8fe06a');
      grad.addColorStop(1, '#52b043');
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(L.cx - hw, base);
      for (const [x, y] of pts) g.lineTo(x, y);
      g.closePath();
      g.fill();
      g.lineWidth = 7;
      g.strokeStyle = '#2e7d32';
      g.stroke();
      // grass tufts along the top
      g.fillStyle = '#7ad35a';
      for (let i = 3; i < 38; i += 3) {
        const [x, y] = pts[i];
        g.beginPath();
        g.moveTo(x - 10, y + 6);
        g.lineTo(x - 3, y - 12);
        g.lineTo(x + 2, y + 2);
        g.lineTo(x + 8, y - 9);
        g.lineTo(x + 12, y + 6);
        g.fill();
      }
      // soft shine
      g.fillStyle = 'rgba(255,255,255,0.14)';
      g.beginPath();
      g.ellipse(L.cx - hw * 0.35, top + h * 0.22, hw * 0.28, h * 0.1, -0.5, 0, Math.PI * 2);
      g.fill();
      // the flag
      const fx = L.cx + hw * 0.08;
      const fy = top + 4;
      g.strokeStyle = '#6b4a2b';
      g.lineWidth = 6;
      g.beginPath();
      g.moveTo(fx, fy);
      g.lineTo(fx, fy - 80);
      g.stroke();
      const wv = Math.sin(t * 4) * 6;
      g.fillStyle = color;
      g.strokeStyle = 'rgba(0,0,0,0.35)';
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(fx + 2, fy - 80);
      g.quadraticCurveTo(fx + 30, fy - 78 + wv, fx + 58, fy - 64 + wv);
      g.quadraticCurveTo(fx + 30, fy - 54 - wv, fx + 2, fy - 48);
      g.closePath();
      g.fill();
      g.stroke();
    }

    function holeBack(g, hole) {
      const { x, rimY, rx, ry } = hole;
      g.fillStyle = '#a0673a';
      g.strokeStyle = '#5b3416';
      g.lineWidth = 5;
      g.beginPath();
      g.ellipse(x, rimY + 2, rx * 1.3, ry * 1.65, 0, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      const in_ = g.createRadialGradient(x, rimY + ry * 0.3, 2, x, rimY, rx);
      in_.addColorStop(0, '#1a0c04');
      in_.addColorStop(1, '#4a2810');
      g.fillStyle = in_;
      g.beginPath();
      g.ellipse(x, rimY, rx, ry, 0, 0, Math.PI * 2);
      g.fill();
    }

    function holeLip(g, hole) {
      const { x, rimY, rx, ry } = hole;
      g.fillStyle = '#a0673a';
      g.beginPath();
      g.ellipse(x, rimY + 2, rx * 1.3, ry * 1.65, 0, 0, Math.PI);
      g.ellipse(x, rimY, rx, ry, 0, Math.PI, 0, true);
      g.closePath();
      g.fill();
      g.strokeStyle = '#5b3416';
      g.lineWidth = 5;
      g.beginPath();
      g.ellipse(x, rimY + 2, rx * 1.3, ry * 1.65, 0, 0, Math.PI);
      g.stroke();
      g.lineWidth = 4;
      g.strokeStyle = '#3a1f0c';
      g.beginPath();
      g.ellipse(x, rimY, rx, ry, 0, 0, Math.PI);
      g.stroke();
      // pebbles
      g.fillStyle = '#c99a6b';
      g.beginPath();
      g.arc(x - rx * 1.05, rimY + ry * 0.9, ry * 0.32, 0, Math.PI * 2);
      g.arc(x + rx * 0.95, rimY + ry * 1.05, ry * 0.26, 0, Math.PI * 2);
      g.arc(x + rx * 0.3, rimY + ry * 1.35, ry * 0.22, 0, Math.PI * 2);
      g.fill();
    }

    function face(g, m, R, t) {
      const lw = Math.max(3, R * 0.08);
      const ink = '#24120a';
      // eyes
      const ey = -0.28 * R;
      if (m.phase === 'bonk') {
        // dizzy swirls
        g.strokeStyle = ink;
        g.lineWidth = lw;
        for (const sx of [-1, 1]) {
          g.beginPath();
          for (let a = 0; a < Math.PI * 4; a += 0.3) {
            const rr = (a / (Math.PI * 4)) * R * 0.17;
            const aa = a * sx + t * 12;
            g.lineTo(sx * 0.33 * R + Math.cos(aa) * rr, ey + Math.sin(aa) * rr);
          }
          g.stroke();
        }
      } else if (m.phase === 'laugh') {
        g.strokeStyle = ink;
        g.lineWidth = lw * 1.2;
        g.lineCap = 'round';
        for (const sx of [-1, 1]) {
          g.beginPath();
          g.arc(sx * 0.33 * R, ey + 0.06 * R, 0.13 * R, Math.PI * 1.1, Math.PI * 1.9);
          g.stroke();
        }
      } else {
        const blink = (t + m.blink) % 2.8 < 0.13 ? 0.12 : 1;
        for (const sx of [-1, 1]) {
          g.fillStyle = ink;
          g.beginPath();
          g.ellipse(sx * 0.33 * R, ey, 0.13 * R, 0.17 * R * blink, 0, 0, Math.PI * 2);
          g.fill();
          if (blink > 0.5) {
            g.fillStyle = '#ffffff';
            g.beginPath();
            g.arc(sx * 0.33 * R - 0.04 * R, ey - 0.06 * R, 0.055 * R, 0, Math.PI * 2);
            g.fill();
          }
        }
      }
      // cheeks
      g.fillStyle = 'rgba(255, 110, 130, 0.45)';
      g.beginPath();
      g.ellipse(-0.6 * R, 0.08 * R, 0.15 * R, 0.1 * R, 0, 0, Math.PI * 2);
      g.ellipse(0.6 * R, 0.08 * R, 0.15 * R, 0.1 * R, 0, 0, Math.PI * 2);
      g.fill();
      // muzzle
      g.fillStyle = m.kind === 'gold' ? '#fff1b8' : '#f2d0a8';
      g.strokeStyle = LINE[m.kind];
      g.lineWidth = lw * 0.7;
      g.beginPath();
      g.ellipse(0, 0.2 * R, 0.42 * R, 0.3 * R, 0, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      // mouth + buck teeth
      if (m.phase === 'laugh') {
        g.fillStyle = '#7a1f2b';
        g.beginPath();
        g.ellipse(0, 0.36 * R, 0.24 * R, 0.2 * R, 0, 0, Math.PI);
        g.fill();
        g.fillStyle = '#ff7a90';
        g.beginPath();
        g.ellipse(0, 0.48 * R, 0.13 * R, 0.07 * R, 0, 0, Math.PI * 2);
        g.fill();
      } else if (m.phase === 'bonk') {
        g.fillStyle = '#ff7a90';
        g.strokeStyle = ink;
        g.lineWidth = lw * 0.5;
        g.beginPath();
        g.ellipse(0.08 * R, 0.52 * R, 0.1 * R, 0.14 * R, 0.3, 0, Math.PI * 2);
        g.fill();
        g.stroke();
      }
      g.fillStyle = '#ffffff';
      g.strokeStyle = ink;
      g.lineWidth = lw * 0.55;
      for (const sx of [-1, 1]) {
        g.beginPath();
        g.rect(sx > 0 ? 0.01 * R : -0.15 * R, 0.33 * R, 0.14 * R, 0.19 * R);
        g.fill();
        g.stroke();
      }
      // whiskers
      g.strokeStyle = 'rgba(36,18,10,0.7)';
      g.lineWidth = lw * 0.45;
      for (const sx of [-1, 1]) {
        for (const a of [-0.18, 0, 0.18]) {
          g.beginPath();
          g.moveTo(sx * 0.36 * R, 0.2 * R);
          g.lineTo(sx * 0.78 * R, 0.2 * R + a * R);
          g.stroke();
        }
      }
      // nose
      g.fillStyle = '#ff6f9c';
      g.strokeStyle = ink;
      g.lineWidth = lw * 0.6;
      g.beginPath();
      g.ellipse(0, 0.06 * R, 0.17 * R, 0.13 * R, 0, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      g.fillStyle = 'rgba(255,255,255,0.8)';
      g.beginPath();
      g.arc(-0.05 * R, 0.02 * R, 0.045 * R, 0, Math.PI * 2);
      g.fill();
    }

    function crown(g, R, t) {
      const y = -1.05 * R;
      g.fillStyle = '#ffd23f';
      g.strokeStyle = '#8a5a00';
      g.lineWidth = Math.max(3, R * 0.07);
      g.beginPath();
      g.moveTo(-0.42 * R, y + 0.18 * R);
      g.lineTo(-0.48 * R, y - 0.3 * R);
      g.lineTo(-0.22 * R, y - 0.08 * R);
      g.lineTo(0, y - 0.42 * R);
      g.lineTo(0.22 * R, y - 0.08 * R);
      g.lineTo(0.48 * R, y - 0.3 * R);
      g.lineTo(0.42 * R, y + 0.18 * R);
      g.closePath();
      g.fill();
      g.stroke();
      g.fillStyle = '#ff4d6d';
      g.beginPath();
      g.arc(0, y + 0.02 * R, 0.07 * R, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#3fb6ff';
      g.beginPath();
      g.arc(-0.27 * R, y + 0.06 * R, 0.05 * R, 0, Math.PI * 2);
      g.arc(0.27 * R, y + 0.06 * R, 0.05 * R, 0, Math.PI * 2);
      g.fill();
      const tw = 0.5 + 0.5 * Math.sin(t * 7);
      star(g, 0.62 * R, y - 0.25 * R, 0.1 * R * (0.6 + tw), t, '#fffbe0', '#ffd23f');
    }

    function hardHat(g, R) {
      g.fillStyle = '#ffc61a';
      g.strokeStyle = '#7a5200';
      g.lineWidth = Math.max(3, R * 0.07);
      g.beginPath();
      g.ellipse(0, -0.78 * R, 0.66 * R, 0.5 * R, 0, Math.PI, 0);
      g.closePath();
      g.fill();
      g.stroke();
      g.beginPath();
      g.ellipse(0, -0.78 * R, 0.86 * R, 0.13 * R, 0, 0, Math.PI * 2);
      g.fill();
      g.stroke();
      g.fillStyle = '#ffe680';
      g.fillRect(-0.08 * R, -1.26 * R, 0.16 * R, 0.46 * R);
    }

    function partyHat(g, R) {
      g.save();
      g.translate(0.18 * R, -0.95 * R);
      g.rotate(0.25);
      g.fillStyle = '#ff5d9e';
      g.strokeStyle = '#7a1f4b';
      g.lineWidth = Math.max(3, R * 0.06);
      g.beginPath();
      g.moveTo(-0.3 * R, 0.1 * R);
      g.lineTo(0, -0.7 * R);
      g.lineTo(0.3 * R, 0.1 * R);
      g.closePath();
      g.fill();
      g.stroke();
      g.strokeStyle = '#ffe066';
      g.lineWidth = Math.max(3, R * 0.08);
      g.beginPath();
      g.moveTo(-0.2 * R, -0.15 * R);
      g.lineTo(0.17 * R, -0.25 * R);
      g.moveTo(-0.1 * R, -0.42 * R);
      g.lineTo(0.08 * R, -0.47 * R);
      g.stroke();
      g.fillStyle = '#ffe066';
      g.beginPath();
      g.arc(0, -0.72 * R, 0.1 * R, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }

    function mole(g, m, hole, s, t) {
      const R = 0.55 * s;
      const out = outOf(m);
      const { x, rimY, rx, ry } = hole;
      const cy = rimY + 1.9 * R - out * 2.8 * R;
      g.save();
      // only what is above the front edge of the hole shows
      g.beginPath();
      g.rect(x - 2.4 * R, rimY - 6 * R, 4.8 * R, 6 * R);
      g.ellipse(x, rimY, rx, ry, 0, 0, Math.PI * 2);
      g.clip();
      g.translate(x, cy);
      if (m.phase === 'bonk' && m.t < 0.3) {
        const q = Math.sin((m.t / 0.3) * Math.PI) * 0.22;
        g.translate(0, 1.2 * R);
        g.scale(1 + q, 1 - q);
        g.translate(0, -1.2 * R);
      }
      if (m.phase === 'laugh') g.rotate(Math.sin(t * 22) * 0.06);
      else if (m.phase === 'bonk') g.rotate(Math.sin(t * 9) * 0.08);
      const [c0, c1] = FUR[m.kind];
      const fur = g.createLinearGradient(0, -1.2 * R, 0, 1.4 * R);
      fur.addColorStop(0, c0);
      fur.addColorStop(1, c1);
      const lw = Math.max(4, R * 0.1);
      // ears
      g.fillStyle = c1;
      g.strokeStyle = LINE[m.kind];
      g.lineWidth = lw;
      for (const sx of [-1, 1]) {
        g.beginPath();
        g.arc(sx * 0.62 * R, -0.8 * R, 0.2 * R, 0, Math.PI * 2);
        g.fill();
        g.stroke();
      }
      // body
      g.fillStyle = fur;
      g.beginPath();
      g.moveTo(-0.92 * R, 1.6 * R);
      g.lineTo(-0.92 * R, 0);
      g.bezierCurveTo(-0.92 * R, -0.75 * R, -0.55 * R, -1.15 * R, 0, -1.15 * R);
      g.bezierCurveTo(0.55 * R, -1.15 * R, 0.92 * R, -0.75 * R, 0.92 * R, 0);
      g.lineTo(0.92 * R, 1.6 * R);
      g.closePath();
      g.fill();
      g.stroke();
      // belly
      g.fillStyle = m.kind === 'gold' ? 'rgba(255,250,215,0.75)' : 'rgba(240,205,160,0.85)';
      g.beginPath();
      g.ellipse(0, 1.0 * R, 0.55 * R, 0.5 * R, 0, 0, Math.PI * 2);
      g.fill();
      // shine
      g.fillStyle = 'rgba(255,255,255,0.22)';
      g.beginPath();
      g.ellipse(-0.45 * R, -0.6 * R, 0.18 * R, 0.3 * R, 0.5, 0, Math.PI * 2);
      g.fill();
      face(g, m, R, t);
      if (m.kind === 'gold') crown(g, R, t);
      if (m.kind === 'hat' && !m.hatOff) hardHat(g, R);
      if (m.party && m.kind !== 'gold' && !(m.kind === 'hat' && !m.hatOff)) partyHat(g, R);
      if (m.phase === 'bonk') {
        // a bump on the head
        g.fillStyle = '#ff8a8a';
        g.strokeStyle = LINE[m.kind];
        g.lineWidth = lw * 0.6;
        g.beginPath();
        g.arc(-0.25 * R, -1.12 * R, 0.17 * R, Math.PI, 0);
        g.fill();
        g.stroke();
      }
      g.restore();
      holeLip(g, hole);
      // little paws on the rim
      if (out > 0.75 && m.phase !== 'sink') {
        g.fillStyle = m.kind === 'gold' ? '#ffd23f' : '#e8a98a';
        g.strokeStyle = LINE[m.kind];
        g.lineWidth = Math.max(3, R * 0.07);
        for (const sx of [-1, 1]) {
          const px = x + sx * 0.62 * R;
          const py = rimY + 0.1 * R;
          g.beginPath();
          g.ellipse(px, py, 0.26 * R, 0.16 * R, 0, 0, Math.PI * 2);
          g.fill();
          g.stroke();
          g.beginPath();
          for (const k of [-1, 0, 1]) {
            g.moveTo(px + k * 0.1 * R, py + 0.02 * R);
            g.lineTo(px + k * 0.1 * R, py + 0.16 * R);
          }
          g.stroke();
        }
      }
      // dizzy stars spinning round its head
      if (m.phase === 'bonk') {
        const hy = cy - 1.35 * R;
        for (let i = 0; i < 4; i++) {
          const a = t * 6 + (i * Math.PI) / 2;
          star(g, x + Math.cos(a) * 0.85 * R, hy + Math.sin(a) * 0.25 * R, 0.17 * R, a, '#ffe066');
        }
      }
    }

    return {
      update(dt, players) {
        const t = ctx.t();
        const lvl = ctx.level();
        const rush = ctx.rush();
        // the mole party, half-way through
        if (partyAt < 0 && ctx.progress() >= 0.5) {
          partyAt = t;
          partyUntil = t + Math.min(PARTY, ctx.roundSec * 0.12);
          ctx.sfx.whistle();
          for (const p of players) {
            if (p.state !== 'active') continue;
            const st = laneOf(p.n);
            spawn(st, true);
            spawn(st, false);
            spawn(st, false);
          }
        }
        const partying = party();
        for (const p of players) {
          const st = laneOf(p.n);
          if (p.state !== 'active') continue; // a held kid gets no new moles (and is never punished)
          const live = st.moles.filter((m) => m.phase === 'rise' || m.phase === 'up').length;
          const cap = partying ? 4 : rush ? 3 : lvl > 1.2 ? 2 : 1;
          st.nextIn -= dt;
          if (st.nextIn <= 0 && live < cap) {
            spawn(st);
            const gap = partying ? rand(rng, 0.2, 0.4) : rand(rng, 0.45, 0.95) / Math.pow(lvl, 0.8);
            st.nextIn = rush ? gap * 0.6 : gap;
          }
        }
        for (const [n, st] of lanes) {
          const p = players.find((q) => q.n === n);
          const s = st.geo.s;
          for (const m of st.moles) {
            m.t += dt;
            const hole = st.geo.holes[m.hole];
            if (p && p.state === 'active' && isUp(m) && t >= m.coolUntil) {
              const hand = handTouch(p, hole.x, hole.y, HIT[hole.kind] * s);
              if (hand) {
                bop(p, st, m, hole, hand);
                continue;
              }
            }
            if (m.phase === 'rise' && m.t >= RISE) {
              m.phase = 'up';
              m.t = 0;
            } else if (m.phase === 'up' && m.t >= m.stay) {
              m.phase = 'laugh';
              m.t = 0;
              if (p && p.state === 'active') {
                ctx.report.miss(n, hole.kind === 'low' ? 'squat' : 'reach', hole.x, hole.y - 1.1 * s, tr('Hee hee!'));
                ctx.sfx.wobble();
              }
            } else if ((m.phase === 'laugh' && m.t >= LAUGH) || (m.phase === 'bonk' && m.t >= DIZZY)) {
              m.phase = 'sink';
              m.t = 0;
            }
          }
          st.moles = st.moles.filter((m) => !(m.phase === 'sink' && m.t >= SINK));
        }
        for (const b of bits) {
          b.life -= dt;
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          b.vy += 1400 * dt;
        }
        for (let i = bits.length - 1; i >= 0; i--) if (bits[i].life <= 0) bits.splice(i, 1);
        for (const h of hats) {
          h.life -= dt;
          h.x += h.vx * dt;
          h.y += h.vy * dt;
          h.vy += 1500 * dt;
          h.rot += h.vr * dt;
        }
        for (let i = hats.length - 1; i >= 0; i--) if (hats[i].life <= 0) hats.splice(i, 1);
        for (let i = bonks.length - 1; i >= 0; i--) if (t - bonks[i].t0 > 0.3) bonks.splice(i, 1);
      },

      drawBack(g, players) {
        const t = ctx.t();
        const partying = party();
        sky(g, W, H, partying ? '#ffb3e0' : '#6fcbff', partying ? '#fff0c2' : '#dff6ff');
        sun(g, W - 190, 150, 78, t);
        for (const c of clouds) cloud(g, ((c.x + t * c.sp) % (W + 400)) - 200, c.y, c.k);
        // rolling hills far away, round trees, the garden fence and bushes
        g.fillStyle = '#b8e68c';
        g.beginPath();
        g.moveTo(0, H);
        for (let x = 0; x <= W; x += 40) g.lineTo(x, H * 0.5 + 34 * Math.sin(x * 0.004 + 1) + 18 * Math.sin(x * 0.011));
        g.lineTo(W, H);
        g.fill();
        for (const tr of trees) {
          const ty = H * 0.5 + 34 * Math.sin(tr.x * 0.004 + 1) + 18 * Math.sin(tr.x * 0.011) + 10;
          g.fillStyle = '#8a5a33';
          g.fillRect(tr.x - 8, ty - tr.r, 16, tr.r);
          g.fillStyle = tr.c;
          g.strokeStyle = '#2f7d32';
          g.lineWidth = 4;
          g.beginPath();
          g.arc(tr.x, ty - tr.r * 1.3, tr.r, 0, Math.PI * 2);
          g.fill();
          g.stroke();
        }
        g.fillStyle = '#9ad672';
        g.beginPath();
        g.moveTo(0, H);
        for (let x = 0; x <= W; x += 40) g.lineTo(x, H * 0.58 + 22 * Math.sin(x * 0.006 + 2));
        g.lineTo(W, H);
        g.fill();
        fence(g, H * 0.555, H * 0.665);
        for (const b of bushes) {
          g.fillStyle = '#4caf50';
          g.strokeStyle = '#2e7d32';
          g.lineWidth = 4;
          g.beginPath();
          g.arc(b.x - b.r * 0.6, H * 0.665, b.r * 0.75, Math.PI, 0);
          g.arc(b.x, H * 0.665 - b.r * 0.2, b.r, Math.PI, 0);
          g.arc(b.x + b.r * 0.6, H * 0.665, b.r * 0.75, Math.PI, 0);
          g.closePath();
          g.fill();
          g.stroke();
        }
        // the lawn, with mowing stripes
        const lawn = g.createLinearGradient(0, H * 0.66, 0, H);
        lawn.addColorStop(0, '#86d95c');
        lawn.addColorStop(1, '#4fae3f');
        g.fillStyle = lawn;
        g.fillRect(0, H * 0.66, W, H * 0.34);
        g.fillStyle = 'rgba(255,255,255,0.07)';
        for (let i = -8; i <= 8; i += 2) {
          g.beginPath();
          g.moveTo(W / 2 + i * 130, H * 0.66);
          g.lineTo(W / 2 + (i + 1) * 130, H * 0.66);
          g.lineTo(W / 2 + (i + 1) * 340, H);
          g.lineTo(W / 2 + i * 340, H);
          g.fill();
        }
        // party bunting and confetti
        if (partying) {
          const cols = ['#ff5d73', '#ffc93c', '#5ee08a', '#3fb6ff', '#b37bff'];
          g.strokeStyle = '#7a4a2c';
          g.lineWidth = 4;
          g.beginPath();
          for (let x = 0; x <= W; x += 20) g.lineTo(x, 40 + 40 * Math.sin((x / W) * Math.PI * 3) ** 2);
          g.stroke();
          for (let i = 0; i < 32; i++) {
            const x = (i + 0.5) * (W / 32);
            const y = 40 + 40 * Math.sin((x / W) * Math.PI * 3) ** 2;
            g.fillStyle = cols[i % cols.length];
            g.beginPath();
            g.moveTo(x - 22, y);
            g.lineTo(x + 22, y);
            g.lineTo(x, y + 46);
            g.closePath();
            g.fill();
          }
          for (const c of confetti) {
            const y = (c.ph * H + (t - partyAt) * c.sp) % H;
            g.save();
            g.translate(c.x + Math.sin(t * 2 + c.r) * 20, y);
            g.rotate(t * 4 + c.r);
            g.fillStyle = c.c;
            g.fillRect(-7, -4, 14, 8);
            g.restore();
          }
        }
        // between lanes: sunflowers; beside a lone hill: carrot patches
        for (let k = 1; k < slots; k++) sunflower(g, ctx.lane(k).x1, t);
        for (let n = 1; n <= slots; n++) {
          const G = laneOf(n).geo;
          const gap = G.L.cx - G.hw - G.L.x0;
          if (gap > 260) {
            const w = Math.min(380, gap - 80);
            carrots(g, G.L.x0 + gap / 2, floor - 150, w, t);
            carrots(g, G.L.x1 - gap / 2, floor - 150, w, t);
          }
        }
        for (const f of flowers) flower(g, f, t);
        // everybody's mole hill, burrows and moles
        for (let n = 1; n <= slots; n++) {
          const st = laneOf(n);
          const p = players.find((q) => q.n === n);
          hill(g, st.geo, p ? p.color : '#cfd8dc', t);
          const used = new Map(st.moles.map((m) => [m.hole, m]));
          for (const hole of st.geo.holes) {
            holeBack(g, hole);
            const m = used.get(hole.i);
            if (m) mole(g, m, hole, st.geo.s, t);
            else holeLip(g, hole);
          }
        }
        for (const b of bits) {
          g.fillStyle = b.c;
          g.beginPath();
          g.arc(b.x, b.y, b.r, 0, Math.PI * 2);
          g.fill();
        }
      },

      drawFront(g) {
        const t = ctx.t();
        // BONK! flashes where a hand hit a mole
        for (const b of bonks) {
          const k = (t - b.t0) / 0.3;
          const r = b.s * (0.5 + 0.7 * k) * (b.big ? 1.3 : 1);
          g.save();
          g.globalAlpha = 1 - k;
          g.translate(b.x, b.y);
          g.beginPath();
          for (let i = 0; i < 16; i++) {
            const a = (i * Math.PI) / 8;
            const rr = i % 2 ? r * 0.55 : r;
            g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
          }
          g.closePath();
          g.fillStyle = b.big ? '#ffd23f' : '#fff6c2';
          g.fill();
          g.lineWidth = 5;
          g.strokeStyle = '#ff8c2b';
          g.stroke();
          g.restore();
        }
        // hard hats flying off
        for (const h of hats) {
          const R = 0.55 * h.s;
          g.save();
          g.translate(h.x, h.y);
          g.rotate(h.rot);
          g.translate(0, 0.9 * R);
          hardHat(g, R);
          g.restore();
        }
        // the big "Mole party!" sign while the party is on
        if (party()) {
          const k = 1 + 0.06 * Math.sin(t * 10);
          g.save();
          g.translate(W / 2, 215); // under the HUD clock
          g.scale(k, k);
          g.font = `900 84px ${FONT}`;
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.lineWidth = 14;
          g.strokeStyle = '#7a1f4b';
          g.strokeText(tr('MOLE PARTY!'), 0, 0);
          g.fillStyle = '#ffe066';
          g.fillText(tr('MOLE PARTY!'), 0, 0);
          g.restore();
        }
      },

      needs(n) {
        const st = lanes.get(n);
        if (!st) return 'reach';
        const up = st.moles.filter((m) => m.phase === 'rise' || m.phase === 'up');
        return up.some((m) => st.geo.holes[m.hole].kind === 'low') ? 'squat' : 'reach';
      },

      /** Test bot: bop the mole that has been up the longest (squatting for the low ones). */
      bot(p) {
        const st = lanes.get(p.n);
        if (!st) return {};
        let best = null;
        for (const m of st.moles) {
          if (!(m.phase === 'rise' || m.phase === 'up')) continue;
          if (!best || (m.phase === 'up' && (best.phase !== 'up' || m.t > best.t))) best = m;
        }
        if (!best) return {};
        const hole = st.geo.holes[best.hole];
        const reach = { x: hole.x, y: hole.y };
        return hole.kind === 'low' ? { duck: true, reach } : { reach };
      },
    };
  },
};
