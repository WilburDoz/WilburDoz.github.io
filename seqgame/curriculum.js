// Which trial comes next. Pure logic: no drawing, no timers.
//   const cur = new Curriculum(CONFIG, { startLevel: 1, seed: 123, bind: false });
//   const u = cur.next();          // the next unit to show (null once the last level is over)
//   cur.report(u, ok, failedSeg);  // ok = completed; failedSeg = index of the segment that failed
//
// A unit is { segments: [...], level, phase, structure, size, repeat }. Each segment is one cued sequence
//   { type: 'cued',  role, level, phase, structure, A, B, target: [k, k, k] }
// or one pair trial
//   { type: 'probe', role: 'pair', level, phase, structure, pair: [k1, k2], answers: [[...], ...] }
// Separate version (bind false): every unit has one segment, and each gets its own reward screen.
// Bound version (bind true): a block's cued examples and its pair trial come as one unit, rewarded once at the end.
//
// Structure levels run in blocks: `size` cued examples, then a pair trial.
//   replay   every example is the same sequence and the pair is its two keys (114, 114, 114, then 1&4)
//   transfer every example is on new keys, and the pair is on keys chosen against the last example
// size starts at phase.start, drops by one after each pair passed (not below 1) and rises by one after each
// pair missed (not above phase.max). A missed pair gets phase.remedial extra cued examples, then the same pair.
// role: 'train' (levels 1-2), 'example', 'remedial' (cued), 'pair'.

