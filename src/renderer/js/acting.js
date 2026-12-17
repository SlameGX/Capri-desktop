// Pose-to-pose acting, timed the way cel animation is: an act is an exposure sheet,
// a list of drawings, each held for a number of frames. Nothing is tweened. A move is
// a couple of key drawings, an anticipation the other way, sometimes a smear frame, and holds.
//
// Pose fields (anything left out falls back to the stance underneath):
//   head    head tilt, radians, sprite space       mane   mane flare, + bristles, - settles
//   hair    mane sway, px                          tilt   whole-body lean, degrees, screen
//   bob     vertical offset, px, - is up           sx/sy  squash & stretch (sx < 0 mirrors her)
//   arms    both arms, radians, + raises them      armL / armR   one arm each
//   reach   in directional acts: the arm on the side the act aims at (x the act's reach,
//           a number or a function for a moving target)
//   long    that same arm drawn longer than it is, 1 = as drawn (longL / longR for one arm)
//   smear   [x, y] trail of head multiples, px     echo   [x, y] green/red afterimages, px
//   kickL / kickR   lower legs swinging outward, radians (when sitting)
//
// A key can carry a cue as third item: capri.js fires effects and sounds when it's reached.
// Directional acts are drawn leaning to screen-right; played with dir -1 they're mirrored.

export const SHEET_FPS = 12;

const rep = (n, keys) => Array.from({ length: n }, () => keys).flat();

export const NEUTRAL = {
  head: 0, mane: 0, hair: 0, tilt: 0, bob: 0, sx: 1, sy: 1, armL: 0, armR: 0, longL: 1, longR: 1,
  smear: [0, 0], echo: [0, 0], kickL: 0, kickR: 0, mouth: 0, blink: 0, eyeLook: [0, 0], eyeSmile: 0,
};

