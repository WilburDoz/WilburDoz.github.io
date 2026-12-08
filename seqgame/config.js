// Everything you might want to change lives here. Times are in milliseconds.
// Keys are numbered 0..nKeys-1 from left to right in the code; the saved data numbers them 1..nKeys.

const CONFIG = {
  nKeys: 4,

  // ---- timing ----
  timeoutMs: 5000,     // no correct sequence within this: black screen, no smiley, trial failed
  cuedGapMs: 250,      // cued trial: after a correct press all lights stay off this long, then the next key lights
  probeFlashMs: 120,   // pair trial: a press on a lit key blinks that key off this long (0 = the pair stays lit throughout)
  rewardDelayMs: 100,  // after the last correct press: all lights off this long, then the smiley screen
  rewardMs: 1500,      // black screen with smiley
  blackoutMs: 2500,    // black screen after a failure (timeout, or a wrong pair sequence in 'once' mode)
  failFace: true,      // show an unhappy face on that screen (false = plain black)
  itiMs: 600,          // grey screen, all keys unlit, before the next trial
  sessionMaxMinutes: 60, // the session ends at the first trial boundary after this (null for no limit)

  // ---- trial rules ----
  pressAnimation: false,     // true: every key dips when pressed, lit or not. false: pressing an unlit key shows nothing
  maxRepeats: 3,             // a cued trial that times out is shown again up to this many more times, then a fresh one is drawn
  probeMode: 'window',       // pair trial scoring:
                             //   'window': the pair stays lit and the trial ends the moment the last 3 presses are an
                             //             accepted sequence (e.g. 1-1-3-1 passes ABA on keys 1,3), else at the timeout
                             //   'once':   the first 3 presses are scored; a wrong sequence ends the trial at once
                             //   With 'window', random tapping passes most pair trials within 5 s.
  probeCountUnlit: true,     // pair trial: true = presses on unlit keys count as presses (and so break a run);
                             //   false = they are ignored
  probeScoring: 'either',    // 'either': either lit key may play A (pair 1,3 and ABA: 1-3-1 or 3-1-3 both right)
                             // 'leftIsA': the left lit key is always A (only 1-3-1)
  probeAvoidCuedPair: true,  // a pair trial never uses the same two keys as the cued trial just before it
  probeRetry: 'same',        // after a failed pair trial and its extra cued examples, show the 'same' pair again or a 'new' one

  // ---- levels ----
  // cued_random: cued sequences of `length` keys; pool 'all' draws every key from all keys, 'two' draws two keys
  //              and fills the sequence from them (131, 222, ...). With `structure` (e.g. 'ABA') every sequence
  //              is that structure on two random different keys (313, 242, ...). Move on after `criterion` correct in a row.
  // structure:   cued examples of a structure (A and B two different random keys), then pair trials:
  //   initialCued     cued examples (correct ones) before the first pair trial
  //   gateProbe       true: the first pair trial is repeated, with remedial cued examples, until passed;
  //                   alternation (cued example, pair, cued example, pair, ...) starts after it
  //   cuedPerBlock    cued examples before each pair trial in the alternation
  //   remedialCued    after a failed pair trial: this many extra cued examples, then the pair trial again
  //   criterionProbeStreak  move on after this many pair trials right in a row (alternation only)
  //   switchEachBlock true: draw a new structure, different from the last, after every pair trial
  //   nBlocks         end the level after this many pair trials (passed, or given up on)
  //   maxProbeRetries give up on a pair after this many failed retries and move on (omit for unlimited)
  levels: [
    { id: 1, kind: 'cued_random', length: 1, pool: 'all', criterion: 3 },
    { id: 2, kind: 'cued_random', length: 2, pool: 'all', criterion: 3 },
    { id: 3, kind: 'cued_random', length: 3, structure: 'ABA', criterion: 3 },  // ABA from the first 3-key sequence
    { id: 4, kind: 'structure', structures: ['ABA'], initialCued: 3, gateProbe: true,
      cuedPerBlock: 1, remedialCued: 3, criterionProbeStreak: 3 },
    { id: 5, kind: 'structure', structures: ['AAB'], initialCued: 5, gateProbe: true,
      cuedPerBlock: 1, remedialCued: 3, criterionProbeStreak: 3 },
    { id: 6, kind: 'structure', structures: ['AAB', 'ABB', 'ABA'], initialCued: 0, gateProbe: false,
      cuedPerBlock: 1, remedialCued: 1, switchEachBlock: true, nBlocks: 40, maxProbeRetries: 2 },
  ],
};
