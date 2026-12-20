import { tr } from '../i18n.js';
// Drum Beats: a rock concert! Every kid has their own drum kit in their lane: two drums out to the sides
// (arms out and down) and two shiny cymbals up high. Glowing notes slide down a track to each drum and arrive
// right on the beat: hit the drum as the note lands. Right on time is PERFECT (2 points), close is GOOD (1).
// Everyone gets the same song, so the band drums together. Half-way: double hits (both hands at once) and
// big cymbal crashes. In the final rush: a fast drum solo.
import { clamp, shinyBall } from './kit.js';

const PERFECT = 0.15; // s either side of the beat
const GOOD = 0.38;
const CREDIT = 0.2; // s a strike that came a little early stays "loaded" for a note about to arrive
const FIRST_BAR = 2.6; // s: the first note lands here
const EMOJI = '"Apple Color Emoji","Segoe UI Emoji",sans-serif';
const FONT = '"Arial Rounded MT Bold","Trebuchet MS",sans-serif';

// The kit, in body units (s = the lane's standard body size) around the shoulders' centre.
// 0 low drum left, 1 low drum right, 2 cymbal left (up), 3 cymbal right (up). The drum number is also the
// sound: sfx.drum(0) low tom, 1 high tom, 2 hi-hat, 3 crash.
// Hanging hands sit ~0.73 s out and ~1.5 s under the shoulders' centre: ~1.45 s from the low drums' centres
// (hit at R + hand 0.35 = 0.97 s), so resting arms never knock a drum; the drums and cymbals are about 1.3 s
// from their own shoulder (an arm is ~1.45).
const KIT = [
  { dx: -1.75, dy: 0.45, sx: -2.75, kind: 'drum', color: '#ff4fa3', shell: '#e0247f', dark: '#7a0f45' },
  { dx: 1.75, dy: 0.45, sx: 2.75, kind: 'drum', color: '#2fd0ff', shell: '#1597d6', dark: '#0b4a75' },
  { dx: -1.37, dy: -1.03, sx: -1.0, kind: 'cym', color: '#8cf04a', shell: '#ffd84a', dark: '#7a4a00' },
  { dx: 1.37, dy: -1.03, sx: 1.0, kind: 'cym', color: '#ff9a3c', shell: '#ffd84a', dark: '#7a4a00' },
];
const HIT_R = 0.62; // hit radius, in s
const RELEASE = 0.12; // extra distance (s) a hand must move away before it can strike again
const TRACK_Y = 178; // where the tracks start (under the HUD)

// Bars of 8 eighth-notes; each slot lists the drums that play.
const _ = null;
const POOLS = {
  easy: [
    [[0], _, _, _, [1], _, _, _],
    [[1], _, _, _, [0], _, _, _],
    [[0], _, _, _, [3], _, _, _],
    [[2], _, _, _, [1], _, _, _],
  ],
  steady: [
    [[0], _, [1], _, [0], _, [1], _],
    [[0], _, [1], _, [2], _, [3], _],
    [[2], _, [3], _, [0], _, [1], _],
    [[1], _, [0], _, [1], _, [3], _],
    [[0], _, [0], _, [1], _, [2], _],
  ],
  busy: [
    [[0], _, [1], _, [0], [1], [3], _],
    [[2], _, [3], _, [0], [1], [0], _],
    [[0], [1], [0], _, [2], _, [3], _],
    [[1], _, [0], [1], [2], _, [3], _],
  ],
  doubles: [
    [[0], _, [1], _, [0], _, [0, 1], _],
    [[0], _, [1], _, [2], _, [2, 3], _],
    [[0, 1], _, [2, 3], _, [0], _, [1], _],
    [[2], _, [3], _, [0, 1], _, [2, 3], _],
  ],
  doublesBusy: [
    [[0], [1], [0], _, [1], _, [0, 1], _],
    [[2], _, [3], [2], [0], _, [2, 3], _],
    [[0, 1], _, [0], [1], [2, 3], _, [0], _],
  ],
  solo: [
    [[0], [1], [0], [1], [2], [3], [2, 3], _],
    [[0], [1], [2], [3], [0], [1], [0, 1], _],
    [[2], [3], [2], [3], [0], [1], [0, 1], _],
    [[1], [0], [1], [0], [3], [2], [2, 3], _],
  ],
};