export const ACTS = {
  // ---- stances (looping) ----

  // floating: four drawings; the arms lag behind the body (down when she rises, up when she sinks)
  stand: {
    loop: true,
    keys: [
      [6, { bob: 0, hair: -2.5, arms: 0.04 }],
      [4, { bob: -2, hair: 0, arms: 0 }],
      [6, { bob: -4, hair: 2.5, arms: -0.05 }],
      [4, { bob: -2, hair: 0, arms: 0 }],
    ],
  },

  // perched on a window, hands down on the ledge, legs kicking one after the other
  sit: {
    loop: true,
    keys: [
      [5, { kickL: 0.24, kickR: -0.03, hair: -1.5, arms: -0.42 }],
      [2, { kickL: 0.08, kickR: 0.08, arms: -0.42 }],
      [5, { kickL: -0.03, kickR: 0.24, hair: 1.5, arms: -0.42 }],
      [2, { kickL: 0.08, kickR: 0.08, arms: -0.42 }],
      [5, { kickL: 0.24, kickR: -0.03, hair: -1.5, arms: -0.42 }],
      [2, { kickL: 0.08, kickR: 0.08, arms: -0.42 }],
      [5, { kickL: -0.03, kickR: 0.24, hair: 1.5, arms: -0.42 }],
      [10, { kickL: 0.04, kickR: 0.04, head: 0.08, arms: -0.4 }], // a pause, head cocked
    ],
  },

  // leaning in from the edge of the screen, toward the middle
  peek: {
    loop: true,
    directional: true,
    keys: [
      [18, { tilt: 7, head: 0.14, reach: 0.1 }],
      [1, { tilt: 7, head: 0.2, smear: [-6, 0], reach: 0.16 }],
      [14, { tilt: 7.5, head: 0.24, mane: 0.08, reach: 0.18 }],
      [1, { tilt: 6, head: 0.14, reach: 0.12 }],
      [12, { tilt: 6.5, head: 0.12, bob: -2, reach: 0.1 }],
    ],
  },

  // walking across the floor or window ledges: rhythmic cel-animated walk cycle
  walk: {
    loop: true,
    fps: 24,
    directional: true,
    keys: [
      // 1. Right Contact: right foot forward, left foot back. Lean slightly forward.
      [2, { kickL: -0.22, kickR: 0.28, armL: -0.28, armR: 0.32, bob: 0, tilt: 3.5, sy: 0.98, sx: 1.01, hair: -1.5, head: 0.04 }, 'step'],
      // 2. Right Down / Weight absorb: front foot plants, body sinks.
      [3, { kickL: -0.15, kickR: 0.12, armL: -0.2, armR: 0.22, bob: 3, tilt: 4, sy: 0.93, sx: 1.04, hair: -2.5, head: 0.06 }],
      // 3. Passing: back (left) foot swings through knee bent, body rises.
      [3, { kickL: 0.35, kickR: 0.02, armL: 0.08, armR: -0.05, bob: -5, tilt: 2.5, sy: 1.05, sx: 0.97, hair: 0.5, head: 0.02 }],
      // 4. Fall forward: left foot extends for landing.
      [2, { kickL: 0.28, kickR: -0.12, armL: 0.25, armR: -0.2, bob: -2, tilt: 3, sy: 1.01, sx: 0.99, hair: 1.5, head: 0.03 }],
      // 5. Left Contact: left foot forward, right foot back.
      [2, { kickL: 0.28, kickR: -0.22, armL: 0.32, armR: -0.28, bob: 0, tilt: 3.5, sy: 0.98, sx: 1.01, hair: 1.5, head: 0.04 }, 'step'],
      // 6. Left Down / Weight absorb: left foot plants, body sinks.
      [3, { kickL: 0.12, kickR: -0.15, armL: 0.22, armR: -0.2, bob: 3, tilt: 4, sy: 0.93, sx: 1.04, hair: 2.5, head: 0.06 }],
      // 7. Passing: right foot swings through knee bent, body rises.
      [3, { kickL: 0.02, kickR: 0.35, armL: -0.05, armR: 0.08, bob: -5, tilt: 2.5, sy: 1.05, sx: 0.97, hair: -0.5, head: 0.02 }],
      // 8. Fall forward: right foot extends for contact 1.
      [2, { kickL: -0.12, kickR: 0.28, armL: -0.2, armR: 0.25, bob: -2, tilt: 3, sy: 1.01, sx: 0.99, hair: -1.5, head: 0.03 }],
    ],
  },

  // climbing up a wall / screen edge like ascending a ladder: hand-over-hand overhead reach, elbow pull, alternating planted feet
  climb: {
    loop: true,
    fps: 24,
    directional: true,
    keys: [
      // 1. Hand L grabs high rung overhead while opposite (R) knee steps high onto wall and L foot stays planted low
      [2, { armL: 1.28, longL: 1.06, armR: 0.26, longR: 1.0, kickL: 0.02, kickR: 0.68, sit: 0.24, bob: 2, tilt: 1.8, sy: 0.97, sx: 1.02, head: -0.03, hair: -0.8, mane: 0.04 }, 'grip'],
      // 2. Weight shifts onto R foot while L arm begins pulling down and R hand prepares to reach
      [2, { armL: 0.98, longL: 1.04, armR: 0.34, longR: 1.0, kickL: 0.08, kickR: 0.50, sit: 0.23, bob: 0, tilt: 2.3, sy: 0.99, sx: 1.01, head: -0.01, hair: 0.3 }],
      // 3. Pull-up 1: L elbow bends and hauls chest upward while R leg extends down along the wall
      [2, { armL: 0.58, longL: 1.01, armR: 0.68, longR: 1.02, kickL: 0.34, kickR: 0.24, sit: 0.22, bob: -4, tilt: 2.6, sy: 1.03, sx: 0.98, head: 0.03, hair: 1.2 }],
      // 4. Transition 1: L hand braces at chest while R hand reaches up toward next hold, L knee lifts
      [2, { armL: 0.34, longL: 1.0, armR: 1.06, longR: 1.05, kickL: 0.54, kickR: 0.08, sit: 0.23, bob: -2, tilt: 2.1, sy: 1.01, sx: 0.99, head: 0.01, hair: 0.5 }],
      // 5. Hand R grabs high rung overhead while opposite (L) knee steps high onto wall and R foot stays planted low
      [2, { armL: 0.26, longL: 1.0, armR: 1.28, longR: 1.06, kickL: 0.68, kickR: 0.02, sit: 0.24, bob: 2, tilt: 1.8, sy: 0.97, sx: 1.02, head: -0.03, hair: 0.8, mane: 0.04 }, 'grip'],
      // 6. Weight shifts onto L foot while R arm begins pulling down and L hand prepares to reach
      [2, { armL: 0.34, longL: 1.0, armR: 0.98, longR: 1.04, kickL: 0.50, kickR: 0.08, sit: 0.23, bob: 0, tilt: 2.3, sy: 0.99, sx: 1.01, head: -0.01, hair: -0.3 }],
      // 7. Pull-up 2: R elbow bends and hauls chest upward while L leg extends down along the wall
      [2, { armL: 0.68, longL: 1.02, armR: 0.58, longR: 1.01, kickL: 0.24, kickR: 0.34, sit: 0.22, bob: -4, tilt: 2.6, sy: 1.03, sx: 0.98, head: 0.03, hair: -1.2 }],
      // 8. Transition 2: R hand braces at chest while L hand reaches up toward next hold, R knee lifts
      [2, { armL: 1.06, longL: 1.05, armR: 0.34, longR: 1.0, kickL: 0.08, kickR: 0.54, sit: 0.23, bob: -2, tilt: 2.1, sy: 1.01, sx: 0.99, head: 0.01, hair: -0.5 }],
    ],
  },

  // perched / clinging to the wall, resting in front view holding onto the monitor edge with one hand
  wall_hang: {
    loop: true,
    fps: 12,
    directional: true,
    keys: [
      [12, { reach: 0.94, long: 1.24, armL: -0.14, armR: -0.14, kickL: 0.14, kickR: -0.06, sit: 0.14, tilt: 5, head: -0.08, hair: -1.5, mane: -0.04 }],
      [2, { reach: 0.96, long: 1.26, armL: -0.12, armR: -0.12, kickL: 0.16, kickR: -0.08, sit: 0.15, tilt: 5.5, head: -0.04, hair: -0.5 }],
      [10, { reach: 0.94, long: 1.24, armL: -0.16, armR: -0.16, kickL: 0.12, kickR: -0.06, sit: 0.14, tilt: 5, head: -0.12, hair: -2.0, mane: 0.02 }],
      [2, { reach: 0.92, long: 1.22, armL: -0.14, armR: -0.14, kickL: 0.14, kickR: -0.06, sit: 0.14, tilt: 4.5, head: -0.08, hair: -1.0 }],
    ],
  },

  // sliding down the wall with sparking claws
  wall_slide: {
    loop: true,
    fps: 24,
    directional: true,
    keys: [
      [2, { armL: 0.68, longL: 1.12, armR: 0.35, kickL: 0.15, kickR: 0.28, sit: 0.14, tilt: 4.5, sy: 1.05, sx: 0.96, smear: [0, -8] }, 'slide_spark'],
      [2, { armL: 0.64, longL: 1.1, armR: 0.38, kickL: 0.22, kickR: 0.18, sit: 0.15, tilt: 5, sy: 1.03, sx: 0.98, smear: [0, -6] }],
    ],
  },

  // asleep: arms hanging, head dropped; every so often it falls a bit further and she jolts awake
  sleep: {
    loop: true,
    keys: [
      [18, { head: 0.1, mane: -0.12, bob: 2, arms: -0.3, blink: 1 }],
      [1, { head: 0.16, mane: -0.13, bob: 4, arms: -0.34, blink: 1 }],
      [10, { head: 0.21, mane: -0.15, bob: 5, arms: -0.36, blink: 1 }],
      [1, { head: 0.06, mane: -0.08, bob: 0, smear: [0, 8], arms: -0.18, blink: 0.15 }], // jolt
      [4, { head: 0.08, mane: -0.1, bob: 1, arms: -0.26, blink: 0.78 }],
    ],
  },

  // eye test cycle: natural blink, gaze left/right/up, and happy smiling closed eyes
  blink: {
    loop: true,
    fps: 24,
    keys: [
      [10, { bob: 0, eyeLook: [0, 0], blink: 0 }],
      [1, { blink: 0.45 }],
      [2, { blink: 1 }],
      [1, { blink: 0.35 }],
      [8, { blink: 0, eyeLook: [-0.85, -0.08], head: -0.04 }],
      [8, { blink: 0, eyeLook: [0.85, -0.08], head: 0.04 }],
      [6, { blink: 0, eyeLook: [0, -0.75], head: -0.02 }],
      [1, { blink: 0.55, eyeSmile: 1 }],
      [9, { blink: 0.96, eyeSmile: 1, bob: -2 }],
      [2, { blink: 0.3, eyeSmile: 0.5 }],
      [6, { blink: 0, eyeLook: [0, 0] }],
    ],
  },

  // ---- one-shot acts ----

  // little nods while the words come out, expressive syllable mouth beats
  talk: {
    priority: 0,
    keys: [
      [2, { head: 0.04, mane: 0.08, mouth: 0.78 }],
      [2, { head: 0.02, mane: 0.05, mouth: 0.22 }],
      [2, { head: 0.05, mane: 0.09, mouth: 0.94 }],
      [2, { head: 0, mane: 0.03, mouth: 0.42 }],
      [2, { head: 0.03, mane: 0.07, mouth: 0.68 }],
      [2, { head: 0, mane: 0.03, mouth: 0.08 }],
    ],
  },

  // friendly wave at you
  wave: {
    priority: 3,
    fps: 24,
    directional: true,
    keys: [
      [2, { sy: 0.95, sx: 1.03, bob: 2, reach: 0.3, long: 1.05, head: -0.04, mane: 0.05 }],
      [2, { sy: 1.04, sx: 0.98, bob: -2, reach: 0.8, long: 1.15, head: 0.08, mane: 0.12 }],
      [3, { sy: 1.02, sx: 0.98, bob: -4, reach: 1.35, long: 1.25, head: 0.16, mane: 0.18, tilt: 2, blink: 0.88, eyeSmile: 1 }],
      [3, { bob: -3, reach: 1.02, long: 1.18, head: 0.08, mane: 0.14, tilt: 1, blink: 0.82, eyeSmile: 1 }],
      [3, { bob: -4, reach: 1.38, long: 1.24, head: 0.18, mane: 0.18, tilt: 2.5, blink: 0.88, eyeSmile: 1 }],
      [3, { bob: -3, reach: 1.00, long: 1.18, head: 0.08, mane: 0.14, tilt: 1 }],
      [3, { bob: -4, reach: 1.38, long: 1.24, head: 0.18, mane: 0.18, tilt: 2.5 }],
      [3, { bob: -2, reach: 1.04, long: 1.16, head: 0.10, mane: 0.12, tilt: 1 }],
      [3, { bob: -3, reach: 1.34, long: 1.22, head: 0.16, mane: 0.16, tilt: 2 }],
      [3, { bob: -1, reach: 0.85, long: 1.12, head: 0.10, mane: 0.10, tilt: 1 }],
      [3, { bob: 1, reach: 0.35, long: 1.04, head: 0.05, mane: 0.04, tilt: 0.5 }],
      [2, { bob: 0, reach: 0.05, head: 0.02, mane: 0 }],
      [1, {}],
    ],
  },

  // the cocked head: anticipation the other way, a smear, then a long hold
  curious: {
    priority: 1,
    directional: true,
    keys: [
      [1, { head: -0.05, mane: 0.04 }],
      [1, { head: 0.12, mane: 0.15, tilt: 1, smear: [-12, 4], eyeLook: [0.45, -0.1] }],
      [10, { head: 0.19, mane: 0.14, tilt: 2, eyeLook: [0.65, -0.15] }],
      [6, { head: 0.16, mane: 0.1, tilt: 1.6, eyeLook: [0.5, -0.1] }],
      [1, { head: 0.07, tilt: 0.6 }],
    ],
  },

  // head snapping from one side to the other, held each time
  look: {
    priority: 1,
    keys: [
      [1, { head: 0.08, smear: [-8, 0], eyeLook: [0.75, 0] }],
      [8, { head: 0.16, eyeLook: [0.9, 0] }],
      [1, { head: 0, eyeLook: [0, 0] }],
      [1, { head: -0.08, smear: [8, 0], eyeLook: [-0.75, 0] }],
      [8, { head: -0.16, eyeLook: [-0.9, 0] }],
      [1, { head: -0.05, eyeLook: [-0.35, 0] }],
      [3, { head: 0, eyeLook: [0, 0] }],
    ],
  },

  // The satellite, the quiet way: a glint, a beat, she notices and snaps to it, her specks
  // catch its light, she reaches for it (slow-in: the drawings bunch up as the hand gets there)
  // and holds. It twinkles back. Her hand drops with a sigh.
  gaze: {
    priority: 1,
    directional: true,
    keys: [
      [3, {}, 'glint'],
      [1, { head: -0.05, bob: 1 }],
      [1, { head: 0.14, mane: 0.12, smear: [-8, 6] }, 'notice'],
      [6, { head: 0.2, mane: 0.1, hair: 0, bob: 0, eyeLook: [0.55, -0.75] }],
      [6, { head: 0.23, mane: 0.14, hair: 0, bob: 0, eyeLook: [0.65, -0.82] }, 'starlight'],
      [3, { head: 0.23, mane: 0.15, hair: 0, bob: 0, reach: 0.25, long: 1.1, eyeLook: [0.65, -0.82] }],
      [3, { head: 0.24, mane: 0.16, hair: 0, bob: 0, reach: 0.55, long: 1.2, eyeLook: [0.68, -0.85] }],
      [2, { head: 0.24, mane: 0.16, hair: 0, bob: -1, reach: 0.8, long: 1.3, eyeLook: [0.68, -0.85] }],
      [2, { head: 0.25, mane: 0.17, hair: 0, bob: -2, reach: 0.93, long: 1.35, eyeLook: [0.7, -0.88] }],
      [14, { head: 0.25, mane: 0.17, hair: 0, bob: -3, reach: 1, long: 1.38, eyeLook: [0.7, -0.88] }],
      [1, { head: 0.27, mane: 0.22, hair: 0, bob: -4, reach: 1.02, long: 1.42 }, 'glimmer'],
      [8, { head: 0.25, mane: 0.18, hair: 0, bob: -3, reach: 1, long: 1.38 }],
      [2, { head: 0.14, mane: 0.1, bob: -2, reach: 0.45, long: 1.15 }],
      [2, { head: 0.08, mane: 0.04, bob: -1, reach: 0.12, long: 1.03 }],
      [8, { head: 0.06, mane: -0.04, reach: -0.06 }], // a sigh
      [1, {}],
    ],
  },

  // The satellite, the whole way, after the season's ending: "could we make it up there?"
  // I.   Hush. The glint; her float stops dead and the white specks of her mane lift off,
  //      hanging over her like a sky of her own, linked up like a constellation.
  // II.  She snaps to it and reaches; her stars line up into a road from her fingers to it.
  // III. Anticipation: she sinks and coils, the mane bristles, sparks crawl out of her hand,
  //      cut-in on her eyes.
  // IV.  The red light goes up the road, she's lifted with it, it hits the satellite.
  // V.   It snaps and falls apart. Silence. Then the satellite twinkles back, twice.
  //      Her stars come home and her hand drops.
  uplink: {
    priority: 1,
    directional: true,
    keys: [
      [2, { hair: 0, bob: -2 }, 'glint'],
      [3, { hair: 0, bob: -2 }, 'stars'],
      [3, { hair: 0, bob: -2, mane: 0.05 }],
      [4, { hair: 0, bob: -2, mane: 0.1, head: 0.03 }],
      [1, { hair: 0, bob: -1, head: -0.06 }],
      [1, { hair: 0, bob: -2, head: 0.16, mane: 0.16, smear: [-8, 6] }, 'notice'],
      [5, { hair: 0, bob: -2, head: 0.22, mane: 0.14 }],
      [3, { hair: 0, bob: -2, head: 0.23, mane: 0.15, reach: 0.3, long: 1.15 }],
      [3, { hair: 0, bob: -2, head: 0.24, mane: 0.16, reach: 0.6, long: 1.3 }, 'align'],
      [2, { hair: 0, bob: -3, head: 0.25, mane: 0.17, reach: 0.85, long: 1.42 }],
      [2, { hair: 0, bob: -4, head: 0.25, mane: 0.18, reach: 0.96, long: 1.5 }],
      [9, { hair: 0, bob: -5, head: 0.25, mane: 0.18, reach: 1, long: 1.52 }],
      // the arm pulls back a little as she coils, then shoots out
      [1, { hair: 0, bob: 1, head: 0.24, mane: 0.26, reach: 0.98, long: 1.45, sy: 0.95, sx: 1.03 }, 'charge'],
      [2, { hair: 0, bob: 3, head: 0.23, mane: 0.32, reach: 0.98, long: 1.42, sy: 0.93, sx: 1.04 }],
      [2, { hair: 0, bob: 4, head: 0.23, mane: 0.38, reach: 0.99, long: 1.4, sy: 0.92, sx: 1.05 }],
      [2, { hair: 0, bob: 5, head: 0.22, mane: 0.44, reach: 1, long: 1.4, sy: 0.91, sx: 1.06, echo: [2, 0] }],
      [1, { hair: 0, bob: -10, head: 0.3, mane: 0.7, reach: 1.05, long: 1.78, sy: 1.14, sx: 0.9, echo: [10, -4], smear: [0, 14] }, 'surge'],
      [1, { hair: 0, bob: -16, head: 0.31, mane: 0.86, reach: 1.06, long: 1.7, sy: 1.06, sx: 0.96, echo: [16, -6] }],
      [2, { hair: 0, bob: -19, head: 0.3, mane: 0.8, reach: 1.06, long: 1.66, echo: [9, -3] }],
      [2, { hair: 0, bob: -19, head: 0.28, mane: 0.74, reach: 1.06, long: 1.62, echo: [4, -1] }],
      [5, { hair: 0, bob: -18, head: 0.28, mane: 0.62, reach: 1.05, long: 1.6 }],
      [1, { hair: 0, bob: -15, head: 0.27, mane: 0.5, reach: 1.03, long: 1.55, smear: [0, -8] }, 'break'],
      [7, { hair: 0, bob: -13, head: 0.26, mane: 0.36, reach: 1.02, long: 1.52 }],
      [1, { hair: 0, bob: -13, head: 0.29, mane: 0.4, reach: 1.03, long: 1.54 }, 'twinkle'],
      [4, { hair: 0, bob: -12, head: 0.28, mane: 0.32, reach: 1.02, long: 1.52 }],
      [1, { hair: 0, bob: -12, head: 0.29, mane: 0.34, reach: 1.02, long: 1.53 }, 'glimmer'],
      [7, { hair: 0, bob: -11, head: 0.27, mane: 0.28, reach: 1, long: 1.5 }],
      [2, { bob: -7, head: 0.2, mane: 0.2, reach: 0.7, long: 1.3 }, 'home'],
      [2, { bob: -4, head: 0.14, mane: 0.12, reach: 0.4, long: 1.12 }],
      [2, { bob: -1, head: 0.08, mane: 0.04, reach: 0.12, long: 1.03 }],
      [10, { bob: 1, head: 0.06, mane: -0.06, reach: -0.06 }], // a sigh
      [1, {}],
    ],
  },

  // Job done. Wind-up with the mane pulled in, a stretched smear frame, then the key pose:
  // arms flung up, mane exploding, held while the lines hit. She laughs, head shaking every
  // other drawing, then drops back down with a squash and a small overshoot. She only talks
  // (the "done" panel) once she's coming down, so nothing covers the key pose.
  victory: {
    priority: 4, // nothing cuts this one off
    fps: 24,
    directional: true,
    keys: [
      [3, { sy: 0.9, sx: 1.05, bob: 6, arms: -0.3, mane: -0.15 }],
      [3, { sy: 0.82, sx: 1.1, bob: 10, arms: -0.5, mane: -0.3, head: -0.04 }, 'gather'],
      [1, { sy: 1.24, sx: 0.85, bob: -16, arms: 0.55, mane: 0.45, smear: [0, 22], echo: [12, 0] }, 'launch'],
      [2, { sy: 1.1, sx: 0.94, bob: -30, arms: 1.45, mane: 0.85, echo: [20, -4] }, 'peak'],
      [10, { bob: -36, arms: 1.32, mane: 0.78, head: 0.05 }],
      [2, { bob: -34, arms: 1.18, mane: 0.7, head: -0.08, mouth: 0.88, blink: 0.94, eyeSmile: 1 }, 'laugh'],
      [2, { bob: -38, arms: 1.36, mane: 0.8, head: 0.08, mouth: 0.48, blink: 0.94, eyeSmile: 1 }],
      ...rep(4, [[2, { bob: -34, arms: 1.18, mane: 0.7, head: -0.08, mouth: 0.85, blink: 0.94, eyeSmile: 1 }], [2, { bob: -38, arms: 1.36, mane: 0.8, head: 0.08, mouth: 0.42, blink: 0.94, eyeSmile: 1 }]]),
      [2, { bob: -24, arms: 0.7, mane: 0.45, sy: 1.04 }, 'speak'],
      [2, { bob: -8, arms: 0.15, mane: 0.2, sy: 1.06, sx: 0.96, smear: [0, -12] }],
      [2, { bob: 3, arms: -0.15, mane: -0.06, sy: 0.88, sx: 1.08 }],
      [3, { bob: 1, arms: 0.05, sy: 0.97, sx: 1.02 }],
      [2, { arms: 0 }],
    ],
  },

  // The menace: arm pulled in, then jabbed at your pointer with a jolt of red lightning,
  // held while she grins, and dropped.
  zap: {
    priority: 2,
    fps: 24,
    directional: true,
    keys: [
      [3, { reach: 0.2, long: 0.9, head: -0.06, mane: 0.1, bob: 1 }],
      [1, { reach: 1, long: 1.6, head: 0.12, mane: 0.32, smear: [-10, 0], echo: [6, 0] }, 'zap'],
      [6, { reach: 1, long: 1.52, head: 0.14, mane: 0.26 }],
      [4, { reach: 0.96, long: 1.42, head: 0.18, mane: 0.2 }, 'grin'],
      [10, { reach: 0.9, long: 1.36, head: 0.2, mane: 0.16 }],
      [3, { reach: 0.5, long: 1.15, head: 0.14, mane: 0.08 }],
      [3, { reach: 0.15, head: 0.06 }],
      [1, {}],
    ],
  },

  // Showing you something, the way she'd do it in the show. Her head snaps to it, she coils
  // up leaning away with the arm cocked back behind her, then strikes: one stretched drawing
  // where her construct arm shoots out to more than twice its length, red lightning off the
  // fingertip and the reticle slamming onto it ('lock'). The arm recoils, overshoots, settles.
  point: {
    priority: 2,
    fps: 24,
    directional: true,
    keys: [
      [2, { head: 0.16, mane: 0.15, tilt: 1, smear: [-10, 2] }, 'spot'],
      [3, { head: 0.2, mane: 0.12, tilt: 1.5 }],
      [3, { reach: -0.45, long: 0.8, head: 0.12, tilt: -5, sy: 0.9, sx: 1.06, bob: 5, mane: -0.2 }],
      [2, { reach: -0.55, long: 0.75, head: 0.1, tilt: -6, sy: 0.86, sx: 1.08, bob: 7, mane: -0.28 }, 'coil'],
      [1, { reach: 0.9, long: 2.3, head: 0.24, tilt: 8, sx: 0.94, sy: 1.1, mane: 0.6, smear: [-18, 0], echo: [14, 0] }, 'lock'],
      [1, { reach: 1.08, long: 2, head: 0.22, tilt: 7, mane: 0.55, echo: [8, 0] }],
      [2, { reach: 1.02, long: 1.42, head: 0.19, tilt: 4, mane: 0.4 }],
      [2, { reach: 0.98, long: 1.58, head: 0.18, tilt: 3, mane: 0.3 }],
      [2, { reach: 1, long: 1.5, head: 0.17, tilt: 3, mane: 0.22 }],
    ],
  },

  // ...and held while she explains, leaning in: a jab at it now and then (two taps, like on a
  // screen), and a glance back at you before her eyes go back to it. A stance: it lasts until
  // the guide moves on.
  pointing: {
    loop: true,
    directional: true,
    keys: [
      [12, { reach: 1, long: 1.5, head: 0.17, mane: 0.16, tilt: 3 }],
      [1, { reach: 1.05, long: 1.8, head: 0.2, mane: 0.24, tilt: 4 }, 'tap'],
      [2, { reach: 1, long: 1.52, head: 0.18, mane: 0.18, tilt: 3 }],
      [1, { reach: 1.05, long: 1.8, head: 0.2, mane: 0.24, tilt: 4 }, 'tap'],
      [10, { reach: 1, long: 1.5, head: 0.17, mane: 0.16, tilt: 3, bob: -2 }],
      [1, { reach: 1, long: 1.5, head: 0.02, mane: 0.12, tilt: 2, smear: [10, 0] }],
      [8, { reach: 1, long: 1.5, head: -0.1, mane: 0.1, tilt: 2 }],
      [1, { reach: 1, long: 1.5, head: 0.12, mane: 0.16, tilt: 3, smear: [-10, 0] }],
      [8, { reach: 1, long: 1.5, head: 0.17, mane: 0.16, tilt: 3, bob: -1 }],
    ],
  },

  // Done showing: the line reels back into her finger and the arm is snapped back in.
  unpoint: {
    priority: 2,
    fps: 24,
    directional: true,
    keys: [
      [1, { reach: 0.6, long: 0.9, head: 0.08, tilt: -2, smear: [12, 0], mane: 0.1 }],
      [2, { reach: 0.1, long: 0.85, head: 0.04, tilt: -1 }],
      [2, { reach: -0.06, long: 1, tilt: 0 }],
      [1, {}],
    ],
  },

  // Folding herself away into her biochip: a little cock of the head at you, then the mane
  // and the arms pulled in tight, crouching small.
  fold: {
    priority: 3,
    fps: 24,
    keys: [
      [4, { head: 0.12, mane: 0.12 }],
      [2, { head: 0.06, mane: -0.18, arms: -0.5, sy: 0.93, sx: 1.04 }],
      [3, { mane: -0.36, arms: -0.72, sy: 0.84, sx: 1.08, bob: 4 }],
    ],
  },

  // Before she dives into the window she sits on: head cocked at it, the legs swing up, she
  // coils with the mane pulled in and the arms tucked, then stretches down into it.
  dive: {
    priority: 3,
    keys: [
      [1, { head: -0.05 }],
      [5, { head: 0.18, mane: 0.1, kickL: 0.1, kickR: 0.1 }],
      [2, { head: 0.22, mane: -0.15, sy: 0.9, sx: 1.06, kickL: 0.34, kickR: 0.34, arms: -0.6 }],
      [1, { head: 0.1, mane: -0.28, sy: 1.16, sx: 0.88, smear: [0, -14], arms: -0.7 }],
    ],
  },

  // The other minds in her: her green and red copies pull away from her, hang there
  // flickering, and snap back in.
  split: {
    priority: 3,
    fps: 24,
    keys: [
      [2, { echo: [3, 0], mane: 0.1 }],
      [2, { echo: [10, -2], mane: 0.18, head: 0.05 }],
      [2, { echo: [22, -4], mane: 0.22, head: -0.06 }, 'minds'],
      [6, { echo: [34, -5], mane: 0.24, head: 0.06, bob: -3 }],
      [2, { echo: [41, -6], mane: 0.26, head: -0.05, bob: -3 }],
      [6, { echo: [36, -5], mane: 0.24, head: 0.07, bob: -3 }],
      [1, { echo: [12, 0], sx: 1.08, sy: 0.94, bob: -1 }, 'snap'],
      [1, { sx: 0.96, sy: 1.04, mane: 0.3 }],
      [3, { mane: 0.1 }],
      [1, {}],
    ],
  },

  // bristling, flickering, arms flared, leaning toward you; she stares with all her eyes
  alarm: {
    priority: 2,
    directional: true,
    keys: [
      [1, { mane: 0.34, head: 0.1, tilt: 3, arms: 0.36 }, 'stare'],
      [1, { mane: 0.12, head: 0.1, tilt: 3, arms: 0.24 }],
      ...rep(14, [[1, { mane: 0.34, head: 0.1, tilt: 3, arms: 0.36 }], [1, { mane: 0.12, head: 0.1, tilt: 3, arms: 0.24 }]]),
    ],
  },

  // knocked back by a failure, arms snapped in
  flinch: {
    priority: 2,
    keys: [
      [2, { head: 0.22, tilt: 4, sx: 0.92, sy: 1.06, mane: -0.12, bob: 5, smear: [-10, 0], arms: -0.32, mouth: 0.56, blink: 0.94 }],
      [5, { head: 0.18, tilt: 3.4, mane: -0.1, bob: 4, arms: -0.22, mouth: 0.34, blink: 0.86 }],
      [1, { head: 0.09, tilt: 1.5, bob: 2, arms: -0.08, mouth: 0.12, blink: 0.35 }],
    ],
  },

  // turnaround: the flat cut-out squashes to a sliver and comes back mirrored
  turn: {
    priority: 3,
    fps: 24,
    flip: true,
    keys: [
      [1, { sx: 0.7, sy: 1.02, echo: [6, 0], arms: -0.1 }],
      [1, { sx: 0.25, sy: 1.04, echo: [10, 0], mane: 0.2, arms: -0.2 }],
      [1, { sx: -0.25, sy: 1.04, echo: [10, 0], mane: 0.2, arms: -0.2 }],
      [1, { sx: -0.7, sy: 1.02, arms: -0.1 }],
      [2, { sx: -1, arms: 0.04 }],
    ],
  },

  // a full spin on ones, arms thrown out, afterimages flying
  spin: {
    priority: 3,
    fps: 24,
    keys: [
      [2, { sy: 0.92, sx: 1.05, bob: 3, arms: -0.2 }], // wind-up
      [1, { sx: 0.7, echo: [8, 0], mane: 0.25, arms: 0.15 }],
      [1, { sx: 0.2, echo: [14, 0], mane: 0.35, bob: -4, arms: 0.28 }],
      [1, { sx: -0.3, echo: [14, 0], mane: 0.35, bob: -6, arms: 0.3 }],
      [1, { sx: -0.75, echo: [10, 0], mane: 0.3, bob: -6, arms: 0.3 }],
      [1, { sx: -1, echo: [6, 0], bob: -6, arms: 0.28 }],
      [1, { sx: -0.75, echo: [10, 0], mane: 0.3, bob: -5, arms: 0.3 }],
      [1, { sx: -0.3, echo: [14, 0], mane: 0.35, bob: -4, arms: 0.3 }],
      [1, { sx: 0.2, echo: [14, 0], mane: 0.35, bob: -2, arms: 0.25 }],
      [1, { sx: 0.7, echo: [8, 0], mane: 0.25, arms: 0.15 }],
      [2, { sx: 1.06, sy: 0.95, mane: 0.15, arms: -0.06 }], // overshoot
      [1, { sx: 1 }],
    ],
  },

  // a hop in place: crouch, stretch, hang at the top with the arms up, squash on landing
  hop: {
    priority: 3,
    fps: 24,
    keys: [
      [3, { sy: 0.86, sx: 1.08, bob: 6, mane: -0.08, arms: -0.3 }],
      [1, { sy: 1.18, sx: 0.9, bob: -10, smear: [0, 16], arms: 0.4 }],
      [2, { sy: 1.08, sx: 0.95, bob: -32, mane: 0.15, arms: 0.55 }],
      [4, { bob: -42, mane: 0.3, arms: 0.6 }],
      [2, { sy: 1.06, bob: -26, mane: 0.2, arms: 0.35 }],
      [1, { sy: 1.12, sx: 0.92, bob: -8, smear: [0, -14], arms: 0.15 }],
      [2, { sy: 0.82, sx: 1.12, bob: 5, mane: -0.1, arms: -0.28 }],
      [2, { sy: 0.94, sx: 1.04, bob: 2, arms: 0.06 }],
      [1, {}],
    ],
  },

  // landing after a fall: deep impact absorption with knee bend, spring recoil, and settle
  land: {
    priority: 3,
    fps: 24,
    keys: [
      // 1. High-impact contact: deep knee crouch, hands brace on ground, mane compressed downward
      [2, { sy: 0.62, sx: 1.34, bob: 8, mane: -0.32, arms: -0.55, sit: 0.38, kickL: 0.35, kickR: 0.35, head: 0.16, smear: [0, 10] }, 'land_impact'],
      // 2. Shock absorption hold: absorbing the kinetic energy
      [2, { sy: 0.72, sx: 1.24, bob: 6, mane: -0.22, arms: -0.45, sit: 0.30, kickL: 0.25, kickR: 0.25, head: 0.12 }],
      // 3. Spring rebound: popping up past rest height with upward mane follow-through
      [3, { sy: 1.10, sx: 0.93, bob: -6, mane: 0.25, hair: 2.0, arms: 0.22, sit: 0, head: -0.06 }],
      // 4. Secondary recoil: gentle secondary compression
      [2, { sy: 0.95, sx: 1.03, bob: 2, mane: -0.08, hair: -1.0, arms: -0.08, head: 0.02 }],
      // 5. Settling back into neutral standing posture
      [2, { sy: 1.01, sx: 0.99, bob: -1, mane: 0.04, arms: 0.04 }],
      [1, {}],
    ],
  },

  // plopping down on a window ledge
  plop: {
    priority: 3,
    fps: 24,
    keys: [
      // 1. Hands hit sill, legs swing forward, mane compressed
      [2, { sy: 0.80, sx: 1.18, bob: 4, mane: -0.22, kickL: 0.48, kickR: 0.48, arms: -0.58, head: 0.12, smear: [0, 6] }],
      // 2. Catch & recoil: torso rebounds upright, legs swing outward
      [2, { sy: 1.08, sx: 0.95, bob: -3, mane: 0.18, kickL: 0.32, kickR: 0.35, arms: -0.36, head: -0.06 }],
      // 3. Finding balance on the ledge
      [2, { sy: 0.96, sx: 1.02, bob: 1, mane: -0.06, kickL: 0.18, kickR: 0.12, arms: -0.44, head: 0.04 }],
      // 4. Settled comfortably on ledge
      [2, { sy: 1.02, sx: 0.98, kickL: 0.22, kickR: 0.02, arms: -0.40 }],
      [1, {}],
    ],
  },

  // while falling: expressive anime flailing, legs paddling, mane billowing in the updraft, air turbulence
  fall: {
    loop: true,
    fps: 24,
    keys: [
      // 1. Left arm flails high into updraft, right arm reaches wide, left leg extends forward
      [2, { sy: 1.14, sx: 0.90, bob: -4, mane: 0.48, hair: -3.5, head: 0.08, armL: 1.15, armR: 0.52, longL: 1.08, kickL: 0.38, kickR: -0.18, smear: [0, -16] }],
      // 2. Air churn: arms crossing, knees switching through center
      [2, { sy: 1.11, sx: 0.92, bob: -1, mane: 0.54, hair: -1.0, head: 0.03, armL: 0.88, armR: 0.78, longL: 1.02, longR: 1.02, kickL: 0.15, kickR: 0.12, smear: [0, -18] }],
      // 3. Right arm thrusts high into wind, left arm balances, right leg kicks outward
      [2, { sy: 1.15, sx: 0.89, bob: -3, mane: 0.46, hair: 3.5, head: -0.07, armL: 0.48, armR: 1.20, longR: 1.08, kickL: -0.16, kickR: 0.42, smear: [0, -16] }],
      // 4. Right arm sweeping down, left arm rising, hair whips through center
      [2, { sy: 1.12, sx: 0.91, bob: 0, mane: 0.50, hair: 1.2, head: -0.02, armL: 0.75, armR: 0.85, longL: 1.02, kickL: 0.12, kickR: 0.18, smear: [0, -14] }],
      // 5. Updraft surge: strong gust sweeps both arms high, mane flares violently, both legs trailing
      [2, { sy: 1.18, sx: 0.87, bob: -6, mane: 0.60, hair: -2.0, head: 0.05, armL: 1.22, armR: 1.16, longL: 1.10, longR: 1.10, kickL: 0.28, kickR: 0.28, smear: [0, -22] }],
      // 6. Fighting the drag: arms tucking inward slightly, panic kick
      [2, { sy: 1.13, sx: 0.91, bob: -2, mane: 0.52, hair: 2.5, head: -0.04, armL: 0.95, armR: 0.62, kickL: 0.42, kickR: -0.12, smear: [0, -16] }],
      // 7. Frantic flutter: alternating paddle, arms swapping rapidly
      [2, { sy: 1.12, sx: 0.92, bob: 1, mane: 0.45, hair: -2.5, head: 0.06, armL: 0.58, armR: 1.02, longR: 1.04, kickL: -0.12, kickR: 0.36, smear: [0, -14] }],
      // 8. Returning to top of cycle, stabilizing for next surge
      [2, { sy: 1.14, sx: 0.90, bob: -2, mane: 0.52, hair: 0.5, head: 0.02, armL: 0.92, armR: 0.68, kickL: 0.22, kickR: 0.08, smear: [0, -16] }],
    ],
  },

  // leaping off a wall into the air with momentum
  wall_leap: {
    priority: 3,
    fps: 24,
    directional: true,
    keys: [
      // 1. Coil against wall (anticipation)
      [3, { sy: 0.84, sx: 1.12, bob: 5, tilt: 10, arms: -0.35, mane: 0.18, kickL: 0.38, kickR: 0.38, sit: 0.28 }, 'coil'],
      // 2. Explode off wall (launch)
      [1, { sy: 1.22, sx: 0.88, bob: -18, tilt: -14, arms: 0.75, mane: 0.5, smear: [16, -10], echo: [10, 0] }, 'launch'],
      // 3. Air travel arc
      [2, { sy: 1.1, sx: 0.94, bob: -28, tilt: -10, arms: 0.9, mane: 0.4, echo: [6, 0] }],
      [3, { sy: 1.02, sx: 0.98, bob: -24, tilt: -6, arms: 0.6, mane: 0.25 }],
      [2, { arms: 0.2, tilt: 0 }],
      [1, {}],
    ],
  },

  // leaping off wall with a full 360-degree somersault tuck (front flip)
  wall_leap_flip: {
    priority: 3,
    fps: 24,
    directional: true,
    keys: [
      // 1. Deep coil against wall (anticipation)
      [3, { sy: 0.8, sx: 1.15, bob: 6, tilt: 14, arms: -0.4, mane: 0.2, kickL: 0.42, kickR: 0.42, sit: 0.3 }, 'coil'],
      // 2. Powerful launch kick off wall
      [1, { sy: 1.28, sx: 0.85, bob: -20, tilt: -20, arms: 0.82, mane: 0.55, smear: [20, -12], echo: [14, 0] }, 'launch'],
      // 3. Tuck into tight somersault ball while rotating 360 deg
      [2, { sy: 0.82, sx: 0.82, bob: -36, tilt: -90, arms: -0.65, kickL: 0.55, kickR: 0.55, mane: 0.4, smear: [16, -14], echo: [10, 0] }],
      [2, { sy: 0.78, sx: 0.78, bob: -44, tilt: -180, arms: -0.72, kickL: 0.62, kickR: 0.62, mane: -0.3, echo: [8, 0] }],
      [2, { sy: 0.82, sx: 0.82, bob: -40, tilt: -270, arms: -0.55, kickL: 0.45, kickR: 0.45, mane: 0.25, echo: [6, 0] }],
      // 4. Open up from flip into flight arc
      [2, { sy: 1.12, sx: 0.9, bob: -30, tilt: -360, arms: 0.6, mane: 0.35, smear: [12, -4] }],
      [2, { sy: 1.02, sx: 0.98, bob: -20, tilt: 0, arms: 0.3, mane: 0.2 }],
      [1, {}],
    ],
  },

  // leaping off wall with a corkscrew barrel roll (horizontal spin with echoes)
  wall_leap_spin: {
    priority: 3,
    fps: 24,
    directional: true,
    keys: [
      // 1. Coil against wall
      [3, { sy: 0.82, sx: 1.14, bob: 5, tilt: 10, arms: -0.35, mane: 0.18, kickL: 0.38, kickR: 0.38, sit: 0.28 }, 'coil'],
      // 2. Launch off wall with lateral spin impulse
      [1, { sy: 1.24, sx: 0.88, bob: -18, tilt: -12, arms: 0.72, mane: 0.5, smear: [18, -10], echo: [12, 0] }, 'launch'],
      // 3. Corkscrew spin frames (sx flipping back & forth with afterimages)
      [1, { sx: 0.4, sy: 1.05, bob: -30, tilt: -8, echo: [16, 0], mane: 0.4, arms: 0.35 }],
      [1, { sx: -0.3, sy: 1.05, bob: -34, tilt: -8, echo: [18, 0], mane: 0.45, arms: 0.4 }],
      [1, { sx: -1.0, sy: 1.02, bob: -32, tilt: -6, echo: [14, 0], mane: 0.4, arms: 0.35 }],
      [1, { sx: -0.3, sy: 1.02, bob: -28, tilt: -6, echo: [16, 0], mane: 0.35, arms: 0.3 }],
      [1, { sx: 0.4, sy: 1.04, bob: -24, tilt: -4, echo: [12, 0], mane: 0.3, arms: 0.25 }],
      // 4. Stabilize into landing flight
      [2, { sx: 1.05, sy: 0.98, bob: -18, tilt: -2, mane: 0.2, arms: 0.15 }],
      [1, {}],
    ],
  },

  // leaping off wall with a streamlined superhero dive glide
  wall_leap_dive: {
    priority: 3,
    fps: 24,
    directional: true,
    keys: [
      // 1. Low spring coil
      [3, { sy: 0.8, sx: 1.15, bob: 6, tilt: 12, arms: -0.4, mane: 0.2, kickL: 0.4, kickR: 0.4, sit: 0.3 }, 'coil'],
      // 2. Rocket explosion off wall
      [1, { sy: 1.34, sx: 0.8, bob: -15, tilt: -28, arms: 0.95, long: 1.32, mane: 0.6, smear: [26, -10], echo: [16, 0] }, 'launch'],
      // 3. Superman dive flight: streamlined body, forward reaching claws
      [3, { sy: 1.25, sx: 0.85, bob: -26, tilt: -24, arms: 0.9, long: 1.26, mane: 0.5, echo: [12, 0] }],
      [3, { sy: 1.15, sx: 0.9, bob: -24, tilt: -18, arms: 0.8, long: 1.16, mane: 0.35 }],
      [2, { sy: 1.05, sx: 0.95, bob: -18, tilt: -10, arms: 0.4, mane: 0.2 }],
      [1, {}],
    ],
  },

  // playful tap/poke toward a UI element during a click action
  tap: {
    priority: 2,
    fps: 24,
    directional: true,
    keys: [
      [2, { sy: 0.90, sx: 1.07, bob: 4, tilt: -4, reach: -0.22, long: 0.9, mane: -0.1 }],
      [1, { sy: 1.12, sx: 0.92, bob: -10, tilt: 7, reach: 0.96, long: 1.55, mane: 0.35, smear: [-10, -4] }, 'action_tap'],
      [2, { sy: 1.04, sx: 0.97, bob: -6, tilt: 5, reach: 1.02, long: 1.48, mane: 0.25 }],
      [2, { sy: 0.95, sx: 1.04, bob: 2, tilt: 1, reach: 0.42, long: 1.1 }],
      [2, { sy: 1.01, sx: 0.99, bob: 0, tilt: 0, reach: 0.05, long: 1 }],
      [1, {}],
    ],
  },

  // brisk dual-paw typing motion while injecting text into an input
  typing: {
    priority: 2,
    fps: 24,
    directional: true,
    keys: [
      ...rep(3, [
        [2, { head: 0.09, tilt: 3, bob: 1, armL: 0.52, armR: 0.16, mane: 0.12, sy: 0.98, sx: 1.02 }, 'type_tick'],
        [2, { head: 0.11, tilt: 3.5, bob: -1, armL: 0.16, armR: 0.56, mane: 0.16, sy: 1.01, sx: 0.99 }],
      ]),
      [2, { head: 0.04, tilt: 1, bob: 0, armL: 0.08, armR: 0.08 }],
      [1, {}],
    ],
  },

  // puzzled double head-tilt when an action fails, is stale, or is blocked
  confused: {
    priority: 2,
    directional: true,
    keys: [
      [2, { head: -0.14, tilt: -3, mane: 0.18, arms: 0.22, bob: -2 }, 'action_confused'],
      [4, { head: -0.18, tilt: -4, mane: 0.14, arms: 0.18, bob: -1 }],
      [1, { head: 0.12, tilt: 3, mane: 0.24, smear: [-8, 0], arms: 0.26 }],
      [5, { head: 0.18, tilt: 4, mane: 0.16, arms: 0.15 }],
      [2, { head: 0.06, tilt: 1, mane: 0.04 }],
      [1, {}],
    ],
  },

  // losing balance when a perched window is yanked, resized, or vanishes from under her
  lose_balance: {
    priority: 2,
    fps: 24,
    directional: true,
    keys: [
      [2, { sy: 1.08, sx: 0.93, bob: -6, tilt: -18, armL: 1.05, armR: 0.45, kickL: 0.48, kickR: -0.15, mane: 0.35, head: -0.14, smear: [10, -6] }, 'trip_slip'],
      [2, { sy: 1.12, sx: 0.91, bob: -10, tilt: 16, armL: 0.52, armR: 1.15, kickL: -0.12, kickR: 0.52, mane: 0.45, head: 0.12, smear: [-10, -8] }],
      [2, { sy: 1.14, sx: 0.90, bob: -4, tilt: -8, armL: 1.12, armR: 0.95, kickL: 0.32, kickR: 0.28, mane: 0.50, head: -0.06 }],
    ],
  },

  // tripping & slipping while walking: foot skids out, body tilts back into air, thumps down hard
  trip: {
    priority: 3,
    fps: 24,
    directional: true,
    keys: [
      // 1. Slip: front foot skids forward, torso violently pitches back
      [2, { kickL: 0.72, kickR: -0.28, armL: 0.95, armR: 0.75, bob: 2, tilt: -24, sy: 1.08, sx: 0.94, smear: [16, 4], head: -0.15 }, 'trip_slip'],
      // 2. Air panic: completely loses balance, airborne and flailing
      [2, { kickL: 0.88, kickR: 0.22, armL: 1.15, armR: 0.95, bob: -16, tilt: -46, sy: 1.14, sx: 0.9, smear: [12, -8], mane: 0.45, head: -0.22 }],
      [2, { kickL: 0.45, kickR: 0.82, armL: 0.75, armR: 1.12, bob: -12, tilt: -62, sy: 1.06, sx: 0.96, mane: 0.35, head: -0.26 }],
      // 3. Impact: slams flat onto floor, squashed down
      [2, { kickL: 0.2, kickR: 0.2, sit: 0.38, arms: -0.45, bob: 8, tilt: -14, sy: 0.72, sx: 1.28, mane: -0.25, smear: [0, 8], blink: 0.96 }, 'trip_impact'],
      // 4. Dazed / rubbing head, "ouch" moment
      [10, { kickL: 0.16, kickR: 0.16, sit: 0.32, arms: -0.38, bob: 6, tilt: -8, sy: 0.82, sx: 1.18, head: 0.2, mane: -0.15, blink: 0.82 }],
      [10, { kickL: 0.1, kickR: 0.1, sit: 0.25, arms: -0.25, bob: 5, tilt: 5, sy: 0.88, sx: 1.12, head: -0.16, mane: 0.05 }],
      // 5. Shake it off, slowly push back up to standing
      [6, { kickL: 0.05, kickR: 0.05, sit: 0.15, arms: -0.1, bob: 3, tilt: 2, sy: 0.95, sx: 1.04, head: 0.05 }],
      [3, { bob: 1, sy: 0.98, sx: 1.01 }],
      [1, {}],
    ],
  },
};

