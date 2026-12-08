// Everything you might want to change lives here. Times are in milliseconds.
// Keys are numbered 0..nKeys-1 from left to right in the code; the saved data numbers them 1..nKeys.

const CONFIG = {
  nKeys: 4,

  // ---- version ----
  // 'separate': each cued example and each pair trial is its own trial, with its own reward screen.
  // 'bound':    a block's cued examples and its pair trial are one trial: example, lights off for bindGapMs,
  //             example, ..., then the pair, and one reward screen at the end.
  // The address can override this: index.html?v=bound or ?v=separate. It is also on the setup page.
  version: 'separate',

  // ---- level set ----
  // 'mixed': from the first 3-key sequence the structure changes every block (AAB, ABA, ABB)
  // 'fixed': AAB first, then ABA, then all three mixed
  // The address can override this: index.html?c=fixed or ?c=mixed. It is also on the setup page.
  curriculum: 'mixed',

  // ---- timing ----
  timeoutMs: 5000,     // no correct sequence within this: black screen, no smiley, trial failed
                       //   (bound version: each part of the trial gets its own timeoutMs)
  cuedGapMs: 250,      // cued trial: after a correct press all lights stay off this long, then the next key lights
  probeFlashMs: 120,   // pair trial: a press on a lit key blinks that key off this long (0 = the pair stays lit throughout)
  rewardDelayMs: 250,  // after the last correct press: all lights off this long, then the smiley screen
  rewardMs: 1500,      // black screen with smiley
  blackoutMs: 2500,    // black screen after a failure (timeout, or a wrong pair sequence in 'once' mode)
  failFace: true,      // show an unhappy face on that screen (false = plain black)
  itiMs: 600,          // grey screen, all keys unlit, before the next trial
  bindGapMs: 500,      // bound version: lights off this long between the parts of one trial
  sessionMaxMinutes: 60, // the session ends at the first trial boundary after this (null for no limit)

  // ---- trial rules ----
  pressAnimation: false,     // true: every key dips when pressed, lit or not. false: pressing an unlit key shows nothing
  maxRepeats: 3,             // a trial that times out on a cued sequence is shown again up to this many more times,
                             //   then a fresh one is drawn
  probeMode: 'window',       // pair trial scoring:
                             //   'window': the pair stays lit and the trial ends the moment the last 3 presses are an
                             //             accepted sequence (e.g. 1-1-3-1 passes ABA on keys 1,3), else at the timeout
                             //   'once':   the first 3 presses are scored; a wrong sequence ends the trial at once
                             //   With 'window', random tapping passes most pair trials within 5 s.
  probeCountUnlit: true,     // pair trial: true = presses on unlit keys count as presses (and so break a run);
                             //   false = they are ignored
  probeScoring: 'either',    // 'either': either lit key may play A (pair 1,3 and ABA: 1-3-1 or 3-1-3 both right)
                             // 'leftIsA': the left lit key is always A (only 1-3-1)

  // ---- levels ----
  // cued_random: cued sequences of `length` keys; pool 'all' draws every key from all keys, 'two' draws two keys
  //              and fills the sequence from them (131, 222, ...). With `structure` (e.g. 'AAB') every sequence
  //              is that structure on two random different keys. Move on after `criterion` correct in a row.
  // structure:   blocks of cued examples followed by a pair trial, in one or more phases, each with
  //   type        'replay':   every example in a block is the same sequence, and the pair is its two keys
  //                           (114, 114, 114, then 1&4); each block uses a new sequence
  //               'transfer': every example is on new keys, and the pair is on keys chosen by pairAvoid
  //   start       cued examples per block at first; one fewer after each pair passed (not below 1),
  //   max           one more after each pair missed (not above max)
  //   remedial    after a missed pair: this many extra cued examples (replay: the same sequence), then the same pair
  //   criterion   move to the next phase (or level) after this many pairs right in a row
  //   pairAvoid   transfer: 'both' = the pair uses neither key of the example just before it;
  //                         'same' = the pair is not those same two keys (it may share one)
  //   maxRetries  give up on a pair after this many missed retries and start a new block (omit for unlimited)
  // and for the level: switchEachBlock (a new structure, different from the last, after every pair passed or
  // given up on) and nBlocks (end the level after this many pair trials, passed or given up on).
  curricula: {
    mixed: [
      { id: 1, kind: 'cued_random', length: 1, pool: 'all', criterion: 3 },
      { id: 2, kind: 'cued_random', length: 2, pool: 'all', criterion: 3 },
      { id: 3, kind: 'structure', structures: ['AAB', 'ABA', 'ABB'], switchEachBlock: true, phases: [
        { type: 'replay', start: 3, max: 3, remedial: 1, criterion: 3 },
      ] },
      { id: 4, kind: 'structure', structures: ['AAB', 'ABA', 'ABB'], switchEachBlock: true, phases: [
        { type: 'transfer', start: 3, max: 3, remedial: 3, criterion: 3, pairAvoid: 'both' },
      ] },
      { id: 5, kind: 'structure', structures: ['AAB', 'ABA', 'ABB'], switchEachBlock: true, nBlocks: 40, phases: [
        { type: 'transfer', start: 1, max: 1, remedial: 1, pairAvoid: 'same', maxRetries: 2 },
      ] },
    ],
    fixed: [
      { id: 1, kind: 'cued_random', length: 1, pool: 'all', criterion: 3 },
      { id: 2, kind: 'cued_random', length: 2, pool: 'all', criterion: 3 },
      { id: 3, kind: 'structure', structures: ['AAB'], phases: [
        { type: 'replay', start: 3, max: 3, remedial: 1, criterion: 3 },
      ] },
      { id: 4, kind: 'structure', structures: ['AAB'], phases: [
        { type: 'transfer', start: 3, max: 3, remedial: 3, criterion: 3, pairAvoid: 'both' },
      ] },
      { id: 5, kind: 'structure', structures: ['ABA'], phases: [
        { type: 'replay', start: 2, max: 3, remedial: 1, criterion: 2 },
        { type: 'transfer', start: 3, max: 3, remedial: 3, criterion: 3, pairAvoid: 'both' },
      ] },
      { id: 6, kind: 'structure', structures: ['AAB', 'ABB', 'ABA'], switchEachBlock: true, nBlocks: 40, phases: [
        { type: 'transfer', start: 1, max: 1, remedial: 1, pairAvoid: 'same', maxRetries: 2 },
      ] },
    ],
  },
};