(function (root) {
  'use strict';

  function mulberry32(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // structure 'AAB' with A = 2, B = 0  ->  [2, 2, 0]
  function fill(structure, A, B) {
    return structure.split('').map(c => (c === 'A' ? A : B));
  }
  const sameSet = (p, q) => !!(p && q && p.includes(q[0]) && p.includes(q[1]));
  const shares = (p, q) => !!(p && q && (p.includes(q[0]) || p.includes(q[1])));

  class Curriculum {
    constructor(cfg, opts = {}) {
      this.cfg = cfg;
      this.n = cfg.nKeys;
      this.bind = !!opts.bind;
      this.seed = opts.seed != null ? opts.seed : Math.floor(Math.random() * 2 ** 31);
      this.rand = mulberry32(this.seed);
      this.done = false;
      this.enterLevel(opts.startLevel || 1);
    }

    randInt(n) { return Math.floor(this.rand() * n); }
    choice(a) { return a[this.randInt(a.length)]; }

    // a random ordered pair of different keys [A, B] meeting `hard`, and `soft` too when possible
    pick(hard = () => true, soft = () => true) {
      const all = [];
      for (let a = 0; a < this.n; a++) for (let b = 0; b < this.n; b++) if (a !== b) all.push([a, b]);
      let c = all.filter(p => hard(p) && soft(p));
      if (!c.length) c = all.filter(hard);
      if (!c.length) c = all;
      return this.choice(c);
    }

    // ---- levels and phases ----
    enterLevel(id) {
      const L = this.cfg.levels.find(l => l.id === id);
      this.pending = null;
      this.plan = null;
      this.level = id;
      if (!L) { this.done = true; this.phase = 'end'; return; }
      this.L = L;
      this.streak = 0;
      this.blocksDone = 0;
      this.lastExample = null;     // keys of the last cued example shown
      this.lastInstance = null;    // replay: the sequence of the current block
      this.S = L.kind === 'structure' ? this.choice(L.structures) : (L.structure || null);
      if (L.kind === 'cued_random') { this.P = null; this.phaseIdx = -1; this.phase = 'train'; this.size = null; return; }
      this.enterPhase(0);
    }

    enterPhase(i) {
      this.phaseIdx = i;
      this.P = this.L.phases[i];
      this.phase = this.P.type;
      this.size = this.P.start;
      this.streak = 0;
      this.fails = 0;
      this.retryPair = null;
      this.plan = null;
    }

    nextPhase() {
      if (this.phaseIdx + 1 < this.L.phases.length) this.enterPhase(this.phaseIdx + 1);
      else this.enterLevel(this.level + 1);
    }

    newBlock() {
      if (this.L.switchEachBlock && this.L.structures.length > 1) {
        this.S = this.choice(this.L.structures.filter(s => s !== this.S));
      }
      this.retryPair = null;
      this.fails = 0;
      this.plan = null;
    }

    // ---- planning a block: a list of items, made into concrete trials when shown ----
    blockPlan() {
      const items = [];
      if (this.P.type === 'replay') {
        const inst = this.pick(undefined, p => !sameSet(p, this.lastInstance));
        this.lastInstance = inst;
        for (let i = 0; i < this.size; i++) items.push({ kind: 'cued', role: 'example', inst });
        items.push({ kind: 'probe', pair: inst });
      } else {
        for (let i = 0; i < this.size; i++) items.push({ kind: 'cued', role: 'example' });
        items.push({ kind: 'probe' });
      }
      return items;
    }

    remedialPlan() {
      const items = [];
      const inst = this.P.type === 'replay' ? this.lastInstance : null;
      for (let i = 0; i < this.P.remedial; i++) items.push({ kind: 'cued', role: 'remedial', inst });
      items.push({ kind: 'probe', pair: this.retryPair });
      return items;
    }

    // the pair a probe may use, judged against the example just before it
    pairOk(p, example) {
      return this.P.pairAvoid === 'both' ? !shares(p, example) : !sameSet(p, example);
    }

    concretize(item, nextItem) {
      const base = { level: this.level, phase: this.phase, structure: this.S };
      if (item.kind === 'probe') {
        const pair = (item.pair || this.pick(p => this.pairOk(p, this.lastExample))).slice().sort((x, y) => x - y);
        const [lo, hi] = pair;
        const answers = this.cfg.probeScoring === 'leftIsA'
          ? [fill(this.S, lo, hi)]
          : [fill(this.S, lo, hi), fill(this.S, hi, lo)];
        return Object.assign(base, { type: 'probe', role: 'pair', pair, answers });
      }
      let inst = item.inst;
      if (!inst) {
        // transfer example: never the pair waiting to be retried, never one that gives away the fixed pair
        // coming next, and (when possible) on different keys from the example before it
        const fixed = nextItem && nextItem.kind === 'probe' ? nextItem.pair : null;
        inst = this.pick(
          p => !sameSet(p, this.retryPair) && !(fixed && !this.pairOk(fixed, p)),
          p => !sameSet(p, this.lastExample));
      }
      this.lastExample = inst;
      const [A, B] = inst;
      return Object.assign(base, { type: 'cued', role: item.role, A, B, target: fill(this.S, A, B) });
    }

    randomCued() {
      const L = this.L;
      const base = { type: 'cued', role: 'train', level: this.level, phase: this.phase, structure: this.S };
      if (L.structure) {
        const [A, B] = this.pick();
        return Object.assign(base, { A, B, target: fill(L.structure, A, B) });
      }
      if (L.pool === 'two') {
        const keys = this.pick();
        return Object.assign(base, { target: Array.from({ length: L.length }, () => this.choice(keys)) });
      }
      return Object.assign(base, { target: Array.from({ length: L.length }, () => this.randInt(this.n)) });
    }

    unit(segments) {
      return { segments, level: this.level, phase: this.phase, structure: this.S, size: this.size, repeat: 0 };
    }

    // ---- making units ----
    next() {
      if (this.done) return null;
      if (this.pending) return Object.assign({}, this.pending, { repeat: this.pending.repeat + 1 });
      if (this.L.kind === 'cued_random') return this.unit([this.randomCued()]);
      if (!this.plan) this.plan = this.blockPlan();
      if (this.bind) return this.unit(this.plan.map((it, i) => this.concretize(it, this.plan[i + 1])));
      return this.unit([this.concretize(this.plan[0], this.plan[1])]);
    }

    // ---- outcomes ----
    report(u, ok, failedSeg) {
      const L = this.L;
      if (!ok && u.segments[failedSeg].type === 'cued') {   // timed out on a cued sequence: same unit again, a few times
        this.pending = u.repeat < this.cfg.maxRepeats ? u : null;
        this.streak = L.kind === 'cued_random' ? 0 : this.streak;
        return;
      }
      this.pending = null;

      if (L.kind === 'cued_random') {
        this.streak += 1;
        if (this.streak >= L.criterion) this.enterLevel(this.level + 1);
        return;
      }

      if (u.segments[u.segments.length - 1].type === 'cued') {   // separate version: one example done
        this.plan.shift();
        return;
      }

      // the unit ended with its pair trial
      const P = this.P;
      if (ok) {
        this.streak += 1;
        this.blocksDone += 1;
        this.size = Math.max(1, this.size - 1);
        if (P.criterion && this.streak >= P.criterion) return this.nextPhase();
        if (L.nBlocks && this.blocksDone >= L.nBlocks) return this.enterLevel(this.level + 1);
        this.newBlock();
        return;
      }
      this.streak = 0;
      this.fails += 1;
      this.size = Math.min(P.max, this.size + 1);
      if (P.maxRetries != null && this.fails > P.maxRetries) {    // give up on this pair
        this.blocksDone += 1;
        if (L.nBlocks && this.blocksDone >= L.nBlocks) return this.enterLevel(this.level + 1);
        this.newBlock();
        return;
      }
      this.retryPair = u.segments[u.segments.length - 1].pair;
      this.plan = this.remedialPlan();
    }

    skipLevel() { this.enterLevel(this.level + 1); }

    snapshot() {
      const remedialLeft = this.plan ? this.plan.filter(it => it.role === 'remedial').length : 0;
      return {
        level: this.level, phase: this.phase, structure: this.S, done: this.done, size: this.size,
        streak: this.streak, blocksDone: this.blocksDone, remedialLeft, L: this.L, P: this.P,
      };
    }
  }

  root.Curriculum = Curriculum;
  root.fillStructure = fill;
})(typeof window !== 'undefined' ? window : globalThis);