export class Player {
  constructor(name, { dir = 0, reach = 1, at = performance.now() } = {}) {
    this.name = name;
    this.act = ACTS[name];
    this.dir = dir;
    this.reach = reach;
    this.start = at;
    this.total = this.act.keys.reduce((n, [hold]) => n + hold, 0);
  }

  get priority() {
    return this.act.priority ?? 0;
  }

  // The drawing on screen at `now` ({ pose, index, cue }), or null once a one-shot act is over.
  sample(now) {
    const fps = this.act.fps || SHEET_FPS;
    let f = Math.floor((now - this.start) / (1000 / fps));
    if (f >= this.total) {
      if (!this.act.loop) return null;
      f %= this.total;
    }
    const { keys } = this.act;
    for (let i = 0; i < keys.length; i++) {
      const [hold, pose, cue] = keys[i];
      if (f < hold) return { pose, index: i, cue };
      f -= hold;
    }
    return null;
  }

  // Turn a drawing into plain fields: mirror it toward the act's direction (`facing` maps
  // screen to sprite space) and spell out arms / reach as armL / armR.
  resolve(pose, facing) {
    const out = { ...pose };
    const lean = this.act.directional && this.dir ? this.dir * facing : 0;
    if (lean) {
      if (pose.head !== undefined) out.head = pose.head * lean;
      if (pose.tilt !== undefined) out.tilt = pose.tilt * this.dir;
      if (pose.smear) out.smear = [pose.smear[0] * lean, pose.smear[1]];
      if (pose.echo) out.echo = [pose.echo[0] * lean, pose.echo[1]];
      if (pose.eyeLook) out.eyeLook = [pose.eyeLook[0] * lean, pose.eyeLook[1]];
      if (lean < 0) {
        if (pose.armL !== undefined && pose.armR !== undefined) {
          out.armL = pose.armR;
          out.armR = pose.armL;
        }
        if (pose.longL !== undefined && pose.longR !== undefined) {
          out.longL = pose.longR;
          out.longR = pose.longL;
        }
        if (pose.kickL !== undefined && pose.kickR !== undefined) {
          out.kickL = pose.kickR;
          out.kickR = pose.kickL;
        }
      }
    }
    if (pose.arms !== undefined) {
      out.armL = pose.arms;
      out.armR = pose.arms;
    }
    if (pose.reach !== undefined) {
      // the left arm of the sprite points to sprite-left; reach can follow a moving target
      const scale = typeof this.reach === 'function' ? this.reach() : this.reach;
      out[lean < 0 ? 'armL' : 'armR'] = pose.reach * scale;
    }
    if (pose.long !== undefined) out[lean < 0 ? 'longL' : 'longR'] = pose.long;
    delete out.arms;
    delete out.reach;
    delete out.long;
    return out;
  }
}
