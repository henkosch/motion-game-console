import { tr } from '../i18n.js';
// Goal Keeper: the kids are goalkeepers in front of a big goal, with a cheering crowd behind. A cartoon
// striker far away on the pitch kicks footballs at them, one keeper at a time (round-robin). From the kick, a
// pulsing ring in the keeper's colour shows where the ball will arrive: high up (reach up), out wide (reach
// out or step), down low by the knees (squat down to it) or straight at the body. A hand on the ball as it
// arrives is a SAVE (golden balls are worth 3); otherwise the net bulges and the crowd goes "Ooooh!".
// Half-way through the striker starts kicking double shots (two balls at once) and banana shots that curve.
// In the final rush the shots come faster and there are more double shots.
import { rand, pick, clamp, handTouch, bodyTouch, warning, sky } from './kit.js';

const EMOJI = '"Apple Color Emoji","Segoe UI Emoji",sans-serif';
const FONT = '"Arial Rounded MT Bold","Trebuchet MS",sans-serif';
const INK = '#1b1b3a';
const Z0 = 4; // how far away (in "ball sizes") the ball starts: it grows 4x on its way in
const TWIST_AT = 0.5; // round progress where double and banana shots start
const DOUBLE_GAP = 0.45; // s between the two balls of a double shot
const GRACE = 0.1; // s a glove may still arrive after the ball does
const MOVE = { high: 'reach', wide: 'sidestep', low: 'squat', straight: 'reach' };
const SAVE_WORDS = ['SAVE!', 'GREAT SAVE!', 'SUPER SAVE!', 'WHAT A SAVE!'];
const SKIN = ['#f9d3b4', '#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac'];
const SHIRTS = ['#ff5d73', '#ffd23f', '#3fb6ff', '#5ee08a', '#ff9f43', '#b37bff', '#ffffff', '#e63946'];

