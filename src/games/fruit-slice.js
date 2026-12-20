import { tr } from '../i18n.js';
// Fruit Slice: fruit is tossed up in front of the kids; swipe a hand through it fast, like a ninja sword, to
// slice it in two. A slow hand just bumps it: it has to be a swipe. Golden fruit is worth 3, three fruits in
// one quick swipe is a combo, and a bomb puffs soot over your sword for a moment (no slicing until it clears).
// Every 30 seconds there's a fruit frenzy: fruit sprays up in volleys.
import { rand, pick, clamp, shinyBall } from './kit.js';

const GRAVITY = 1250; // px/s² at level 1
const SWORD_SPEED = 2.2; // body units per second a hand must move at to slice
const FRENZY_EVERY = 30;
const FRENZY_LEN = 6;
const SOOT_SECS = 1.4;
const EMOJI = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
const FRUITS = [
  { e: '🍉', juice: '#ff4d6d' },
  { e: '🍊', juice: '#ffa62b' },
  { e: '🍎', juice: '#ff5252' },
  { e: '🍋', juice: '#ffe14d' },
  { e: '🍍', juice: '#ffd23f' },
  { e: '🥝', juice: '#8bd450' },
  { e: '🍇', juice: '#a35bd6' },
  { e: '🍑', juice: '#ffab91' },
  { e: '🍓', juice: '#ff3b5c' },
  { e: '🥥', juice: '#f5f0e6' },
];

/** Distance from point (px, py) to the segment a-b. */
function segDist(px, py, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const k = len2 ? clamp(((px - a.x) * dx + (py - a.y) * dy) / len2, 0, 1) : 0;
  return Math.hypot(px - (a.x + k * dx), py - (a.y + k * dy));
}

