// Move definitions: each move is a chain of GrappleMap transitions (ids = order in GrappleMap.txt,
// printed by `node tools/explore.mjs <regex>`). `expect` guards against the database being reordered.
// cues[].at = keyframe index (0-based, in the chained sequence) where that cue's phase starts.
// role = which athlete the cues are written for. White is always the athlete who starts on top
// (swapColors flips GrappleMap's player order when its player 1 is the one on top).
// yaw = default camera azimuth offset in degrees (data is never rotated by it).
export const MOVES = [
  { id: 'kimura-half', chip: 'Kimura', title: 'Kimura · Half guard', role: 'top', yaw: -70,
    chain: [{ id: 218, expect: 'bottom shoots for underhook' }, { id: 1184, expect: 'top blocks with elbow' }, { id: 1185, expect: 'kimura' }],
    cues: [
      { at: 0, text: 'Stay heavy as they turn in to you' },
      { at: 2, text: 'Block the underhook with your elbow' },
      { at: 4, text: 'Drive them flat and catch the wrist' },
      { at: 10, text: 'Lock the figure-four, drop to your hip' } ] },
  { id: 'kimura-closed', chip: 'Guard kimura', title: 'Kimura · Closed guard', role: 'bottom', yaw: 0,
    chain: [{ id: 850, expect: 'sit up' }, { id: 854, expect: 'kimura' }, { id: 102, expect: 'finish' }],
    cues: [
      { at: 0, text: 'Sit up into the posted arm' },
      { at: 4, text: 'Reach over and lock the figure-four' },
      { at: 7, text: 'Fall back, turn the arm behind them' } ] },
  { id: 'triangle', chip: 'Triangle', title: 'Triangle · Closed guard', role: 'bottom', yaw: -40,
    chain: [{ id: 76, expect: 'double swim inside' }, { id: 422, expect: 'clamp' }, { id: 77, expect: 'threaten triangle' }, { id: 78, expect: 'lock' }],
    cues: [
      { at: 0, text: 'Swim both hands inside their arms' },
      { at: 2, text: 'Pull them down and clamp the arm' },
      { at: 6, text: 'Shoot your leg over the shoulder' },
      { at: 9, text: 'Lock your ankle behind your knee' } ] },
  { id: 'armbar', chip: 'Armbar', title: 'Armbar · Knee on belly', role: 'top', yaw: 0,
    chain: [{ id: 458, expect: 'arm bar' }],
    cues: [
      { at: 0, text: 'Post a hand and lift your hips' },
      { at: 3, text: 'Step around the head' },
      { at: 5, text: 'Sit down hugging the arm' },
      { at: 7, text: 'Lie back and extend the arm' } ] },
  { id: 'back-take', chip: 'Back take', title: 'Back take · Turtle', role: 'top', yaw: -100, swapColors: true,
    chain: [{ id: 174, expect: 'acquire seatbelt' }, { id: 204, expect: 'first hook' }, { id: 205, expect: 'secure far hook' }],
    cues: [
      { at: 0, text: 'Reach around for the seatbelt grip' },
      { at: 4, text: 'Step in the near hook' },
      { at: 7, text: 'Roll to your side, set the far hook' } ] },
];