export default {
  id: 'goal-keeper',
  title: 'Goal Keeper',
  icon: '🧤',
  color: '#3cb043',
  moves: ['reach', 'sidestep', 'squat'],
  howto: ['You are the goalie!', 'Watch for the ring in your colour...', 'and put your hand there to stop the ball!'],
  layout: 'shared',
  hearts: 0,
  stars: [25, 50, 68],

  create(ctx) {
    const { W, H, rng } = ctx;
    const floor = ctx.floorY;
    const HZ = Math.round(H * 0.4); // the far edge of the pitch, where the striker plays
    /** @type {any[]} */
    const balls = [];
    const ripples = []; // net bulges where goals went in: {x, y, at}
    const base = new Map(); // n -> standing shoulder / hip height, so targets don't sink while a kid squats
    const colors = new Map(); // n -> colour (kept after a player leaves, for balls still flying)
    const striker = { x: W * 0.3, tx: W * 0.3, kickAt: -9, face: 1 };
    let nextIn = 2.2;
    let lastN = 0;
    let twistSaid = false;
    let rushSaid = false;
    let joy = 0; // the crowd's cheering (0..1)
    let ooh = 0; // the crowd's tr('Ooooh!') (0..1)

    const clouds = Array.from({ length: 5 }, (_, i) => ({ x: i * 420 + rand(rng, 0, 200), y: rand(rng, 30, 110), s: rand(rng, 0.7, 1.2) }));
    const fans = [];
    for (let row = 0; row < 4; row++) {
      const y = 208 + row * 44;
      for (let x = 30 + (row % 2) * 21; x < W; x += 42) {
        fans.push({ x: x + rand(rng, -5, 5), y, skin: pick(rng, SKIN), shirt: pick(rng, SHIRTS), ph: rand(rng, 0, 6.3), flag: rng() < 0.05, hair: rng() < 0.5 });
      }
    }
    const boards = [tr('GOAL!'), '⚽', tr('SAVE!'), '🧤', tr('SUPER!'), '⭐', tr('GO GO!'), '🏆'];
    const boardCols = ['#ff5d73', '#3fb6ff', '#ffd23f', '#b37bff', '#ff9f43', '#5ee08a', '#e63946', '#00b4d8'];

    const active = (players) => players.filter((p) => p.state === 'active');
    const flying = (n) => balls.filter((b) => b.state === 'fly' && b.n === n);
    const second = () => ctx.progress() >= TWIST_AT;

    /** The ball's flight at time t: perspective (small and slow far away, big and fast up close). */
    function flight(b, t) {
      const u = clamp((t - b.born) / b.T, 0, 1);
      const z = Z0 - (Z0 - 1) * u;
      const k = (1 / z - 1 / Z0) / (1 - 1 / Z0);
      const x = b.sx + (b.tx - b.sx) * k + b.curve * Math.sin(Math.PI * k);
      const y = b.sy + (b.ty - b.sy) * k - b.arc * Math.sin(Math.PI * k);
      return { u, k, x, y, r: b.R / z };
    }

    /** Where a shot of this kind at player p arrives (around their standing body). */
    function target(p, kind, side) {
      const st = base.get(p.n) ?? { shY: p.sh.y, hipY: p.hip.y };
      const s = p.s;
      let x;
      let y;
      if (kind === 'high') {
        x = p.sh.x + side * rand(rng, 0.9, 1.25) * s;
        y = st.shY - rand(rng, 1.1, 1.3) * s;
      } else if (kind === 'wide') {
        x = p.sh.x + side * rand(rng, 1.65, 2.0) * s;
        y = st.shY + rand(rng, -0.25, 0.2) * s;
      } else if (kind === 'low') {
        x = p.hip.x + side * rand(rng, 1.0, 1.35) * s;
        y = st.hipY + rand(rng, 1.05, 1.2) * s;
      } else {
        x = p.sh.x + rand(rng, -0.15, 0.15) * s;
        y = (st.shY + st.hipY) / 2 - 0.2 * s;
      }
      return { x: clamp(x, 130, W - 130), y: clamp(y, 160, floor) };
    }

    function launch(p, kind, side, T, gold, curve) {
      const tg = target(p, kind, side);
      balls.push({
        n: p.n, kind, tx: tg.x, ty: tg.y, sx: striker.x + 22 * striker.face, sy: HZ + 62,
        R: clamp(0.65 * p.s, 46, 74), s: p.s, footY: (base.get(p.n)?.hipY ?? p.hip.y) + 2.2 * p.s,
        born: ctx.t(), T, gold, curve, arc: rand(rng, 40, 110), state: 'fly', rot: rand(rng, 0, 6), spin: rand(rng, 5, 9) * (rng() < 0.5 ? -1 : 1),
        x: striker.x, y: HZ + 62, r: 10, at: 0, vx: 0, vy: 0,
      });
    }

    function shoot(p) {
      const t = ctx.t();
      const T = clamp(1.6 - 0.3 * ctx.level(), 0.9, 1.5); // ~1.3 s warning, shorter as it gets harder
      const goldOdds = ctx.rush() ? 0.18 : 0.12;
      const dbl = second() && rng() < (ctx.rush() ? 0.5 : 0.33);
      if (dbl) {
        const side = rng() < 0.5 ? -1 : 1;
        const k1 = pick(rng, ['high', 'wide', 'low']);
        const k2 = pick(rng, ['high', 'wide', 'low']);
        launch(p, k1, side, T, rng() < goldOdds, 0);
        launch(p, k2, -side, T + DOUBLE_GAP, rng() < goldOdds, 0);
        ctx.fx.pop(tr('Double shot!'), p.head.x, p.head.y - 1.6 * p.s, '#ffd23f');
      } else {
        const roll = rng();
        const kind = roll < 0.1 ? 'straight' : roll < 0.37 ? 'high' : roll < 0.64 ? 'wide' : 'low';
        const side = rng() < 0.5 ? -1 : 1;
        const banana = second() && kind !== 'straight' && rng() < 0.35;
        launch(p, kind, side, T, rng() < goldOdds, banana ? side * rand(rng, 160, 260) : 0);
        if (banana) ctx.fx.pop(tr('Banana shot!'), p.head.x, p.head.y - 1.6 * p.s, '#fff27a');
      }
      ctx.sfx.kick();
      striker.kickAt = t;
    }

    /** The next keeper in turn who has no ball coming at them. */
    function nextKeeper(live) {
      const free = live.filter((p) => !flying(p.n).length).sort((a, b) => a.n - b.n);
      if (!free.length) return null;
      return free.find((p) => p.n > lastN) ?? free[0];
    }

    /** The striker jogs to a spot well away from whoever is next, so the ball comes in from the side. */
    function planRun(live) {
      const after = live.filter((p) => p.n !== lastN).sort((a, b) => a.n - b.n);
      const p = after.find((q) => q.n > lastN) ?? after[0] ?? live[0];
      const px = p ? p.hip.x : W / 2;
      const left = px - rand(rng, 420, 700);
      const right = px + rand(rng, 420, 700);
      const ok = (x) => x > 240 && x < W - 240;
      const near = Math.abs(left - striker.x) < Math.abs(right - striker.x) ? left : right; // the shorter jog
      striker.tx = ok(left) && ok(right) ? (rng() < 0.75 ? near : near === left ? right : left) : ok(left) ? left : ok(right) ? right : px < W / 2 ? W - 260 : 260;
    }

    function save(b, p, h) {
      const t = ctx.t();
      const pts = b.gold ? 3 : 1;
      ctx.report.score(p.n, pts, b.x, b.y - b.r - 30, b.gold ? tr('GOLDEN SAVE! +3') : tr(pick(rng, SAVE_WORDS)));
      ctx.fx.burst(b.x, b.y, b.gold ? '#ffd23f' : '#ffffff', b.gold ? 26 : 14);
      if (b.gold) {
        ctx.sfx.gold();
        ctx.sfx.cheer();
      } else ctx.sfx.boing();
      joy = 1;
      const away = (h ? h.x : b.x) >= p.sh.x ? 1 : -1;
      b.state = 'saved';
      b.at = t;
      b.vx = away * rand(rng, 500, 850);
      b.vy = -rand(rng, 650, 950);
      b.spin *= 2.5;
    }

    function goal(b, p) {
      const t = ctx.t();
      b.state = 'goal';
      b.at = t;
      b.x = b.tx;
      b.y = b.ty;
      ripples.push({ x: b.tx, y: b.ty, at: t });
      if (p && p.state === 'active') ctx.report.miss(p.n, MOVE[b.kind], b.tx, b.ty - b.R - 40, tr('GOAL!'));
      ctx.sfx.whistle();
      ctx.fx.pop(tr('Ooooh!'), clamp(b.tx, 300, W - 300), 250, '#ffffff');
      ooh = 1;
    }

    /** A point of the net, pushed about by the bulges of recent goals. */
    function netPt(x, y, t) {
      let ox = 0;
      let oy = 0;
      for (const r of ripples) {
        const age = t - r.at;
        const dx = x - r.x;
        const dy = y - r.y;
        const d = Math.hypot(dx, dy) || 1;
        const a = 46 * Math.max(0, 1 - age / 1.3) * Math.exp(-((d / 230) ** 2)) * Math.cos(age * 13 - d * 0.02);
        ox += (dx / d) * a;
        oy += (dy / d) * a + Math.abs(a) * 0.3;
      }
      return [x + ox, y + oy];
    }

    return {
      update(dt, players) {
        const t = ctx.t();
        const level = ctx.level();
        const live = active(players);
        for (const p of players) {
          colors.set(p.n, p.color);
          if (p.state !== 'active' || p.ducking || p.airborne) continue;
          const st = base.get(p.n);
          if (!st) base.set(p.n, { shY: p.sh.y, hipY: p.hip.y });
          else {
            const k = Math.min(1, dt * 3);
            st.shY += (p.sh.y - st.shY) * k;
            st.hipY += (p.hip.y - st.hipY) * k;
          }
        }
        if (second() && !twistSaid) {
          twistSaid = true;
          ctx.sfx.whoosh();
          ctx.fx.pop(tr('Double shots!'), W / 2, H * 0.3, '#ffd23f');
        }
        if (ctx.rush() && !rushSaid) {
          rushSaid = true;
          ctx.sfx.drum(3);
          ctx.fx.pop(tr('Super shots!'), W / 2, H * 0.36, '#fff27a');
        }

        // the striker jogs about between kicks
        const dx = t - striker.kickAt > 0.4 ? striker.tx - striker.x : 0; // finish the kick, then jog
        striker.x += clamp(dx, -650 * dt, 650 * dt);
        if (Math.abs(dx) > 2) striker.face = dx > 0 ? 1 : -1;

        // kicks: one keeper at a time, in turn
        nextIn -= dt;
        if (nextIn <= 0) {
          const p = nextKeeper(live);
          if (!p) nextIn = 0.25;
          else {
            lastN = p.n;
            shoot(p);
            const per = 1 + 0.8 * (live.length - 1);
            nextIn = Math.max(0.6, (rand(rng, 2.1, 2.8) / Math.min(1.9, level)) * (ctx.rush() ? 0.8 : 1) / per);
            planRun(live);
          }
        }

        for (const b of balls) {
          if (b.state === 'fly') {
            const f = flight(b, t);
            b.x = f.x;
            b.y = f.y;
            b.r = f.r;
            b.rot += b.spin * dt * (0.4 + f.k);
            const p = players.find((q) => q.n === b.n);
            const late = t - b.born - b.T; // a moment of grace after it arrives, for late gloves
            if (p && p.state === 'active' && f.k > 0.75) {
              // a glove in the ring as the ball gets there (generous: kids are small and tracking is noisy).
              // It's tested at the ring, not along the ball's path, so hands hanging down don't save low shots
              // by luck as the ball comes down past them.
              const h = handTouch(p, b.tx, b.ty, b.R * (late >= 0 ? 1 : 0.9) + (late >= 0 ? 0.3 : 0.25) * p.s);
              const body = b.kind === 'straight' && bodyTouch(p, b.tx, b.ty, b.R * 0.8);
              if (h || body) {
                save(b, p, h);
                continue;
              }
            }
            if (late >= GRACE) goal(b, p);
          } else if (b.state === 'saved') {
            b.vy += 1700 * dt;
            b.x += b.vx * dt;
            b.y += b.vy * dt;
            b.rot += b.spin * dt;
          } else {
            b.rot += b.spin * 0.3 * dt;
          }
        }
        for (let i = balls.length - 1; i >= 0; i--) if (balls[i].state !== 'fly' && t - balls[i].at > 1.1) balls.splice(i, 1);
        for (let i = ripples.length - 1; i >= 0; i--) if (t - ripples[i].at > 1.3) ripples.splice(i, 1);
        joy = Math.max(0, joy - dt * 0.9);
        ooh = Math.max(0, ooh - dt * 0.8);
        for (const c of clouds) c.x = ((c.x + 12 * c.s * dt + 300) % (W + 600)) - 300;
      },

      drawBack(g) {
        const t = ctx.t();
        sky(g, W, H, '#5ec2ff', '#c8efff');
        // a happy sun and puffy clouds
        g.save();
        g.translate(W * 0.5, 70);
        g.rotate(t * 0.2);
        g.fillStyle = 'rgba(255, 230, 120, 0.55)';
        for (let i = 0; i < 12; i++) {
          g.rotate(Math.PI / 6);
          g.beginPath();
          g.moveTo(-14, 70);
          g.lineTo(14, 70);
          g.lineTo(0, 120);
          g.fill();
        }
        g.restore();
        g.fillStyle = '#ffe066';
        g.beginPath();
        g.arc(W * 0.5, 70, 58, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = 'rgba(255,255,255,0.95)';
        for (const c of clouds) {
          for (const [ox, oy, r] of [[-60, 10, 38], [-20, -10, 50], [30, 0, 44], [70, 14, 32]]) {
            g.beginPath();
            g.arc(c.x + ox * c.s, c.y + oy * c.s, r * c.s, 0, Math.PI * 2);
            g.fill();
          }
        }

        // floodlights on tall towers
        for (const fx of [130, W - 130]) {
          g.fillStyle = '#5a6788';
          g.fillRect(fx - 9, 40, 18, 140);
          g.fillStyle = '#2d3a5e';
          g.fillRect(fx - 62, 10, 124, 52);
          for (let i = 0; i < 4; i++) {
            for (let j = 0; j < 2; j++) {
              g.fillStyle = `rgba(255, 250, 200, ${0.75 + 0.25 * Math.sin(t * 3 + i + j)})`;
              g.beginPath();
              g.arc(fx - 45 + i * 30, 24 + j * 24, 10, 0, Math.PI * 2);
              g.fill();
            }
          }
        }

        // the stands and the crowd
        g.fillStyle = '#2b3a78';
        g.fillRect(0, 160, W, HZ - 160);
        g.fillStyle = '#1e2a5c';
        g.fillRect(0, 150, W, 22);
        g.fillStyle = '#ff5d73';
        for (let x = 0; x < W; x += 80) g.fillRect(x, 150, 40, 10);
        for (let row = 0; row < 4; row++) {
          g.fillStyle = row % 2 ? '#34468c' : '#3d52a0';
          g.fillRect(0, 222 + row * 44, W, 22);
        }
        const bob = 3 + 16 * joy;
        for (const f of fans) {
          const y = f.y - Math.abs(Math.sin(t * (4 + 4 * joy) + f.ph)) * bob;
          g.fillStyle = f.shirt;
          g.beginPath();
          g.ellipse(f.x, y + 26, 19, 16, 0, Math.PI, 0);
          g.fill();
          g.fillStyle = f.skin;
          g.beginPath();
          g.arc(f.x, y, 14, 0, Math.PI * 2);
          g.fill();
          if (f.hair) {
            g.fillStyle = '#5a3a1c';
            g.beginPath();
            g.arc(f.x, y - 3, 14, Math.PI, 0);
            g.fill();
          }
          if (ooh > 0.15) {
            g.fillStyle = '#3a1a10';
            g.beginPath();
            g.ellipse(f.x, y + 5, 4, 6, 0, 0, Math.PI * 2);
            g.fill();
          }
          if (f.flag) {
            const wave = Math.sin(t * 6 + f.ph) * 10;
            g.strokeStyle = '#5a3a1c';
            g.lineWidth = 4;
            g.beginPath();
            g.moveTo(f.x + 14, y + 20);
            g.lineTo(f.x + 14, y - 46);
            g.stroke();
            g.fillStyle = f.shirt === '#ffffff' ? '#ff5d73' : f.shirt;
            g.beginPath();
            g.moveTo(f.x + 14, y - 46);
            g.quadraticCurveTo(f.x + 40, y - 46 + wave, f.x + 62, y - 36);
            g.lineTo(f.x + 14, y - 22);
            g.fill();
          }
        }
        // advertising boards
        const bw = W / boards.length;
        g.font = `900 34px ${FONT.replace('sans-serif', EMOJI)}`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        boards.forEach((label, i) => {
          g.fillStyle = boardCols[i % boardCols.length];
          g.fillRect(i * bw, HZ - 48, bw, 48);
          g.fillStyle = '#ffffff';
          g.fillText(label, i * bw + bw / 2, HZ - 23);
        });
        g.fillStyle = INK;
        g.fillRect(0, HZ - 6, W, 6);

        // the pitch: mowed stripes in perspective, and white lines
        const N = 12;
        for (let i = 0; i < N; i++) {
          const y0 = HZ + (H - HZ) * (i / N) ** 1.5;
          const y1 = HZ + (H - HZ) * ((i + 1) / N) ** 1.5;
          g.fillStyle = i % 2 ? '#46b94e' : '#56c95a';
          g.fillRect(0, y0, W, y1 - y0 + 1);
        }
        g.strokeStyle = 'rgba(255,255,255,0.9)';
        g.lineWidth = 6;
        g.lineCap = 'round';
        const boxY = HZ + 150;
        g.beginPath();
        g.moveTo(W / 2 - 980, H);
        g.lineTo(W / 2 - 560, boxY);
        g.lineTo(W / 2 + 560, boxY);
        g.lineTo(W / 2 + 980, H);
        g.stroke();
        g.beginPath();
        g.ellipse(W / 2, boxY, 190, 34, 0, Math.PI, 0);
        g.stroke();
        g.lineWidth = 4;
        g.beginPath();
        g.moveTo(0, HZ + 30);
        g.lineTo(W, HZ + 30);
        g.stroke();
        g.fillStyle = '#ffffff';
        g.beginPath();
        g.ellipse(W / 2, HZ + 100, 12, 5, 0, 0, Math.PI * 2);
        g.fill();

        // the striker, far away on the pitch
        const kickAge = t - striker.kickAt;
        const wind = nextIn < 0.3 ? 1 - nextIn / 0.3 : 0;
        let leg = 0;
        if (kickAge < 0.35) leg = 0.75 - 2.0 * Math.min(1, kickAge / 0.12) + 1.25 * Math.max(0, (kickAge - 0.12) / 0.23);
        else if (wind > 0) leg = 0.75 * wind;
        const running = kickAge > 0.4 && Math.abs(striker.tx - striker.x) > 2;
        drawStriker(g, striker.x, HZ + 72, t, leg * striker.face, running);

        // the net, seen through: it bulges where a goal goes in
        g.strokeStyle = 'rgba(255,255,255,0.24)';
        g.lineWidth = 3;
        const nx0 = 96;
        const nx1 = W - 96;
        const ny0 = 146;
        const ny1 = floor + 30;
        const step = 56;
        const bend = ripples.length > 0;
        for (let x = nx0; x <= nx1; x += step) {
          g.beginPath();
          for (let y = ny0; y <= ny1; y += bend ? step / 2 : ny1 - ny0) {
            const [px, py] = bend ? netPt(x, y, t) : [x, y];
            if (y === ny0) g.moveTo(px, py);
            else g.lineTo(px, py);
          }
          g.stroke();
        }
        for (let y = ny0; y <= ny1; y += step) {
          g.beginPath();
          for (let x = nx0; x <= nx1; x += bend ? step / 2 : nx1 - nx0) {
            const [px, py] = bend ? netPt(x, y, t) : [x, y];
            if (x === nx0) g.moveTo(px, py);
            else g.lineTo(px, py);
          }
          g.stroke();
        }

        // the goal line and the goal frame
        g.fillStyle = 'rgba(255,255,255,0.95)';
        g.fillRect(0, floor + 26, W, 10);
        for (const [x, y, w, h] of [[56, 108, 44, H], [W - 100, 108, 44, H], [56, 108, W - 112, 44]]) {
          g.fillStyle = '#ffffff';
          g.fillRect(x, y, w, h);
          g.lineWidth = 6;
          g.strokeStyle = INK;
          g.strokeRect(x, y, w, h);
        }
        g.fillStyle = 'rgba(160, 180, 210, 0.6)';
        g.fillRect(84, 114, 10, H);
        g.fillRect(W - 72, 114, 10, H);
        g.fillRect(62, 140, W - 124, 8);

        // shadows of the balls on the grass, and balls that went in, sliding down the net
        for (const b of balls) {
          if (b.state === 'fly') {
            const f = flight(b, t);
            const gy = HZ + 70 + (b.footY - HZ - 70) * f.k;
            g.fillStyle = `rgba(20, 60, 20, ${0.15 + 0.2 * f.k})`;
            g.beginPath();
            g.ellipse(b.x, gy, b.r * 1.1, b.r * 0.3, 0, 0, Math.PI * 2);
            g.fill();
          } else if (b.state === 'goal') {
            const age = t - b.at;
            g.save();
            g.globalAlpha = Math.max(0, 1 - age / 1.1);
            drawBall(g, b.x, b.y + 160 * age * age, b.R * (1 - 0.2 * Math.min(1, age * 3)), b.rot, b.gold, t);
            g.restore();
          }
        }
      },

      drawFront(g, players) {
        const t = ctx.t();
        // goalie gloves on everyone's hands
        g.save();
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        for (const p of players) {
          for (const h of p.hands) {
            if (!h.seen) continue;
            g.save();
            g.translate(h.x, h.y);
            if (h.side === 'L') g.scale(-1, 1);
            g.font = `${Math.round(Math.max(48, h.r * 2.6))}px ${EMOJI}`;
            g.fillText('🧤', 0, 0);
            g.restore();
          }
        }
        g.restore();

        // where each ball will arrive: a pulsing ring in the keeper's colour, closing in as the ball comes
        for (const b of balls) {
          if (b.state !== 'fly') continue;
          const f = flight(b, t);
          const col = colors.get(b.n) ?? '#ffffff';
          const rr = b.R * 1.1 * (1 + 0.08 * Math.sin(t * 14));
          g.save();
          g.globalAlpha = 0.3 + 0.1 * Math.sin(t * 14);
          g.fillStyle = col;
          g.beginPath();
          g.arc(b.tx, b.ty, rr, 0, Math.PI * 2);
          g.fill();
          g.globalAlpha = 1;
          g.lineWidth = 16;
          g.strokeStyle = '#ffffff';
          g.stroke();
          g.lineWidth = 9;
          g.strokeStyle = col;
          g.stroke();
          // the closing ring: it meets the target ring just as the ball arrives
          g.globalAlpha = 0.45 + 0.5 * f.u;
          g.lineWidth = 7;
          g.setLineDash([18, 12]);
          g.beginPath();
          g.arc(b.tx, b.ty, rr * (1 + 1.6 * (1 - f.u)), t * 2, t * 2 + Math.PI * 2);
          g.stroke();
          g.setLineDash([]);
          g.globalAlpha = 1;
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.font = `${Math.round(rr * 0.95)}px ${EMOJI}`;
          g.fillText(b.kind === 'low' ? '🐸' : '🧤', b.tx, b.ty + 2);
          g.restore();
          if (f.u < 0.7) warning(g, b.tx, Math.max(50, b.ty - rr - 52), t, 56);
        }

        // the balls in the air (far ones first)
        const order = balls.filter((b) => b.state !== 'goal').sort((a, b) => a.r - b.r);
        for (const b of order) {
          if (b.state === 'saved') {
            const age = t - b.at;
            g.save();
            g.globalAlpha = Math.max(0, 1 - Math.max(0, age - 0.6) / 0.5);
            drawBall(g, b.x, b.y, b.R, b.rot, b.gold, t);
            g.restore();
          } else drawBall(g, b.x, b.y, Math.max(10, b.r), b.rot, b.gold, t);
        }
      },

      needs(n) {
        const next = flying(n).sort((a, b) => a.born + a.T - (b.born + b.T))[0];
        return next ? MOVE[next.kind] : 'reach';
      },

      /** Test bot: put a hand where the next ball arrives (and squat for the low ones). */
      bot(p) {
        const next = flying(p.n).sort((a, b) => a.born + a.T - (b.born + b.T))[0];
        if (!next || next.kind === 'straight') return {};
        const want = { reach: { x: next.tx, y: next.ty } };
        return next.kind === 'low' ? { ...want, duck: true } : want;
      },
    };
  },
};

/** A classic black-and-white football (or a golden one), spinning. */
function drawBall(g, x, y, r, rot, gold, t) {
  g.save();
  if (gold) {
    g.save();
    g.globalAlpha *= 0.6 + 0.4 * Math.sin(t * 9);
    g.strokeStyle = '#fff6b0';
    g.lineWidth = Math.max(3, r * 0.12);
    g.beginPath();
    g.arc(x, y, r * 1.22, 0, Math.PI * 2);
    g.stroke();
    g.restore();
  }
  const grad = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.6, gold ? '#ffd23f' : '#f4f6fa');
  grad.addColorStop(1, gold ? '#e0a100' : '#c9d2de');
  g.fillStyle = grad;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.save();
  g.clip();
  const patch = gold ? '#9a6a00' : INK;
  g.fillStyle = patch;
  g.strokeStyle = patch;
  g.lineWidth = Math.max(1.5, r * 0.06);
  pentagon(g, x, y, r * 0.36, rot);
  for (let i = 0; i < 5; i++) {
    const a = rot + (i * Math.PI * 2) / 5 - Math.PI / 2;
    const cx = x + Math.cos(a) * r * 0.95;
    const cy = y + Math.sin(a) * r * 0.95;
    pentagon(g, cx, cy, r * 0.3, a + Math.PI / 2);
    g.beginPath();
    g.moveTo(x + Math.cos(a) * r * 0.36, y + Math.sin(a) * r * 0.36);
    g.lineTo(x + Math.cos(a) * r * 0.66, y + Math.sin(a) * r * 0.66);
    g.stroke();
  }
  g.restore();
  g.lineWidth = Math.max(2.5, r * 0.08);
  g.strokeStyle = INK;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = 'rgba(255,255,255,0.7)';
  g.beginPath();
  g.ellipse(x - r * 0.4, y - r * 0.45, r * 0.2, r * 0.11, -0.7, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

function pentagon(g, x, y, r, a) {
  g.beginPath();
  for (let i = 0; i < 5; i++) {
    const b = a + (i * Math.PI * 2) / 5 - Math.PI / 2;
    if (i === 0) g.moveTo(x + Math.cos(b) * r, y + Math.sin(b) * r);
    else g.lineTo(x + Math.cos(b) * r, y + Math.sin(b) * r);
  }
  g.closePath();
  g.fill();
}

/** The cartoon striker (feet at x, y). `leg` swings the kicking leg; `running` jogs. */
function drawStriker(g, x, y, t, leg, running) {
  const skin = '#e0ac69';
  const shirt = '#e63946';
  const jog = running ? Math.sin(t * 14) * 0.45 : 0;
  g.save();
  g.translate(x, y);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  // legs: a thick outline, skin, then a yellow sock and a boot
  const legs = [
    [-12, -jog + (leg < 0 ? 0.15 : 0)],
    [12, leg !== 0 ? leg : jog],
  ];
  for (const [hx, a] of legs) {
    const ex = hx + Math.sin(a) * 62;
    const ey = -62 + Math.cos(a) * 62;
    const mx = hx + Math.sin(a) * 30;
    const my = -62 + Math.cos(a) * 30;
    g.strokeStyle = INK;
    g.lineWidth = 22;
    g.beginPath();
    g.moveTo(hx, -62);
    g.lineTo(ex, ey);
    g.stroke();
    g.strokeStyle = skin;
    g.lineWidth = 13;
    g.beginPath();
    g.moveTo(hx, -62);
    g.lineTo(mx, my);
    g.stroke();
    g.strokeStyle = '#ffd23f';
    g.beginPath();
    g.moveTo(mx, my);
    g.lineTo(ex, ey);
    g.stroke();
    g.fillStyle = INK;
    g.beginPath();
    g.ellipse(ex + Math.sign(hx) * 6, ey + 4, 14, 9, 0, 0, Math.PI * 2);
    g.fill();
  }
  // shorts and shirt
  g.fillStyle = '#ffffff';
  g.strokeStyle = INK;
  g.lineWidth = 5;
  g.beginPath();
  g.roundRect(-26, -82, 52, 28, 6);
  g.fill();
  g.stroke();
  const swing = running ? Math.sin(t * 14) * 18 : -18;
  for (const s of [-1, 1]) {
    g.strokeStyle = INK;
    g.lineWidth = 16;
    g.beginPath();
    g.moveTo(s * 26, -126);
    g.lineTo(s * 44, -88 + s * swing * 0.5);
    g.stroke();
    g.strokeStyle = skin;
    g.lineWidth = 9;
    g.stroke();
  }
  g.fillStyle = shirt;
  g.strokeStyle = INK;
  g.lineWidth = 5;
  g.beginPath();
  g.roundRect(-30, -134, 60, 58, 12);
  g.fill();
  g.stroke();
  g.fillStyle = '#ffffff';
  g.font = `900 30px ${FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('10', 0, -104);
  // head, hair and a big grin
  g.fillStyle = skin;
  g.beginPath();
  g.arc(0, -160, 26, 0, Math.PI * 2);
  g.fill();
  g.stroke();
  g.fillStyle = '#3a2412';
  g.beginPath();
  g.arc(0, -166, 26, Math.PI * 1.05, Math.PI * 1.95);
  g.fill();
  g.fillStyle = INK;
  for (const ex of [-9, 9]) {
    g.beginPath();
    g.arc(ex, -162, 3.5, 0, Math.PI * 2);
    g.fill();
  }
  g.lineWidth = 4;
  g.beginPath();
  g.arc(0, -154, 10, 0.15 * Math.PI, 0.85 * Math.PI);
  g.stroke();
  g.restore();
}
