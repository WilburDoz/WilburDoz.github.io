// Which trial comes next. Pure logic: no drawing, no timers.
//   const cur = new Curriculum(CONFIG, { startLevel: 1, seed: 123 });
//   const t = cur.next();      // trial to show (null once the last level is over)
//   cur.report(t, ok);         // ok = true if the participant completed it
//
// A trial is
//   { type: 'cued',  level, phase, role, structure, A, B, target: [k, k, k], repeat }
//   { type: 'probe', level, phase, role, structure, pair: [k1, k2], answers: [[...], ...], repeat }
// role: 'train' (levels 1-3), 'initial', 'example', 'remedial' (cued), 'gate', 'probe' (pair trials).
// repeat counts re-showings of the same cued trial after timeouts (0 = first showing).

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

  // structure 'ABA' with A = 2, B = 0  ->  [2, 0, 2]
  function fill(structure, A, B) {
    return structure.split('').map(c => (c === 'A' ? A : B));
  }

  class Curriculum {
    constructor(cfg, opts = {}) {
      this.cfg = cfg;
      this.n = cfg.nKeys;
      this.seed = opts.seed != null ? opts.seed : Math.floor(Math.random() * 2 ** 31);
      this.rand = mulberry32(this.seed);
      this.done = false;
      this.lastCued = null;
      this.enterLevel(opts.startLevel || 1);
    }

    randInt(n) { return Math.floor(this.rand() * n); }
    choice(a) { return a[this.randInt(a.length)]; }
    twoKeys() {                       // two different keys, random order
      const a = this.randInt(this.n);
      let b = this.randInt(this.n - 1);
      if (b >= a) b++;
      return [a, b];
    }

    enterLevel(id) {
      const L = this.cfg.levels.find(l => l.id === id);
      this.pending = null;
      if (!L) { this.done = true; this.level = id; this.phase = 'end'; return; }
      this.L = L;
      this.level = id;
      this.streak = 0;
      this.S = null;
      if (L.kind === 'cued_random') { this.phase = 'train'; this.S = L.structure || null; return; }
      this.S = this.choice(L.structures);
      this.initialDone = 0;
      this.remedialLeft = 0;
      this.retryPair = null;
      this.probeFails = 0;
      this.probeStreak = 0;
      this.blocksDone = 0;
      this.blockCuedLeft = 0;
      if (L.initialCued > 0) this.phase = 'initial';
      else this.afterInitial();
    }

    afterInitial() {
      if (this.L.gateProbe) { this.phase = 'gate'; this.blockCuedLeft = 0; }
      else { this.phase = 'alternate'; this.blockCuedLeft = this.L.cuedPerBlock; }
    }

    newBlock() {
      if (this.L.switchEachBlock && this.L.structures.length > 1) {
        this.S = this.choice(this.L.structures.filter(s => s !== this.S));
      }
      this.blockCuedLeft = this.L.cuedPerBlock;
      this.retryPair = null;
      this.probeFails = 0;
    }

    // ---- making trials ----
    next() {
      if (this.done) return null;
      if (this.pending) return Object.assign({}, this.pending, { repeat: this.pending.repeat + 1 });
      if (this.L.kind === 'cued_random') return this.randomCued();
      if (this.phase === 'initial') return this.structCued('initial');
      if (this.remedialLeft > 0) return this.structCued('remedial');
      if (this.blockCuedLeft > 0) return this.structCued('example');
      return this.probe();
    }

    base(type, role) {
      return { type, role, level: this.level, phase: this.phase, structure: this.S, repeat: 0 };
    }

    randomCued() {
      const L = this.L;
      let target;
      if (L.structure) {                          // a fixed structure on two random different keys
        const [A, B] = this.twoKeys();
        const t = this.base('cued', 'train');
        Object.assign(t, { A, B, target: fill(L.structure, A, B) });
        return t;
      }
      if (L.pool === 'two') {
        const keys = this.twoKeys();
        target = Array.from({ length: L.length }, () => this.choice(keys));
      } else {
        target = Array.from({ length: L.length }, () => this.randInt(this.n));
      }
      const t = this.base('cued', 'train');
      t.target = target;
      return t;
    }

    structCued(role) {
      let A, B;
      for (let i = 0; i < 100; i++) {            // a cued example never shows the pair waiting to be retried
        [A, B] = this.twoKeys();
        const r = this.retryPair;
        if (!(this.cfg.probeAvoidCuedPair && r && r.includes(A) && r.includes(B))) break;
      }
      const t = this.base('cued', role);
      Object.assign(t, { A, B, target: fill(this.S, A, B) });
      this.lastCued = [A, B];
      return t;
    }

    probe() {
      let pair = this.retryPair;
      if (!pair) {
        for (let i = 0; i < 100; i++) {
          pair = this.twoKeys().sort((x, y) => x - y);
          const c = this.lastCued;
          const same = c && pair.includes(c[0]) && pair.includes(c[1]);
          if (!(this.cfg.probeAvoidCuedPair && same)) break;
        }
      }
      const [lo, hi] = pair;
      const answers = this.cfg.probeScoring === 'leftIsA'
        ? [fill(this.S, lo, hi)]
        : [fill(this.S, lo, hi), fill(this.S, hi, lo)];
      const t = this.base('probe', this.phase === 'gate' ? 'gate' : 'probe');
      Object.assign(t, { pair: [lo, hi], answers });
      return t;
    }

    // ---- outcomes ----
    report(t, ok) {
      const L = this.L;
      if (t.type === 'cued' && !ok) {             // show the same cued trial again, a few times at most
        this.pending = t.repeat < this.cfg.maxRepeats ? t : null;
        this.streak = 0;
        return;
      }
      this.pending = null;

      if (L.kind === 'cued_random') {
        this.streak += 1;
        if (this.streak >= L.criterion) this.enterLevel(this.level + 1);
        return;
      }

      if (t.type === 'cued') {
        if (t.role === 'initial') {
          this.initialDone += 1;
          if (this.initialDone >= L.initialCued) this.afterInitial();
        } else if (t.role === 'remedial') {
          this.remedialLeft -= 1;
        } else {
          this.blockCuedLeft -= 1;
        }
        return;
      }

      // pair trial
      if (ok) {
        if (this.phase === 'gate') {
          this.phase = 'alternate';
        } else {
          this.probeStreak += 1;
          this.blocksDone += 1;
        }
        if (L.criterionProbeStreak && this.probeStreak >= L.criterionProbeStreak) return this.enterLevel(this.level + 1);
        if (L.nBlocks && this.blocksDone >= L.nBlocks) return this.enterLevel(this.level + 1);
        this.newBlock();
        return;
      }

      this.probeStreak = 0;
      this.probeFails += 1;
      if (L.maxProbeRetries != null && this.probeFails > L.maxProbeRetries) {   // give up on this pair
        this.blocksDone += 1;
        if (L.nBlocks && this.blocksDone >= L.nBlocks) return this.enterLevel(this.level + 1);
        this.newBlock();
        return;
      }
      this.remedialLeft = L.remedialCued;
      this.retryPair = this.cfg.probeRetry === 'new' ? null : t.pair;
    }

    skipLevel() { this.enterLevel(this.level + 1); }

    snapshot() {
      return {
        level: this.level, phase: this.phase, structure: this.S, done: this.done,
        streak: this.streak, initialDone: this.initialDone, remedialLeft: this.remedialLeft,
        probeStreak: this.probeStreak, blocksDone: this.blocksDone, L: this.L,
      };
    }
  }

  root.Curriculum = Curriculum;
  root.fillStructure = fill;
})(typeof window !== 'undefined' ? window : globalThis);
