// Screen, timing, input and data logging. The trial order comes from curriculum.js, all settings from config.js.
(function () {
  'use strict';

  // ---------- settings ----------
  const params = new URLSearchParams(location.search);
  const SPEED = Math.max(0.1, parseFloat(params.get('speed') || '1'));
  const C = JSON.parse(JSON.stringify(CONFIG));
  for (const k of Object.keys(C)) if (k.endsWith('Ms')) C[k] = C[k] / SPEED;
  const KEYMAP = (C.nKeys === 4 ? 'dfjk' : '1234567890').slice(0, C.nKeys);
  const STORE_PREFIX = 'seqgame:';
  const urlVersion = params.get('v');
  const DEFAULT_VERSION = urlVersion === 'bound' || urlVersion === 'separate' ? urlVersion : C.version;
  const urlCurriculum = params.get('c');
  const DEFAULT_CURRICULUM = C.curricula[urlCurriculum] ? urlCurriculum : C.curriculum;

  const $ = id => document.getElementById(id);
  const now = () => performance.now();

  // ---------- state ----------
  let cur = null;              // Curriculum
  let meta = null;             // session info saved with the data
  let trials = [];             // saved rows, one per segment shown
  let storeKey = null;
  let t0 = 0;                  // session start, performance.now()
  let state = 'setup';         // setup | iti | trial | gap | reward | blackout | end
  let unit = null;             // current unit from the curriculum
  let unitNo = 0;
  let unitRecs = [];           // records of its segments so far
  let segIdx = 0;
  let trial = null;            // current segment (one cued sequence or one pair trial)
  let rec = null;              // its record, filled while it runs
  let token = 0;               // bumps at every segment start/end; stale timers check it and do nothing
  let step = 0;                // cued segment: index of the key now lit
  let buffer = [];             // pair segment: every counted press so far, in order
  let busy = false;            // cued segment: lights off between steps, presses are ignored
  let allowKeyboard = false;
  let auto = 0, autoPlan = null; // autoplay for testing: 0 off, 1 perfect, 2 sloppy
  const lit = new Set();
  const keyEls = [];
  const flashTimers = {};

  // ---------- drawing ----------
  function buildKeys() {
    const box = $('keys');
    box.innerHTML = '';
    keyEls.length = 0;
    for (let k = 0; k < C.nKeys; k++) {
      const el = document.createElement('div');
      el.className = 'key';
      el.addEventListener('pointerdown', e => {
        e.preventDefault();
        if (C.pressAnimation && (state === 'trial' || state === 'iti')) {
          el.classList.add('down');
          setTimeout(() => el.classList.remove('down'), 110);
        }
        press(k, 'pointer');
      });
      box.appendChild(el);
      keyEls.push(el);
    }
  }

  function render() { keyEls.forEach((el, k) => el.classList.toggle('lit', lit.has(k))); }
  function setLit(keys) { lit.clear(); keys.forEach(k => lit.add(k)); render(); }

  function showBlack(ok) {
    $('smiley').style.display = ok ? '' : 'none';
    $('frowny').style.display = !ok && C.failFace ? '' : 'none';
    $('black').hidden = false;
  }
  function hideBlack() { $('black').hidden = true; }

  // timer that dies with the current segment
  function later(ms, fn) {
    const my = token;
    return setTimeout(() => { if (my === token) fn(); }, ms);
  }

  // ---------- units and segments ----------
  function startUnit() {
    if (state === 'end') return;
    if (C.sessionMaxMinutes && (now() - t0) / 60000 * SPEED >= C.sessionMaxMinutes) return finish();
    unit = cur.next();
    if (!unit) return finish();
    unitNo++;
    unitRecs = [];
    startSegment(0);
  }

  function startSegment(i) {
    token++;
    segIdx = i;
    trial = unit.segments[i];
    state = 'trial';
    step = 0;
    buffer = [];
    busy = false;
    rec = {
      seg: i + 1, level: trial.level, phase: trial.phase, role: trial.role, type: trial.type,
      structure: trial.structure || '', repeat: unit.repeat, size: unit.size,
      A: trial.A, B: trial.B, pair: trial.pair, target: trial.target, answers: trial.answers,
      onset: now(), presses: [], seq: buffer,
    };
    setLit(trial.type === 'cued' ? [trial.target[0]] : trial.pair);
    later(C.timeoutMs, () => endUnit(false, 'timeout'));
    if (auto) planAuto();
    hud();
  }

  function press(k, src) {
    if (state !== 'trial') return;
    const t = Math.round(now() - rec.onset);

    if (trial.type === 'cued') {
      if (busy || k !== trial.target[step]) { rec.presses.push({ k, t, ev: 'ignored', src }); return; }
      rec.presses.push({ k, t, ev: 'hit', src });
      step++;
      if (step === trial.target.length) return segmentDone();
      busy = true;
      setLit([]);
      later(C.cuedGapMs, () => { busy = false; setLit([trial.target[step]]); hud(); });
      hud();
      return;
    }

    // pair segment: the lights stay on; it ends as soon as the last N counted presses are an accepted sequence
    const onPair = trial.pair.includes(k);
    if (!onPair && !C.probeCountUnlit) { rec.presses.push({ k, t, ev: 'ignored', src }); return; }
    rec.presses.push({ k, t, ev: onPair ? 'resp' : 'unlit', src });
    buffer.push(k);
    if (onPair) flash(k);
    const n = trial.structure.length;
    if (buffer.length >= n) {
      const last = buffer.slice(-n);
      if (trial.answers.some(a => a.every((x, i) => x === last[i]))) return segmentDone();
      if (C.probeMode === 'once') return endUnit(false, 'wrong');
    }
    hud();
  }

  function flash(k) {
    if (!(C.probeFlashMs > 0)) return;
    clearTimeout(flashTimers[k]);
    lit.delete(k);
    render();
    flashTimers[k] = later(C.probeFlashMs, () => { lit.add(k); render(); });
  }

  function segmentDone() {
    rec.outcome = 'correct';
    rec.rt = Math.round(now() - rec.onset);
    unitRecs.push(rec);
    if (segIdx + 1 < unit.segments.length) {     // bound version: lights off, then the next segment of the unit
      token++;
      state = 'gap';
      setLit([]);
      later(C.bindGapMs, () => startSegment(segIdx + 1));
      hud();
      return;
    }
    endUnit(true, 'correct');
  }

  function endUnit(ok, outcome) {
    token++;
    state = ok ? 'reward' : 'blackout';
    if (!ok) { rec.outcome = outcome; rec.rt = null; unitRecs.push(rec); }
    cur.report(unit, ok, ok ? null : segIdx);
    saveUnit();
    setLit([]);                    // after a correct finish: lights off, presses ignored, for rewardDelayMs
    hud();
    setTimeout(() => {
      if (state === 'end') return;
      showBlack(ok);
      setTimeout(() => {
        if (state === 'end') return;
        hideBlack();
        state = 'iti';
        hud();
        setTimeout(startUnit, C.itiMs);
      }, ok ? C.rewardMs : C.blackoutMs);
    }, ok ? C.rewardDelayMs : 0);
  }

  function abortUnit() {           // experimenter skipped a level or ended mid-unit
    token++;
    if (state === 'trial') { rec.outcome = 'aborted'; rec.rt = null; unitRecs.push(rec); }
    saveUnit();
    setLit([]);
    state = 'iti';
  }

  // ---------- data ----------
  const k1 = k => (k == null ? '' : String(k + 1));                 // keys are 1..n in the saved data
  const seq = a => (a ? a.map(k => k + 1).join('') : '');

  function saveUnit() {
    const s = cur.snapshot();
    for (const r of unitRecs) {
      trials.push({
        participant: meta.participant, session: meta.session, version: meta.version, curriculum: meta.curriculum,
        trial: trials.length + 1, unit: unitNo, seg: r.seg, n_segs: unit.segments.length,
        level: r.level, phase: r.phase, size: r.size == null ? '' : r.size,
        role: r.role, type: r.type, structure: r.structure, repeat: r.repeat,
        A: k1(r.A), B: k1(r.B),
        pair: seq(r.pair), target: seq(r.target),
        answers: r.answers ? r.answers.map(seq).join('|') : '',
        onset_s: ((r.onset - t0) / 1000).toFixed(3),
        outcome: r.outcome, rt_ms: r.rt == null ? '' : r.rt,
        n_presses: r.presses.length,
        n_ignored: r.presses.filter(p => p.ev === 'ignored').length,
        sequence: r.type === 'probe' ? seq(r.seq) : '',
        presses: r.presses.map(p => `${p.k + 1}:${p.t}:${p.ev}`).join('|'),
        level_after: s.done ? 'end' : s.level, phase_after: s.phase,
      });
    }
    unitRecs = [];
    persist();
  }

  function persist() {
    meta.n_trials = trials.length;
    meta.updated = new Date().toISOString();
    try { localStorage.setItem(storeKey, JSON.stringify({ meta, trials })); }
    catch (e) { console.warn('could not save to localStorage', e); }
  }

  function toCsv(rows) {
    if (!rows.length) return '';
    const cols = Object.keys(rows[0]);
    const esc = v => {
      const s = String(v == null ? '' : v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return [cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(','))].join('\n') + '\n';
  }

  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function downloadSession(m, rows, what = 'both') {
    const base = `seqgame_${m.session}`;
    if (what !== 'json') download(base + '.csv', toCsv(rows), 'text/csv');
    if (what !== 'csv') setTimeout(() => download(base + '.json', JSON.stringify({ meta: m, trials: rows }, null, 1), 'application/json'), 300);
  }

  // ---------- session ----------
  function start() {
    const pid = ($('pid').value.trim() || 'anon').replace(/[^\w.-]+/g, '_');
    const startLevel = parseInt($('startLevel').value, 10);
    const version = $('version').value;
    const curriculum = $('curriculum').value;
    allowKeyboard = $('keyboard').checked;
    C.levels = C.curricula[curriculum];
    cur = new Curriculum(C, { startLevel, bind: version === 'bound' });
    const d = new Date();
    const stamp = d.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '_');
    meta = {
      participant: pid, session: `${pid}_${stamp}`, version, curriculum, started: d.toISOString(), seed: cur.seed,
      start_level: startLevel, speed: SPEED, keyboard: allowKeyboard, user_agent: navigator.userAgent,
      screen: `${screen.width}x${screen.height}`, config: CONFIG,
    };
    storeKey = STORE_PREFIX + meta.session;
    trials = [];
    unitNo = 0;
    persist();
    if ($('fullscreen').checked && document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => {});
    }
    $('setup').hidden = true;
    $('stage').hidden = false;
    t0 = now();
    state = 'iti';
    hud();
    setTimeout(startUnit, 800 / SPEED);
  }

  function finish() {
    if (state === 'trial' || state === 'gap') abortUnit();
    state = 'end';
    token++;
    setLit([]);
    hideBlack();
    persist();
    $('stage').hidden = true;
    $('end').hidden = false;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    const s = cur.snapshot();
    $('endInfo').textContent = `${meta.session}: ${unitNo} trials, ` +
      (s.done ? 'finished every level.' : `stopped in level ${s.level}.`) +
      ' The data are also kept in this browser (see the setup page).';
    hud();
  }

  // ---------- experimenter keys ----------
  document.addEventListener('keydown', e => {
    if (state === 'setup') return;
    if (e.shiftKey && !e.metaKey && !e.ctrlKey) {
      const c = e.key.toLowerCase();
      if (c === 'h') { $('hud').hidden = !$('hud').hidden; hud(); }
      else if (c === 'd') downloadSession(meta, trials);
      else if (c === 'e' && state !== 'end') finish();
      else if (c === 'n' && state !== 'end') {
        const mid = state === 'trial' || state === 'gap';
        if (mid) abortUnit();                      // leaves state 'iti'
        cur.skipLevel();
        if (cur.done && state === 'iti') finish();
        else if (mid) setTimeout(startUnit, C.itiMs);
        hud();
      }
      else if (c === 'a') { auto = (auto + 1) % 3; if (auto && state === 'trial') planAuto(); hud(); }
      return;
    }
    if (allowKeyboard && !e.repeat) {
      const k = KEYMAP.indexOf(e.key.toLowerCase());
      if (k >= 0) press(k, 'keyboard');
    }
  });

  window.addEventListener('beforeunload', e => {
    if (state !== 'setup' && state !== 'end') { e.preventDefault(); e.returnValue = ''; }
  });
  document.addEventListener('contextmenu', e => { if (state !== 'setup' && state !== 'end') e.preventDefault(); });

  // ---------- state readout ----------
  function hud() {
    const el = $('hud');
    if (el.hidden || !cur) return;
    const s = cur.snapshot();
    const L = s.L || {};
    const P = s.P || {};
    const lines = [];
    lines.push(`${meta.version}, ${meta.curriculum}   level ${s.level}  phase ${s.phase}${s.structure ? '  structure ' + s.structure : ''}   trial ${unitNo}   ${state}`);
    if (L.kind === 'cued_random') lines.push(`correct in a row ${s.streak}/${L.criterion}`);
    else if (L.kind === 'structure') {
      const bits = [`examples per block ${s.size}`];
      if (P.criterion) bits.push(`pairs right in a row ${s.streak}/${P.criterion}`);
      if (L.nBlocks) bits.push(`pair trials ${s.blocksDone}/${L.nBlocks}`);
      if (s.remedialLeft) bits.push(`extra examples left ${s.remedialLeft}`);
      lines.push(bits.join('   '));
    }
    if (trial && (state === 'trial' || state === 'gap')) {
      const what = trial.type === 'cued'
        ? `cued ${trial.role}: ${seq(trial.target)}`
        : `pair ${seq(trial.pair)}: ${trial.answers.map(seq).join(' or ')}`;
      const segs = unit.segments.length > 1 ? `segment ${segIdx + 1}/${unit.segments.length}  ` : '';
      lines.push(`now: ${segs}${what}${unit.repeat ? '  repeat ' + unit.repeat : ''}`);
    }
    lines.push(`autoplay ${['off', 'perfect', 'sloppy'][auto]}${SPEED !== 1 ? '   speed x' + SPEED : ''}`);
    el.textContent = lines.join('\n');
  }

  // ---------- autoplay (testing only) ----------
  function planAuto() {
    const r = Math.random();
    if (auto === 2 && r < 0.2) { autoPlan = { idle: true }; return; }            // let it time out
    const queue = trial.type === 'probe' ? trial.answers[0].slice() : null;
    if (queue && auto === 2 && r < 0.45) queue.unshift(trial.pair[0], trial.pair[0]);  // a few wrong presses first
    autoPlan = { queue };
  }

  setInterval(() => {
    if (!auto || state !== 'trial' || busy || !autoPlan || autoPlan.idle) return;
    if (trial.type === 'cued') {
      if (lit.has(trial.target[step])) press(trial.target[step], 'auto');
    } else if (autoPlan.queue.length) {
      press(autoPlan.queue.shift(), 'auto');
    }
  }, 300 / SPEED);

  // ---------- setup page ----------
  function listSaved() {
    const box = $('savedList');
    box.innerHTML = '';
    const keys = Object.keys(localStorage).filter(k => k.startsWith(STORE_PREFIX)).sort().reverse();
    if (!keys.length) { box.innerHTML = '<p>None yet.</p>'; return; }
    for (const key of keys) {
      let d;
      try { d = JSON.parse(localStorage.getItem(key)); } catch (e) { continue; }
      const row = document.createElement('div');
      row.className = 'saved';
      const tags = [d.meta.version, d.meta.curriculum].filter(Boolean).join(', ');
      row.append(`${d.meta.session}${tags ? ' (' + tags + ')' : ''}: ${d.trials.length} rows `);
      for (const what of ['csv', 'json']) {
        const b = document.createElement('button');
        b.className = 'quiet';
        b.textContent = what.toUpperCase();
        b.onclick = () => downloadSession(d.meta, d.trials, what);
        row.append(b);
      }
      box.append(row);
    }
  }

  function levelLabel(L) {
    if (L.kind === 'cued_random') return `${L.id} (cued, ${L.structure ? L.structure + ' only' : 'length ' + L.length})`;
    const what = L.structures.length === 1 ? L.structures[0] : 'mixed ' + L.structures.join('/');
    const how = L.phases.map(p => p.type).join(', then ');
    return `${L.id} (${what} ${how}${L.nBlocks ? ', ' + L.nBlocks + ' blocks' : ''})`;
  }

  function fillLevels() {
    const sel = $('startLevel');
    const keep = sel.value || params.get('level');
    sel.innerHTML = '';
    for (const L of C.curricula[$('curriculum').value]) {
      const o = document.createElement('option');
      o.value = L.id;
      o.textContent = levelLabel(L);
      sel.append(o);
    }
    if (keep && [...sel.options].some(o => o.value === String(keep))) sel.value = keep;
  }

  function setupPage() {
    $('curriculum').value = DEFAULT_CURRICULUM;
    $('curriculum').onchange = fillLevels;
    fillLevels();
    $('version').value = DEFAULT_VERSION;
    $('keyHint').textContent = '(' + KEYMAP.toUpperCase().split('').join(' ') + ')';
    $('startBtn').onclick = start;
    const showDetails = on => {
      $('details').hidden = !on;
      $('setup').classList.toggle('detailsOpen', on);
      $('detailsBtn').textContent = on ? 'Hide details' : 'Show details';
    };
    $('detailsBtn').onclick = () => showDetails($('details').hidden);
    showDetails(params.get('debug') === '1');
    $('dlCsv').onclick = () => downloadSession(meta, trials, 'csv');
    $('dlJson').onclick = () => downloadSession(meta, trials, 'json');
    $('again').onclick = () => location.reload();
    if (params.get('debug') === '1') $('hud').hidden = false;
    buildKeys();
    listSaved();
  }

  setupPage();
  window.__seqgame = {
    get cur() { return cur; }, get trials() { return trials; }, get state() { return state; },
    get unit() { return unit; }, get segIdx() { return segIdx; }, press,
  };
})();
