import type { Cast } from './Crowd';

/**
 * Who is in the room (see WORLD_DESIGN.md) and what each of them has come to see. The visitor turns round and finds, from near
 * to far: empty floor, somebody strolling past, the bench, and a family in front of the large painting.
 */
export const CAST: Cast[] = [
  // father and son: the boy points at something in the large painting, the father follows with his eyes
  {
    model: 'child',
    stops: [{ at: [0.62, 7.05], look: [0.2, 10], clip: 'point', stay: [60, 60] }],
    start: 3.2,
    pace: 0.6,
    height: 1,
    sync: 'family',
    priority: 0,
  },
  {
    model: 'man',
    stops: [{ at: [-0.12, 7.35], look: [0.2, 10], clip: 'follow', stay: [60, 60] }],
    start: 3.2,
    pace: 0.8,
    height: 1,
    sync: 'family',
    priority: 0,
  },
  {
    model: 'woman1',
    stops: [
      { at: [1.55, 7.45], look: [0.4, 10], clip: 'admire', stay: [26, 38] },
      { at: [3.75, 8.05], look: [4.4, 10], clip: 'admire', stay: [12, 18] },
      { at: [2.9, 6.2], look: [0.4, 10], clip: 'stand', stay: [6, 9] },
    ],
    start: 5.5,
    pace: 0.78,
    height: 1,
    priority: 1,
  },
  // reads the label, then steps back to take in the whole picture
  {
    model: 'elder',
    stops: [
      { at: [-5.75, -0.55], look: [-7, -0.95], clip: 'read', stay: [20, 28] },
      { at: [-4.85, 0.35], look: [-7, 0.2], clip: 'admire', stay: [13, 19] },
      { at: [-5.6, 2.15], look: [-7, 2.2], clip: 'read', stay: [9, 13] },
    ],
    start: 6,
    pace: 0.58,
    height: 1,
    priority: 0,
  },
  // two friends talking about a painting
  {
    model: 'woman2',
    stops: [{ at: [-4.75, 6.05], look: [-7, 6.4], clip: 'talk', stay: [60, 60] }],
    start: 1,
    pace: 0.8,
    height: 1.02,
    sync: 'pair',
    priority: 0,
  },
  {
    model: 'man',
    stops: [{ at: [-4.7, 6.95], look: [-7, 6.6], clip: 'listen', stay: [60, 60] }],
    start: 1,
    pace: 0.8,
    height: 0.97,
    dye: 0x34453a,
    sync: 'pair',
    priority: 1,
  },
  {
    model: 'woman1',
    stops: [{ at: [1.42, 5.02], look: [1.42, 9], clip: 'sit', stay: [60, 60] }],
    start: 2,
    pace: 0.8,
    height: 0.98,
    dye: 0x2f5557,
    priority: 0,
  },
  // strolls from picture to picture, always behind the others
  {
    model: 'woman2',
    from: [2.9, 3.35],
    stops: [
      { at: [-4.75, 3.35], look: [-7, 3.1], clip: 'admire', stay: [11, 16] },
      { at: [-3.95, 8.0], look: [-4.2, 10], clip: 'admire', stay: [10, 15] },
      { at: [-1.75, 5.55], look: [0.2, 10], clip: 'stand', stay: [5, 8] },
      { at: [3.55, 3.3], look: [7, 1.0], clip: 'stand', stay: [6, 9] },
    ],
    start: 0,
    pace: 0.86,
    height: 0.98,
    dye: 0x7b92a8,
    scarf: 0xb9a78c,
    hair: 0x4a2c1c,
    priority: 0,
  },
  // takes a photograph and lowers the phone
  {
    model: 'man',
    stops: [
      { at: [4.75, 8.5], look: [7, 8.4], clip: 'photo', stay: [24, 24] },
      { at: [4.1, 6.9], look: [4.4, 10], clip: 'admire', stay: [11, 16] },
    ],
    start: 2.6,
    pace: 0.82,
    height: 1.02,
    dye: 0x5b4332,
    phone: true,
    priority: 1,
  },
  {
    model: 'staff',
    stops: [
      { at: [6.1, 3.05], look: [1, 4.6], clip: 'guard', stay: [20, 27] },
      { at: [6.1, 6.95], look: [1, 5.5], clip: 'guard', stay: [14, 20] },
      { at: [8.6, 3.0], look: [12.5, 5.5], clip: 'guard', stay: [10, 14] },
    ],
    start: 0,
    pace: 0.8,
    height: 1,
    priority: 0,
  },
  {
    model: 'elder',
    stops: [
      { at: [11.7, 5.3], look: [14, 5.4], clip: 'admire', stay: [22, 30] },
      { at: [11.6, 8.0], look: [14, 8.2], clip: 'stand', stay: [12, 17] },
    ],
    start: 4,
    pace: 0.6,
    height: 1.01,
    dye: 0x3f4d3c,
    priority: 1,
  },
  // comes and goes between the two rooms
  {
    model: 'woman1',
    from: [9.6, 6.4],
    stops: [
      { at: [4.75, 1.75], look: [7, 0.5], clip: 'admire', stay: [13, 19] },
      { at: [11.3, 2.35], look: [14, 2.2], clip: 'admire', stay: [11, 16] },
      { at: [9.4, 7.2], look: [14, 8.2], clip: 'stand', stay: [6, 10] },
    ],
    start: 0,
    pace: 0.84,
    height: 1.01,
    dye: 0x3b3e48,
    priority: 1,
  },
  {
    model: 'woman2',
    stops: [{ at: [5.15, 0.45], look: [7, 0.3], clip: 'listen', stay: [60, 60] }],
    start: 3,
    pace: 0.8,
    height: 0.96,
    dye: 0xa79a88,
    scarf: 0x5e2a33,
    hair: 0x7a7674,
    priority: 2,
  },
];

/** The first `n` by priority, in the order of the list. */
export const castOf = (n: number): Cast[] =>
  CAST.map((c, i) => ({ c, i }))
    .sort((a, b) => a.c.priority - b.c.priority || a.i - b.i)
    .slice(0, n)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.c);
