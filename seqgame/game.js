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

  const $ = id => document.getElementById(id);
  const now = () => performance.now();

  // ---------- state ----------
  let cur = null;              // Curriculum
  let meta = null;             // session info saved with the data
  let trials = [];             // finished trial records
  let storeKey = null;
  let t0 = 0;                  // session start, performance.now()
  let state = 'setup';         // setup | iti | trial | reward | blackout | end
  let trial = null;            // current trial from the curriculum
  let rec = null;              // its record, filled while it runs
  let token = 0;               // bumps at every trial start/end; stale timers check it and do nothing
  let step = 0;                // cued trial: index of the key now lit
  let buffer = [];             // pair trial: every counted press so far, in order
  let busy = false;            // cued trial: lights off between steps, presses are ignored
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

  // timer that dies with the current trial
  function later(ms, fn) {
    const my = token;
    return setTimeout(() => { if (my === token) fn(); }, ms);
  }

  // ---------- trials ----------
  function startTrial() {
    if (state === 'end') return;
    if (C.sessionMaxMinutes && (now() - t0) / 60000 * SPEED >= C.sessionMaxMinutes) return finish();
    trial = cur.next();
    if (!trial) return finish();
    token++;
    state = 'trial';
    step = 0;
    buffer = [];
    busy = false;
    rec = {
      trial: trials.length + 1,
      level: trial.level, phase: trial.phase, role: trial.role, type: trial.type,
      structure: trial.structure || '', repeat: trial.repeat,
      A: trial.A, B: trial.B, pair: trial.pair, target: trial.target, answers: trial.answers,
      onset: now(), presses: [], seq: buffer,
    };
    setLit(trial.type === 'cued' ? [trial.target[0]] : trial.pair);
    later(C.timeoutMs, () => endTrial(false, 'timeout'));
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
      if (step === trial.target.length) return endTrial(true, 'correct');
      busy = true;
      setLit([]);
      later(C.cuedGapMs, () => { busy = false; setLit([trial.target[step]]); hud(); });
      hud();
      return;
    }

    // pair trial: the lights stay on; the trial ends as soon as the last N counted presses are an accepted sequence
    const onPair = trial.pair.includes(k);
    if (!onPair && !C.probeCountUnlit) { rec.presses.push({ k, t, ev: 'ignored', src }); return; }
    rec.presses.push({ k, t, ev: onPair ? 'resp' : 'unlit', src });
    buffer.push(k);
    if (onPair) flash(k);
    const n = trial.structure.length;
    if (buffer.length >= n) {
      const last = buffer.slice(-n);
      if (trial.answers.some(a => a.every((x, i) => x === last[i]))) return endTrial(true, 'correct');
      if (C.probeMode === 'once') return endTrial(false, 'wrong');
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

  function endTrial(ok, outcome) {
    token++;
    state = ok ? 'reward' : 'blackout';
    rec.outcome = outcome;
    rec.rt = ok ? Math.round(now() - rec.onset) : null;
    cur.report(trial, ok);
    saveRecord();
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
        setTimeout(startTrial, C.itiMs);
      }, ok ? C.rewardMs : C.blackoutMs);
    }, ok ? C.rewardDelayMs : 0);
  }

  function abortTrial() {          // experimenter skipped a level mid-trial
    token++;
    rec.outcome = 'aborted';
    rec.rt = null;
    saveRecord();
    setLit([]);
    state = 'iti';
    setTimeout(startTrial, C.itiMs);
  }

  // ---------- data ----------
  const k1 = k => (k == null ? '' : String(k + 1));                 // keys are 1..n in the saved data
  const seq = a => (a ? a.map(k => k + 1).join('') : '');

  function saveRecord() {
    const s = cur.snapshot();
    trials.push({
      participant: meta.participant, session: meta.session, trial: rec.trial,
      level: rec.level, phase: rec.phase, role: rec.role, type: rec.type, structure: rec.structure,
      repeat: rec.repeat,
      A: k1(rec.A), B: k1(rec.B),
      pair: seq(rec.pair), target: seq(rec.target),
      answers: rec.answers ? rec.answers.map(seq).join('|') : '',
      onset_s: ((rec.onset - t0) / 1000).toFixed(3),
      outcome: rec.outcome, rt_ms: rec.rt == null ? '' : rec.rt,
      n_presses: rec.presses.length,
      n_ignored: rec.presses.filter(p => p.ev === 'ignored').length,
      sequence: rec.type === 'probe' ? seq(rec.seq) : '',
      presses: rec.presses.map(p => `${p.k + 1}:${p.t}:${p.ev}`).join('|'),
      level_after: s.done ? 'end' : s.level, phase_after: s.phase,
    });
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
    allowKeyboard = $('keyboard').checked;
    cur = new Curriculum(C, { startLevel });
    const d = new Date();
    const stamp = d.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '_');
    meta = {
      participant: pid, session: `${pid}_${stamp}`, started: d.toISOString(), seed: cur.seed,
      start_level: startLevel, speed: SPEED, keyboard: allowKeyboard, user_agent: navigator.userAgent,
      screen: `${screen.width}x${screen.height}`, config: CONFIG,
    };
    storeKey = STORE_PREFIX + meta.session;
    trials = [];
    persist();
    if ($('fullscreen').checked && document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => {});
    }
    $('setup').hidden = true;
    $('stage').hidden = false;
    t0 = now();
    state = 'iti';
    hud();
    setTimeout(startTrial, 800 / SPEED);
  }

  function finish() {
    if (state === 'trial') { token++; rec.outcome = 'aborted'; rec.rt = null; saveRecord(); }
    state = 'end';
    token++;
    setLit([]);
    hideBlack();
    persist();
    $('stage').hidden = true;
    $('end').hidden = false;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    const s = cur.snapshot();
    $('endInfo').textContent = `${meta.session}: ${trials.length} trials, ` +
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
        cur.skipLevel();
        if (state === 'trial') abortTrial();
        if (cur.done && state === 'iti') finish();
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
    const lines = [];
    lines.push(`level ${s.level}  phase ${s.phase}${s.structure ? '  structure ' + s.structure : ''}   trials ${trials.length}   ${state}`);
    if (L.kind === 'cued_random') lines.push(`correct in a row ${s.streak}/${L.criterion}`);
    else if (L.kind === 'structure') {
      const bits = [];
      if (s.phase === 'initial') bits.push(`initial cued ${s.initialDone}/${L.initialCued}`);
      if (s.remedialLeft) bits.push(`remedial cued left ${s.remedialLeft}`);
      if (L.criterionProbeStreak) bits.push(`pairs right in a row ${s.probeStreak}/${L.criterionProbeStreak}`);
      if (L.nBlocks) bits.push(`pair trials ${s.blocksDone}/${L.nBlocks}`);
      lines.push(bits.join('   '));
    }
    if (trial && state === 'trial') {
      const what = trial.type === 'cued'
        ? `cued ${trial.role}: ${seq(trial.target)}`
        : `pair ${seq(trial.pair)} (${trial.role}): ${trial.answers.map(seq).join(' or ')}`;
      lines.push(`now: ${what}${trial.repeat ? '  repeat ' + trial.repeat : ''}`);
    }
    lines.push(`autoplay ${['off', 'perfect', 'sloppy'][auto]}${SPEED !== 1 ? '   speed x' + SPEED : ''}`);
    el.textContent = lines.join('\n');
  }

  // ---------- autoplay (testing only) ----------
  function planAuto() {
    const r = Math.random();
    if (auto === 2 && r < 0.25) { autoPlan = { idle: true }; return; }           // let it time out
    const queue = trial.type === 'probe' ? trial.answers[0].slice() : null;
    if (queue && auto === 2 && r < 0.5) queue.unshift(trial.pair[0], trial.pair[0]);  // a few wrong presses first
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
      row.append(`${d.meta.session}: ${d.trials.length} trials `);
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

  function setupPage() {
    const sel = $('startLevel');
    for (const L of C.levels) {
      const o = document.createElement('option');
      o.value = L.id;
      o.textContent = L.kind === 'structure' ? `${L.id} (${L.structures.join(', ')})`
        : `${L.id} (cued, ${L.structure ? L.structure + ' only' : 'length ' + L.length})`;
      sel.append(o);
    }
    const lv = params.get('level');
    if (lv) sel.value = lv;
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
  window.__seqgame = { get cur() { return cur; }, get trials() { return trials; }, get state() { return state; }, press };
})();