export default {
  id: 'drum-beats',
  title: 'Drum Beats',
  icon: '🥁',
  color: '#d63fd6',
  moves: ['reach', 'armsUp'],
  howto: ['You have your very own drums!', 'Watch the glowing balls slide down...', 'and hit the drum when they land!'],
  layout: 'columns',
  hearts: 0,
  stars: [90, 210, 340],

  create(ctx) {
    const { W, H, rng } = ctx;
    const floor = ctx.floorY;
    /** @type {{ d: number, arrive: number, lead: number, pair: number, done: Map<number, {how: string, at: number}> }[]} */
    const notes = [];
    const beats = []; // upcoming beat times (the lights pulse on them)
    let barAt = FIRST_BAR;
    let pairId = 0;
    let lastBeat = -9;
    let beatNo = 0;
    let bpm = 80;
    let twist = false;
    let solo = false;
    const me = new Map(); // n -> { touch[4], credit[4], wob[4], combo, comboAt }
    const audience = Array.from({ length: 26 }, (_, i) => ({ x: (i + 0.5) * (W / 26) + (rng() - 0.5) * 30, r: 34 + rng() * 14, ph: rng() * 6, c: i % 3 }));

    const state = (n) => {
      if (!me.has(n)) me.set(n, { touch: [false, false, false, false], credit: [-9, -9, -9, -9], wob: [0, 0, 0, 0], combo: 0, comboAt: -9 });
      return me.get(n);
    };

    /** Player n's kit in game space: the shoulders of a kid standing in the middle of the lane. */
    function kit(n) {
      const lane = ctx.lane(n);
      const s = Math.min(lane.w * 0.16, 95);
      const shY = floor - 2.25 * s - 1.9 * s;
      return {
        lane,
        s,
        shY,
        drums: KIT.map((k) => ({ ...k, x: lane.cx + k.dx * s, y: shY + k.dy * s, r: HIT_R * s, tx: lane.cx + k.sx * s, ty: TRACK_Y })),
      };
    }

    function pickBar() {
      const level = ctx.level();
      if (ctx.rush()) return POOLS.solo;
      const tier = level < 1.12 ? 0 : level < 1.3 ? 1 : 2;
      if (ctx.progress() >= 0.5) return tier < 2 ? POOLS.doubles : POOLS.doublesBusy;
      return [POOLS.easy, POOLS.steady, POOLS.busy][tier];
    }

    /** Writes the next bar of the song (the same for every player), a little ahead of time. */
    function schedule(t) {
      while (barAt - t < 1.9) {
        bpm = clamp(50 + 30 * ctx.level(), 72, 120);
        const beat = 60 / bpm;
        const lead = clamp(2 * beat, 1.1, 1.6);
        const pool = pickBar();
        const bar = pool[Math.floor(rng() * pool.length)];
        bar.forEach((slot, i) => {
          if (!slot) return;
          const arrive = barAt + (i * beat) / 2;
          const pair = slot.length > 1 ? ++pairId : 0;
          for (const d of slot) notes.push({ d, arrive, lead, pair, done: new Map() });
        });
        for (let b = 0; b < 4; b++) beats.push(barAt + b * beat);
        barAt += 4 * beat;
      }
    }

    function hit(p, s, note, k, t) {
      const off = Math.abs(t - note.arrive);
      const perfect = off <= PERFECT;
      note.done.set(p.n, { how: 'hit', at: t });
      s.combo++;
      s.comboAt = t;
      const dr = k.drums[note.d];
      ctx.report.score(p.n, perfect ? 2 : 1, dr.x, dr.y - 1.1 * k.s, perfect ? tr('Perfect!') : tr('Good'));
      ctx.fx.burst(dr.x, dr.y, dr.color, perfect ? 18 : 10);
      if (note.pair) {
        const mate = notes.find((o) => o !== note && o.pair === note.pair);
        if (mate && mate.done.get(p.n)?.how === 'hit') {
          ctx.report.score(p.n, 1, k.lane.cx, k.shY - 1.9 * k.s, note.d >= 2 ? tr('CRASH! 💥') : tr('DOUBLE! 🥁🥁'));
          ctx.sfx.kick();
          ctx.fx.burst(k.lane.cx, k.shY - 1.2 * k.s, '#ffffff', 16);
        }
      }
      if (s.combo % 10 === 0) {
        ctx.fx.pop(tr('{0} in a row! 🔥', s.combo), k.lane.cx, k.shY - 2.6 * k.s, '#ffd23f');
        ctx.sfx.star();
      }
    }

    return {
      update(dt, players) {
        const t = ctx.t();
        schedule(t);
        while (beats.length && beats[0] <= t) {
          lastBeat = beats.shift();
          beatNo++;
        }
        if (!twist && ctx.progress() >= 0.5) {
          twist = true;
          ctx.sfx.cheer();
          ctx.fx.pop(tr('Double hits! Both hands! 🥁🥁'), W / 2, H * 0.3, '#ffd23f');
        }
        if (!solo && ctx.rush()) {
          solo = true;
          ctx.sfx.whistle();
          ctx.fx.pop(tr('DRUM SOLO! 🔥'), W / 2, H * 0.3, '#ff9a3c');
        }

        for (const s of me.values()) for (let d = 0; d < 4; d++) s.wob[d] = Math.max(0, s.wob[d] - dt * 2.5);

        for (const p of players) {
          const s = state(p.n);
          const k = kit(p.n);
          if (p.state !== 'active') {
            s.touch.fill(false);
            s.credit.fill(-9);
            continue;
          }
          // strikes: a hand arriving on a drum (resting a hand there doesn't keep striking)
          for (let d = 0; d < 4; d++) {
            const dr = k.drums[d];
            let near = Infinity;
            for (const h of p.hands) if (h.seen) near = Math.min(near, Math.hypot(h.x - dr.x, h.y - dr.y) - h.r);
            if (!s.touch[d] && near < dr.r) {
              s.touch[d] = true;
              s.credit[d] = t;
              s.wob[d] = 1;
              ctx.sfx.drum(d);
            } else if (s.touch[d] && near > dr.r + RELEASE * k.s) s.touch[d] = false;
          }
          // a loaded strike meets the earliest note on that drum that's close enough to the beat
          for (let d = 0; d < 4; d++) {
            if (t - s.credit[d] > CREDIT) continue;
            let best = null;
            for (const nt of notes) {
              if (nt.d !== d || nt.done.has(p.n) || Math.abs(nt.arrive - t) > GOOD) continue;
              if (!best || nt.arrive < best.arrive) best = nt;
            }
            if (best) {
              s.credit[d] = -9;
              hit(p, s, best, k, t);
            }
          }
        }

        // notes that slid past without a hit
        for (const nt of notes) {
          if (t <= nt.arrive + GOOD) continue;
          for (const p of players) {
            if (nt.done.has(p.n)) continue;
            if (p.state !== 'active') {
              nt.done.set(p.n, { how: 'skip', at: t });
              continue;
            }
            nt.done.set(p.n, { how: 'miss', at: t });
            const s = state(p.n);
            s.combo = 0;
            const dr = kit(p.n).drums[nt.d];
            ctx.report.miss(p.n, 'reach');
            ctx.fx.burst(dr.x, dr.y, '#b9a6d6', 6);
          }
        }
        for (let i = notes.length - 1; i >= 0; i--) if (t > notes[i].arrive + 1.2) notes.splice(i, 1);
      },

      drawBack(g) {
        const t = ctx.t();
        const pulse = Math.exp(-(t - lastBeat) * 5);
        // backdrop: a deep purple concert hall
        const bg = g.createLinearGradient(0, 0, 0, H);
        bg.addColorStop(0, '#16052e');
        bg.addColorStop(0.55, '#3d0f66');
        bg.addColorStop(1, '#22083d');
        g.fillStyle = bg;
        g.fillRect(0, 0, W, H);
        // a giant glowing star on the back wall
        g.save();
        g.globalAlpha = 0.18 + 0.22 * pulse;
        drawStar(g, W / 2, H * 0.36, 300 + 20 * pulse, '#ff6ad5');
        g.restore();
        // sparkles
        g.fillStyle = 'rgba(255,255,255,0.6)';
        for (let i = 0; i < 40; i++) {
          const x = (i * 211) % W;
          const y = 90 + ((i * 137) % 420);
          const tw = 0.5 + 0.5 * Math.sin(t * 3 + i);
          g.globalAlpha = 0.2 + 0.6 * tw;
          g.beginPath();
          g.arc(x, y, 3 + 3 * tw, 0, Math.PI * 2);
          g.fill();
        }
        g.globalAlpha = 1;

        // spotlights swinging from the lighting rig, flashing on the beat
        const colors = ['#ff4fa3', '#2fd0ff', '#ffd23f', '#9b5cff', '#8cf04a'];
        g.save();
        g.globalCompositeOperation = 'lighter';
        for (let i = 0; i < 6; i++) {
          const x = (W * (i + 0.5)) / 6;
          const a = Math.sin(t * 0.7 + i * 1.3) * 0.38;
          const len = H * 0.95;
          const ex = x + Math.sin(a) * len;
          const ey = 60 + Math.cos(a) * len;
          const c = colors[(i + beatNo) % colors.length];
          const grad = g.createLinearGradient(x, 60, ex, ey);
          grad.addColorStop(0, c);
          grad.addColorStop(1, 'rgba(0,0,0,0)');
          g.globalAlpha = 0.16 + 0.24 * pulse;
          g.fillStyle = grad;
          g.beginPath();
          g.moveTo(x - 18, 60);
          g.lineTo(ex - Math.cos(a) * 190, ey + Math.sin(a) * 190);
          g.lineTo(ex + Math.cos(a) * 190, ey - Math.sin(a) * 190);
          g.lineTo(x + 18, 60);
          g.closePath();
          g.fill();
        }
        g.restore();
        // the lighting rig
        g.fillStyle = '#2a2a3a';
        g.fillRect(0, 34, W, 26);
        g.strokeStyle = '#555570';
        g.lineWidth = 4;
        for (let x = 0; x < W; x += 52) {
          g.beginPath();
          g.moveTo(x, 34);
          g.lineTo(x + 26, 60);
          g.lineTo(x + 52, 34);
          g.stroke();
        }
        for (let i = 0; i < 6; i++) {
          const x = (W * (i + 0.5)) / 6;
          g.fillStyle = '#1b1b28';
          roundRect(g, x - 30, 50, 60, 40, 10);
          g.fill();
          g.fillStyle = colors[(i + beatNo) % colors.length];
          g.globalAlpha = 0.6 + 0.4 * pulse;
          g.beginPath();
          g.ellipse(x, 90, 24, 10, 0, 0, Math.PI * 2);
          g.fill();
          g.globalAlpha = 1;
        }

        // the stage: shiny boards, a row of bulbs along the front edge
        const stageTop = floor - 150;
        const front = floor + 60;
        const boards = g.createLinearGradient(0, stageTop, 0, front);
        boards.addColorStop(0, '#5a2a7a');
        boards.addColorStop(1, '#8c4fb0');
        g.fillStyle = boards;
        g.fillRect(0, stageTop, W, front - stageTop);
        g.strokeStyle = 'rgba(30,8,50,0.35)';
        g.lineWidth = 3;
        for (let i = -12; i <= 12; i++) {
          g.beginPath();
          g.moveTo(W / 2 + i * 90, stageTop);
          g.lineTo(W / 2 + i * 190, front);
          g.stroke();
        }
        g.fillStyle = '#2b0d45';
        g.fillRect(0, front, W, 34);
        for (let i = 0; i < 32; i++) {
          const x = (i + 0.5) * (W / 32);
          const on = (i + beatNo) % 2 === 0;
          g.fillStyle = on ? '#fff3a8' : '#8a6a20';
          g.globalAlpha = on ? 0.7 + 0.3 * pulse : 1;
          g.beginPath();
          g.arc(x, front + 17, 10, 0, Math.PI * 2);
          g.fill();
        }
        g.globalAlpha = 1;
        // the crowd in front of the stage, bouncing to the beat
        g.fillStyle = '#12041f';
        g.fillRect(0, front + 34, W, H - front - 34);
        const crowd = ['#3a1660', '#2a0f48', '#4a1c70'];
        for (const a of audience) {
          const bob = 10 * pulse * (0.5 + 0.5 * Math.sin(a.ph));
          g.fillStyle = crowd[a.c];
          g.beginPath();
          g.arc(a.x, front + 70 + a.r - bob, a.r, 0, Math.PI * 2);
          g.fill();
          g.fillRect(a.x - a.r * 1.2, front + 70 + a.r * 1.7 - bob, a.r * 2.4, 120);
        }

        // speakers at the far sides (only when there's room)
        if (ctx.slots() <= 2) for (const x of [110, W - 110]) speaker(g, x, floor, pulse);

        // soft glowing dividers between the lanes
        g.save();
        g.strokeStyle = 'rgba(255,200,255,0.22)';
        g.lineWidth = 6;
        g.setLineDash([24, 18]);
        for (let n = 2; n <= ctx.slots(); n++) line(g, ctx.lane(n).x0, 120, ctx.lane(n).x0, floor + 40);
        g.restore();

        // every kit, in every lane
        for (let n = 1; n <= Math.max(1, ctx.slots()); n++) {
          const k = kit(n);
          const s = me.get(n);
          // the tracks the notes slide down
          for (const dr of k.drums) {
            g.save();
            g.lineCap = 'round';
            g.strokeStyle = 'rgba(10,0,25,0.55)';
            g.lineWidth = 0.62 * k.s;
            line(g, dr.tx, dr.ty, dr.x, dr.y);
            g.strokeStyle = dr.color;
            g.globalAlpha = 0.45 + 0.35 * pulse;
            g.lineWidth = 5;
            g.setLineDash([18, 16]);
            g.lineDashOffset = -t * 90;
            line(g, dr.tx, dr.ty, dr.x, dr.y);
            g.restore();
            // the start of the track: a little glowing launcher
            shinyBall(g, dr.tx, dr.ty, 0.28 * k.s, dr.color, 0.9);
          }
          // the glowing hit zones, brighter when a note is close
          for (let d = 0; d < 4; d++) {
            const dr = k.drums[d];
            const soon = nextFor(d, n, t);
            const glow = soon < 0.6 ? 1 - soon / 0.6 : 0;
            g.save();
            g.globalAlpha = 0.18 + 0.5 * glow;
            g.fillStyle = dr.color;
            g.beginPath();
            g.arc(dr.x, dr.y, dr.r * (1 + 0.1 * glow), 0, Math.PI * 2);
            g.fill();
            g.restore();
          }
          for (let d = 2; d < 4; d++) cymbal(g, k.drums[d], k.s, floor, s?.wob[d] ?? 0, t);
          for (let d = 0; d < 2; d++) drum(g, k.drums[d], k.s, floor, s?.wob[d] ?? 0, t);
        }
      },

      drawFront(g, players) {
        const t = ctx.t();
        for (let n = 1; n <= Math.max(1, ctx.slots()); n++) {
          const k = kit(n);
          let doubleSoon = Infinity;
          for (const nt of notes) {
            const dr = k.drums[nt.d];
            const res = nt.done.get(n);
            if (res && res.how !== 'miss') continue;
            const u = (t - (nt.arrive - nt.lead)) / nt.lead;
            if (u < 0) continue;
            if (nt.pair && !res && nt.arrive - t < 1.3) doubleSoon = Math.min(doubleSoon, nt.arrive - t);
            if (res) {
              // missed: it fizzles and drops off the drum
              const a = t - res.at;
              if (a > 0.6) continue;
              shinyBall(g, dr.x, dr.y + a * a * 900, 0.38 * k.s, '#9a8ab0', 1 - a / 0.6);
              continue;
            }
            const uu = Math.min(1, u);
            const x = dr.tx + (dr.x - dr.tx) * uu;
            const y = dr.ty + (dr.y - dr.ty) * uu;
            // a shrinking ring on the drum shows exactly when the note lands
            if (u > 0.55) {
              const rr = dr.r * (1 + 1.4 * Math.max(0, 1 - u) / 0.45);
              g.save();
              g.globalAlpha = clamp((u - 0.55) / 0.2, 0, 1) * (u > 1 ? Math.max(0, 1 - (u - 1) * 4) : 1);
              g.strokeStyle = '#ffffff';
              g.lineWidth = 8;
              g.beginPath();
              g.arc(dr.x, dr.y, rr, 0, Math.PI * 2);
              g.stroke();
              g.strokeStyle = dr.color;
              g.lineWidth = 4;
              g.stroke();
              g.restore();
            }
            // the note: a glowing ball in the drum's colour
            const halo = g.createRadialGradient(x, y, 0.2 * k.s, x, y, 0.8 * k.s);
            halo.addColorStop(0, dr.color);
            halo.addColorStop(1, 'rgba(0,0,0,0)');
            g.save();
            g.globalAlpha = 0.55;
            g.fillStyle = halo;
            g.beginPath();
            g.arc(x, y, 0.8 * k.s, 0, Math.PI * 2);
            g.fill();
            g.restore();
            shinyBall(g, x, y, 0.4 * k.s, dr.color);
            g.lineWidth = 4;
            g.strokeStyle = 'rgba(255,255,255,0.9)';
            g.beginPath();
            g.arc(x, y, 0.4 * k.s, 0, Math.PI * 2);
            g.stroke();
          }
          // "both hands!" when a double hit is coming
          if (doubleSoon < 1.3) {
            const z = 1 + 0.08 * Math.sin(t * 16);
            g.save();
            g.translate(k.lane.cx, TRACK_Y + 70);
            g.scale(z, z);
            g.font = `900 ${Math.round(0.55 * k.s)}px ${FONT}`;
            g.textAlign = 'center';
            g.textBaseline = 'middle';
            g.lineWidth = 8;
            g.strokeStyle = '#3a0a4a';
            g.strokeText(tr('BOTH!'), 0, 0);
            g.fillStyle = '#ffd23f';
            g.fillText(tr('BOTH!'), 0, 0);
            g.restore();
          }
          // the combo streak, on the stage in front of the kit
          const s = me.get(n);
          const p = players.find((q) => q.n === n);
          if (s && p && s.combo >= 3) {
            const z = 1 + 0.25 * Math.exp(-(t - s.comboAt) * 6);
            const fs = Math.round(Math.min(56, 0.6 * k.s) * z);
            const label = `🔥 ${s.combo}`;
            g.save();
            g.translate(k.lane.cx, floor + 10);
            g.font = `900 ${fs}px ${FONT}`;
            const w = Math.max(fs * 2.6, g.measureText(label).width + fs);
            g.fillStyle = 'rgba(30,5,50,0.85)';
            roundRect(g, -w / 2, -fs * 0.75, w, fs * 1.5, fs * 0.75);
            g.fill();
            g.lineWidth = 5;
            g.strokeStyle = p.color;
            g.stroke();
            g.fillStyle = '#ffffff';
            g.textAlign = 'center';
            g.textBaseline = 'middle';
            g.font = `900 ${fs}px ${FONT}, ${EMOJI}`;
            g.fillText(label, 0, fs * 0.05);
            g.restore();
          }
        }
      },

      needs() {
        return 'reach';
      },

      /** Test bot: hit each note right on the beat (both arms for a double). */
      bot(p) {
        const t = ctx.t();
        let at = Infinity;
        for (const nt of notes) if (!nt.done.has(p.n) && Math.abs(nt.arrive - t) < 0.1) at = Math.min(at, nt.arrive);
        if (at === Infinity) return {};
        const ds = notes.filter((nt) => nt.arrive === at && !nt.done.has(p.n)).map((nt) => nt.d);
        if (ds.includes(0) && ds.includes(1)) return { pose: 'airplane' };
        if (ds.includes(2) && ds.includes(3)) return { pose: 'armsUp' };
        const dr = kit(p.n).drums[ds[0]];
        return { reach: { x: dr.x, y: dr.y } };
      },
    };

    /** Seconds until the next note lands on drum d for player n (Infinity if none). */
    function nextFor(d, n, t) {
      let best = Infinity;
      for (const nt of notes) if (nt.d === d && !nt.done.has(n) && nt.arrive - t > -0.1 && nt.arrive - t < best) best = Math.max(0, nt.arrive - t);
      return best;
    }
  },
};