export default {
  id: 'fruit-slice',
  title: 'Fruit Slice',
  icon: '🍉',
  color: '#ff4d6d',
  moves: ['swipe', 'reach'],
  howto: ['Fruit jumps up in front of you.', 'Swipe your hands fast to slice it!', "Don't slice the bombs!"],
  layout: 'shared',
  hearts: 0,
  stars: [50, 140, 210],

  create(ctx) {
    const { W, H, rng } = ctx;
    /** @type {{ x: number, y: number, vx: number, vy: number, r: number, kind: 'fruit'|'gold'|'bomb', f: typeof FRUITS[0], rot: number, spin: number, n: number, near: boolean }[]} */
    const things = [];
    /** @type {{ x: number, y: number, vx: number, vy: number, r: number, f: typeof FRUITS[0], rot: number, spin: number, cut: number, side: number, life: number }[]} */
    const halves = [];
    /** juice splashed on the wall behind (fades) */
    const stains = [];
    /** smoke from bombs */
    const puffs = [];
    const blades = new Map(); // 'n:side' -> { last: {x,y,t}|null, trail: {x,y,t}[], color }
    const soot = new Map(); // n -> game time the soot wears off
    const combos = new Map(); // n -> { count, at }
    let spawnIn = 0.8;
    let lastFrenzy = -99;
    const petals = Array.from({ length: 26 }, () => ({ x: rand(rng, 0, W), y: rand(rng, 0, H), sp: rand(rng, 30, 70), sw: rand(rng, 0, 6), r: rand(rng, 7, 13) }));
    const lanterns = [260, 760, 1160, 1660].map((x, i) => ({ x, len: 120 + (i % 2) * 50, ph: i * 1.3 }));

    const frenzy = () => ctx.t() > 12 && ctx.t() % FRENZY_EVERY < FRENZY_LEN;
    const speed = () => clamp(0.8 + 0.22 * ctx.level(), 0.9, 1.35); // time runs faster for the fruit later on

    /** Tosses one thing up so it peaks where player p can reach it. */
    function toss(p, kind = null) {
      const roll = rng();
      const bombChance = ctx.progress() < 0.15 ? 0 : ctx.rush() ? 0.16 : 0.09;
      kind ??= roll < bombChance ? 'bomb' : roll < bombChance + 0.1 ? 'gold' : 'fruit';
      const apexX = clamp(p.sh.x + rand(rng, -2.3, 2.3) * p.s, 120, W - 120);
      const apexY = p.sh.y + rand(rng, -1.4, 0.4) * p.s;
      const startY = H + 70;
      const vy = -Math.sqrt(2 * GRAVITY * Math.max(200, startY - apexY));
      const up = -vy / GRAVITY;
      const x0 = clamp(apexX + rand(rng, -260, 260), 60, W - 60);
      things.push({
        x: x0,
        y: startY,
        vx: (apexX - x0) / up,
        vy,
        r: kind === 'bomb' ? 50 : kind === 'gold' ? 62 : rand(rng, 54, 66),
        kind,
        f: kind === 'gold' ? FRUITS[2] : pick(rng, FRUITS),
        rot: rand(rng, 0, 6),
        spin: rand(rng, -3, 3),
        n: p.n,
        near: false,
      });
    }

    function slice(t, p, blade, from, to) {
      if (t.kind === 'bomb') {
        t.dead = true;
        soot.set(p.n, ctx.t() + SOOT_SECS);
        ctx.sfx.boom();
        ctx.fx.shake(10);
        ctx.fx.pop(tr('POOF!'), t.x, t.y - 60, '#cfd3da');
        for (let i = 0; i < 9; i++) puffs.push({ x: t.x + rand(rng, -40, 40), y: t.y + rand(rng, -40, 40), r: rand(rng, 30, 60), vx: rand(rng, -90, 90), vy: rand(rng, -120, -20), life: 1 });
        blade.trail.length = 0;
        return;
      }
      t.dead = true;
      // the cut follows the swipe: the two halves fly apart across it
      const ang = Math.atan2(to.y - from.y, to.x - from.x);
      const nx = -Math.sin(ang);
      const ny = Math.cos(ang);
      for (const side of [-1, 1]) {
        halves.push({ x: t.x, y: t.y, vx: t.vx * 0.5 + side * nx * 260, vy: Math.min(t.vy, 0) * 0.3 + side * ny * 260 - 120, r: t.r, f: t.f, rot: t.rot, spin: t.spin + side * 4, cut: ang, side, life: 1.6 });
      }
      stains.push({ x: t.x, y: t.y, r: t.r * rand(rng, 1.1, 1.6), c: t.f.juice, life: 4, blobs: Array.from({ length: 6 }, () => ({ a: rand(rng, 0, 6.3), d: rand(rng, 0.6, 1.3), r: rand(rng, 0.15, 0.35) })) });
      if (stains.length > 28) stains.shift();
      ctx.fx.burst(t.x, t.y, t.f.juice, t.kind === 'gold' ? 26 : 14);
      ctx.sfx.slice();
      ctx.sfx.squish();
      const c = combos.get(p.n) ?? { count: 0, at: -9 };
      c.count = ctx.t() - c.at < 0.45 ? c.count + 1 : 1;
      c.at = ctx.t();
      combos.set(p.n, c);
      let pts = t.kind === 'gold' ? 3 : 1;
      let label = `+${pts}`;
      if (c.count === 3) {
        pts += 3;
        label = tr('Combo! +{0}', pts);
        ctx.sfx.gold();
      } else if (t.kind === 'gold') ctx.sfx.gold();
      ctx.report.score(p.n, pts, t.x, t.y - t.r, label);
    }

    return {
      update(dt, players) {
        const now = ctx.t();
        const k = speed();
        const live = players.filter((p) => p.state === 'active');
        if (frenzy() && now - lastFrenzy > FRENZY_EVERY - 1) {
          lastFrenzy = now;
          ctx.sfx.whoosh();
          ctx.fx.pop(tr('Fruit frenzy!'), W / 2, H * 0.3, '#ffe14d');
        }
        // tossing
        spawnIn -= dt;
        if (spawnIn <= 0 && live.length) {
          const p = pick(rng, live);
          if (frenzy()) {
            for (let i = 0; i < 3 + Math.floor(rng() * 2); i++) toss(p, rng() < 0.15 ? 'gold' : 'fruit');
            spawnIn = 1.3;
          } else {
            toss(p);
            if (ctx.rush() && rng() < 0.5) toss(pick(rng, live));
            spawnIn = 1 / ((0.8 + 0.3 * (live.length - 1)) * ctx.level());
          }
        }
        // flying
        for (const t of things) {
          t.vy += GRAVITY * dt * k;
          t.x += t.vx * dt * k;
          t.y += t.vy * dt * k;
          t.rot += t.spin * dt;
        }
        // swords: each hand's path since the last time the camera saw it move
        for (const p of players) {
          for (const h of p.hands) {
            const key = `${p.n}:${h.side}`;
            let b = blades.get(key);
            if (!b) blades.set(key, (b = { last: null, trail: [], color: p.color }));
            while (b.trail.length && now - b.trail[0].t > 0.16) b.trail.shift();
            if (!h.seen || p.state !== 'active') {
              b.last = null;
              continue;
            }
            const at = { x: h.x, y: h.y, t: now };
            const last = b.last;
            if (last && last.x === at.x && last.y === at.y) continue; // no new camera frame yet
            b.last = at;
            if (!last) continue;
            const fast = Math.hypot(at.x - last.x, at.y - last.y) / Math.max(1 / 60, now - last.t) > SWORD_SPEED * p.s;
            if (!fast) continue;
            if (!b.trail.length) b.trail.push(last);
            b.trail.push(at);
            if ((soot.get(p.n) ?? -1) > now) continue;
            for (const t of things) {
              if (t.dead || t.y > H + 40) continue;
              if (segDist(t.x, t.y, last, at) < t.r + h.r * 0.6) slice(t, p, b, last, at);
            }
          }
        }
        // fruit that falls away without being sliced: a near miss for whoever it was tossed to
        for (const t of things) {
          if (t.dead) continue;
          const p = live.find((q) => q.n === t.n);
          if (p && Math.hypot(t.x - p.sh.x, t.y - p.sh.y) < 2.2 * p.s) t.near = true;
          if (t.vy > 0 && t.y > H + 90) {
            t.dead = true;
            if (t.kind !== 'bomb' && t.near && p) ctx.report.miss(p.n, 'swipe');
          }
        }
        for (let i = things.length - 1; i >= 0; i--) if (things[i].dead) things.splice(i, 1);
        for (const h of halves) {
          h.vy += GRAVITY * dt;
          h.x += h.vx * dt;
          h.y += h.vy * dt;
          h.rot += h.spin * dt;
          h.life -= dt;
        }
        for (let i = halves.length - 1; i >= 0; i--) if (halves[i].life <= 0 || halves[i].y > H + 150) halves.splice(i, 1);
        for (const s of stains) s.life -= dt;
        for (let i = stains.length - 1; i >= 0; i--) if (stains[i].life <= 0) stains.splice(i, 1);
        for (const s of puffs) {
          s.x += s.vx * dt;
          s.y += s.vy * dt;
          s.r += 30 * dt;
          s.life -= dt * 0.8;
        }
        for (let i = puffs.length - 1; i >= 0; i--) if (puffs[i].life <= 0) puffs.splice(i, 1);
        for (const pt of petals) {
          pt.y += pt.sp * dt;
          pt.x += Math.sin(now + pt.sw) * 20 * dt;
          if (pt.y > H + 20) {
            pt.y = -20;
            pt.x = rand(rng, 0, W);
          }
        }
      },

      drawBack(g) {
        const t = ctx.t();
        // a warm wooden dojo wall
        const wood = g.createLinearGradient(0, 0, 0, H);
        wood.addColorStop(0, '#8a5a32');
        wood.addColorStop(1, '#5b3519');
        g.fillStyle = wood;
        g.fillRect(0, 0, W, H);
        const plank = 120;
        for (let x = 0; x < W; x += plank) {
          g.fillStyle = (x / plank) % 2 ? 'rgba(255, 220, 170, 0.06)' : 'rgba(0, 0, 0, 0.06)';
          g.fillRect(x, 0, plank, H);
          g.fillStyle = 'rgba(40, 18, 5, 0.55)';
          g.fillRect(x, 0, 5, H);
          g.strokeStyle = 'rgba(40, 18, 5, 0.18)';
          g.lineWidth = 3;
          for (let k = 0; k < 3; k++) {
            g.beginPath();
            const gx = x + 25 + k * 32;
            g.moveTo(gx, 0);
            for (let y = 0; y <= H; y += 60) g.lineTo(gx + Math.sin(y * 0.01 + x + k) * 8, y);
            g.stroke();
          }
        }
        // juice stains on the wall
        for (const s of stains) {
          g.save();
          g.globalAlpha = Math.min(1, s.life / 1.5) * 0.55;
          g.fillStyle = s.c;
          g.beginPath();
          g.arc(s.x, s.y, s.r * 0.7, 0, Math.PI * 2);
          for (const b of s.blobs) {
            g.moveTo(s.x + Math.cos(b.a) * s.r * b.d + s.r * b.r, s.y + Math.sin(b.a) * s.r * b.d);
            g.arc(s.x + Math.cos(b.a) * s.r * b.d, s.y + Math.sin(b.a) * s.r * b.d, s.r * b.r, 0, Math.PI * 2);
          }
          g.fill();
          g.restore();
        }
        // a beam along the top with paper lanterns swaying under it
        g.fillStyle = '#3b200c';
        g.fillRect(0, 0, W, 54);
        g.fillStyle = '#c0392b';
        g.fillRect(0, 54, W, 10);
        for (const l of lanterns) {
          const sway = Math.sin(t * 1.2 + l.ph) * 0.06;
          g.save();
          g.translate(l.x, 60);
          g.rotate(sway);
          g.strokeStyle = '#2a1405';
          g.lineWidth = 4;
          g.beginPath();
          g.moveTo(0, 0);
          g.lineTo(0, l.len);
          g.stroke();
          const glow = g.createRadialGradient(0, l.len + 60, 10, 0, l.len + 60, 160);
          glow.addColorStop(0, 'rgba(255, 190, 90, 0.35)');
          glow.addColorStop(1, 'rgba(255, 190, 90, 0)');
          g.fillStyle = glow;
          g.beginPath();
          g.arc(0, l.len + 60, 160, 0, Math.PI * 2);
          g.fill();
          g.fillStyle = '#e74c3c';
          g.strokeStyle = '#7b1d12';
          g.lineWidth = 5;
          g.beginPath();
          g.ellipse(0, l.len + 60, 52, 64, 0, 0, Math.PI * 2);
          g.fill();
          g.stroke();
          g.strokeStyle = 'rgba(123, 29, 18, 0.6)';
          g.lineWidth = 3;
          for (const dx of [-26, 0, 26]) {
            g.beginPath();
            g.ellipse(0, l.len + 60, Math.abs(dx) * 0.9 + 4, 64, 0, 0, Math.PI * 2);
            g.stroke();
          }
          g.fillStyle = '#2a1405';
          g.fillRect(-24, l.len - 8, 48, 12);
          g.fillRect(-24, l.len + 120, 48, 12);
          g.restore();
        }
        // a straw-mat floor
        const fy = ctx.floorY;
        g.fillStyle = '#d9b26f';
        g.fillRect(0, fy, W, H - fy);
        g.strokeStyle = 'rgba(120, 80, 30, 0.35)';
        g.lineWidth = 3;
        for (let y = fy + 18; y < H; y += 22) {
          g.beginPath();
          g.moveTo(0, y);
          g.lineTo(W, y);
          g.stroke();
        }
        g.fillStyle = '#3b200c';
        g.fillRect(0, fy - 8, W, 12);
        // cherry blossom petals drifting down
        g.fillStyle = 'rgba(255, 183, 213, 0.85)';
        for (const pt of petals) {
          g.beginPath();
          g.ellipse(pt.x, pt.y, pt.r, pt.r * 0.6, Math.sin(t + pt.sw), 0, Math.PI * 2);
          g.fill();
        }
      },

      drawFront(g) {
        const t = ctx.t();
        g.save();
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        // halves: the fruit drawn twice, each clipped to its side of the cut
        for (const h of halves) {
          g.save();
          g.globalAlpha = Math.min(1, h.life / 0.4);
          g.translate(h.x, h.y);
          g.rotate(h.rot - h.side * 0.3);
          g.beginPath();
          const c = h.cut - h.rot;
          const nx = -Math.sin(c) * h.side;
          const ny = Math.cos(c) * h.side;
          const R = h.r * 1.6;
          g.moveTo(Math.cos(c) * R, Math.sin(c) * R);
          g.lineTo(Math.cos(c) * R + nx * R, Math.sin(c) * R + ny * R);
          g.lineTo(-Math.cos(c) * R + nx * R, -Math.sin(c) * R + ny * R);
          g.lineTo(-Math.cos(c) * R, -Math.sin(c) * R);
          g.closePath();
          g.clip();
          g.font = `${h.r * 2}px ${EMOJI}`;
          g.fillText(h.f.e, 0, 0);
          // the juicy cut face
          g.strokeStyle = h.f.juice;
          g.lineWidth = 9;
          g.beginPath();
          g.moveTo(Math.cos(c) * h.r * 0.85, Math.sin(c) * h.r * 0.85);
          g.lineTo(-Math.cos(c) * h.r * 0.85, -Math.sin(c) * h.r * 0.85);
          g.stroke();
          g.restore();
        }
        // whole fruit and bombs
        for (const th of things) {
          g.save();
          g.translate(th.x, th.y);
          if (th.kind === 'bomb') {
            g.rotate(th.rot * 0.2);
            shinyBall(g, 0, 0, th.r, '#2b2f3a');
            g.lineWidth = 5;
            g.strokeStyle = '#11131a';
            g.beginPath();
            g.arc(0, 0, th.r, 0, Math.PI * 2);
            g.stroke();
            g.fillStyle = '#555c6b';
            g.fillRect(-14, -th.r - 14, 28, 18);
            g.strokeStyle = '#8b5a2b';
            g.lineWidth = 6;
            g.beginPath();
            g.moveTo(0, -th.r - 14);
            g.quadraticCurveTo(18, -th.r - 34, 10, -th.r - 46);
            g.stroke();
            const sp = 10 + 6 * Math.sin(t * 30);
            g.fillStyle = '#ffe14d';
            g.beginPath();
            for (let i = 0; i < 8; i++) {
              const a = (i / 8) * Math.PI * 2;
              const rr = i % 2 ? sp * 0.4 : sp;
              g.lineTo(10 + Math.cos(a) * rr, -th.r - 46 + Math.sin(a) * rr);
            }
            g.fill();
            // a cross face so it reads as "no!" from the sofa
            g.strokeStyle = '#ff5d73';
            g.lineWidth = 8;
            g.lineCap = 'round';
            g.beginPath();
            g.moveTo(-16, -6);
            g.lineTo(16, 26);
            g.moveTo(16, -6);
            g.lineTo(-16, 26);
            g.stroke();
          } else {
            if (th.kind === 'gold') {
              g.save();
              g.globalAlpha = 0.55 + 0.35 * Math.sin(t * 9);
              const glow = g.createRadialGradient(0, 0, th.r * 0.4, 0, 0, th.r * 1.6);
              glow.addColorStop(0, 'rgba(255, 225, 80, 0.9)');
              glow.addColorStop(1, 'rgba(255, 225, 80, 0)');
              g.fillStyle = glow;
              g.beginPath();
              g.arc(0, 0, th.r * 1.6, 0, Math.PI * 2);
              g.fill();
              g.restore();
            }
            g.rotate(th.rot);
            g.font = `${th.r * 2}px ${EMOJI}`;
            g.fillText(th.f.e, 0, 0);
            if (th.kind === 'gold') {
              g.font = `${th.r * 0.8}px ${EMOJI}`;
              g.fillText('✨', th.r * 0.7, -th.r * 0.7);
            }
          }
          g.restore();
        }
        g.restore();
        // soot clouds
        for (const s of puffs) {
          g.save();
          g.globalAlpha = Math.max(0, s.life) * 0.8;
          g.fillStyle = '#6b6f78';
          g.beginPath();
          g.arc(s.x, s.y, s.r, 0, Math.PI * 2);
          g.fill();
          g.restore();
        }
        // the swords: a glowing streak behind each fast hand, in the player's colour (grey while sooty)
        const now = ctx.t();
        g.save();
        g.lineCap = 'round';
        g.lineJoin = 'round';
        for (const [key, b] of blades) {
          const tr = b.trail.filter((q) => now - q.t < 0.16);
          if (tr.length < 2) continue;
          const sooty = (soot.get(Number(key.split(':')[0])) ?? -1) > now;
          for (let i = 1; i < tr.length; i++) {
            const k = i / (tr.length - 1);
            g.strokeStyle = sooty ? 'rgba(90, 90, 90, 0.7)' : b.color;
            g.globalAlpha = 0.35 + 0.5 * k;
            g.lineWidth = 10 + 26 * k;
            g.beginPath();
            g.moveTo(tr[i - 1].x, tr[i - 1].y);
            g.lineTo(tr[i].x, tr[i].y);
            g.stroke();
            g.strokeStyle = '#ffffff';
            g.globalAlpha = 0.9 * k;
            g.lineWidth = 4 + 10 * k;
            g.stroke();
          }
        }
        g.restore();
      },

      needs() {
        return 'swipe';
      },

      /** Test bot: sweep a hand back and forth through the nearest fruit (never a bomb). */
      bot(p, t) {
        let best = null;
        let bd = Infinity;
        for (const th of things) {
          if (th.kind === 'bomb' || th.y > H) continue;
          if (things.some((o) => o.kind === 'bomb' && Math.hypot(o.x - th.x, o.y - th.y) < 2.2 * p.s)) continue;
          const d = Math.hypot(th.x - p.sh.x, th.y - p.sh.y);
          if (d < bd && d < 2.6 * p.s) {
            bd = d;
            best = th;
          }
        }
        if (!best) return {};
        const side = Math.floor(t * 6) % 2 ? 1 : -1;
        return { x: best.x, reach: { x: best.x + side * 0.9 * p.s, y: best.y - side * 0.3 * p.s } };
      },
    };
  },
};