function line(g, x0, y0, x1, y1) {
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.stroke();
}

function roundRect(g, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function drawStar(g, x, y, r, color) {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * 0.45 : r;
    g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  g.closePath();
  g.fillStyle = color;
  g.fill();
}

/** A big speaker stack whose cones thump on the beat. */
function speaker(g, x, floor, pulse) {
  const w = 170;
  const h = 300;
  g.fillStyle = '#1c1c26';
  roundRect(g, x - w / 2, floor - h, w, h, 14);
  g.fill();
  g.lineWidth = 6;
  g.strokeStyle = '#000';
  g.stroke();
  for (const [cy, r] of [
    [floor - h + 80, 48],
    [floor - 95, 62],
  ]) {
    const rr = r * (1 + 0.08 * pulse);
    g.fillStyle = '#3a3a4a';
    g.beginPath();
    g.arc(x, cy, rr, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#111';
    g.beginPath();
    g.arc(x, cy, rr * 0.55, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#666';
    g.beginPath();
    g.arc(x, cy, rr * 0.18, 0, Math.PI * 2);
    g.fill();
  }
}

/** A floor tom: a glossy shell with metal rims and lugs, a cream skin on top, three legs to the floor. */
function drum(g, dr, s, floor, wob, t) {
  const rx = 0.66 * s;
  const ry = 0.26 * s;
  const shellH = 0.8 * s;
  const w = wob * Math.sin(t * 45);
  const top = dr.y + w * 0.06 * s;
  const bottom = top + shellH;
  // legs
  g.strokeStyle = '#c9c9d6';
  g.lineWidth = Math.max(4, 0.07 * s);
  g.lineCap = 'round';
  for (const lx of [-0.75, 0, 0.75]) line(g, dr.x + lx * rx, bottom, dr.x + lx * rx * 1.25, floor);
  // shell
  const shell = g.createLinearGradient(dr.x - rx, 0, dr.x + rx, 0);
  shell.addColorStop(0, dr.dark);
  shell.addColorStop(0.3, dr.shell);
  shell.addColorStop(0.45, '#ffffff');
  shell.addColorStop(0.55, dr.shell);
  shell.addColorStop(1, dr.dark);
  g.fillStyle = shell;
  g.beginPath();
  g.moveTo(dr.x - rx, top);
  g.lineTo(dr.x - rx, bottom);
  g.ellipse(dr.x, bottom, rx, ry, 0, Math.PI, 0, true);
  g.lineTo(dr.x + rx, top);
  g.closePath();
  g.fill();
  g.lineWidth = 6;
  g.strokeStyle = '#2a0a33';
  g.stroke();
  // lugs
  g.fillStyle = '#e8e8f2';
  for (const lx of [-0.62, -0.2, 0.2, 0.62]) {
    roundRect(g, dr.x + lx * rx - 0.05 * s, top + 0.22 * s, 0.1 * s, 0.34 * s + Math.abs(lx) * 0.05 * s, 0.04 * s);
    g.fill();
  }
  // bottom rim
  g.lineWidth = Math.max(5, 0.08 * s);
  g.strokeStyle = '#d8d8e6';
  g.beginPath();
  g.ellipse(dr.x, bottom, rx, ry, 0, 0, Math.PI);
  g.stroke();
  // skin (wobbles when hit)
  const sy = ry * (1 + 0.25 * w);
  const skin = g.createRadialGradient(dr.x - rx * 0.3, top - sy * 0.3, 2, dr.x, top, rx);
  skin.addColorStop(0, '#ffffff');
  skin.addColorStop(1, '#f1e4c8');
  g.fillStyle = skin;
  g.beginPath();
  g.ellipse(dr.x, top, rx * (1 - 0.04 * w), sy, 0, 0, Math.PI * 2);
  g.fill();
  g.lineWidth = Math.max(6, 0.09 * s);
  g.strokeStyle = '#d8d8e6';
  g.stroke();
  g.lineWidth = 3;
  g.strokeStyle = '#2a0a33';
  g.beginPath();
  g.ellipse(dr.x, top, rx + 3, sy + 3, 0, 0, Math.PI * 2);
  g.stroke();
  if (wob > 0) {
    g.save();
    g.globalAlpha = wob;
    g.strokeStyle = dr.color;
    g.lineWidth = 6;
    g.beginPath();
    g.ellipse(dr.x, top, rx * (1 + (1 - wob) * 0.8), sy * (1 + (1 - wob) * 0.8), 0, 0, Math.PI * 2);
    g.stroke();
    g.restore();
  }
}

/** A shiny golden cymbal on a stand; it tilts and rings when hit. */
function cymbal(g, dr, s, floor, wob, t) {
  const rx = 0.78 * s;
  const ry = 0.24 * s;
  // stand + tripod
  g.strokeStyle = '#b8b8c8';
  g.lineCap = 'round';
  g.lineWidth = Math.max(4, 0.07 * s);
  line(g, dr.x, dr.y, dr.x, floor - 0.35 * s);
  for (const lx of [-0.45, 0, 0.45]) line(g, dr.x, floor - 0.45 * s, dr.x + lx * s, floor);
  g.save();
  g.translate(dr.x, dr.y);
  g.rotate((dr.dx < 0 ? -1 : 1) * 0.12 + wob * 0.35 * Math.sin(t * 30));
  const metal = g.createLinearGradient(-rx, -ry, rx, ry);
  metal.addColorStop(0, '#b77a00');
  metal.addColorStop(0.35, '#ffe27a');
  metal.addColorStop(0.5, '#fffbe0');
  metal.addColorStop(0.65, '#ffd84a');
  metal.addColorStop(1, '#a06a00');
  g.fillStyle = metal;
  g.beginPath();
  g.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  g.fill();
  g.lineWidth = 5;
  g.strokeStyle = '#7a4a00';
  g.stroke();
  g.lineWidth = 2;
  g.strokeStyle = 'rgba(122,74,0,0.45)';
  for (const k of [0.4, 0.7]) {
    g.beginPath();
    g.ellipse(0, 0, rx * k, ry * k, 0, 0, Math.PI * 2);
    g.stroke();
  }
  // the bell in the middle
  g.fillStyle = '#ffe9a0';
  g.beginPath();
  g.ellipse(0, -ry * 0.25, rx * 0.2, ry * 0.55, 0, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#7a4a00';
  g.lineWidth = 3;
  g.stroke();
  g.restore();
  // a twinkle that pulses
  const tw = 0.5 + 0.5 * Math.sin(t * 4 + dr.x);
  g.save();
  g.globalAlpha = 0.5 + 0.5 * Math.max(tw, wob);
  g.fillStyle = '#ffffff';
  drawStar(g, dr.x - rx * 0.35, dr.y - ry * 0.4, 0.13 * s * (1 + wob), '#ffffff');
  g.restore();
  if (wob > 0) {
    g.save();
    g.globalAlpha = wob;
    g.strokeStyle = dr.color;
    g.lineWidth = 6;
    for (const k of [1.1, 1.4]) {
      g.beginPath();
      g.ellipse(dr.x, dr.y, rx * (k + (1 - wob) * 0.6), ry * (k + (1 - wob) * 1.5), 0, 0, Math.PI * 2);
      g.stroke();
    }
    g.restore();
  }
}
