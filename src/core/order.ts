import FIRST from './first.json';
import { NEED, type Need } from './Net';

/**
 * Every file of the piece in the order in which it will be unpacked. The whole list is written down at the start, so the network
 * works through it while the processor builds; without it each model would only be asked for once the one before was in place.
 * tests/loading.test.ts keeps it complete.
 */
export const ORDER: readonly (readonly [Need, 'models' | 'textures' | 'binary', readonly string[]])[] = [
  [NEED.picture, 'models', FIRST.models],
  [NEED.picture, 'textures', FIRST.textures],
  [NEED.hall, 'models', ['museum_room']],
  [
    NEED.hall,
    'textures',
    ['lm_room', 'oakfloor_n', 'oakfloor_r', 'art_p1', 'art_p2', 'art_p3', 'art_p4', 'art_p5', 'art_p6', 'art_p7', 'art_p8'],
  ],
  // the people follow here: how many there are depends on the quality (App.fetchAhead)
  [
    NEED.home,
    'textures',
    ['snow_n', 'flag_c', 'flag_n', 'plank_c', 'plank_n', 'plank_r', 'beam_c', 'beam_n', 'beam_r', 'stone_c', 'stone_n']
      .concat(['redplank_c', 'redplank_n', 'redplank_r', 'plaster_c', 'plaster_n', 'bark_c', 'bark_n', 'knit_c', 'knit_n'])
      .concat(['sprig', 'frost', 'ice_c', 'ice_n', 'ground', 'env_village']),
  ],
  [NEED.home, 'models', ['home', 'armchair', 'nook', 'trees', 'cat_lo', 'cat']],
  [NEED.home, 'textures', ['cat_c']],
  [NEED.home, 'binary', ['land.bin']],
  [NEED.village, 'models', ['houses', 'props', 'loco', 'stall', 'snowman', 'church', 'nativity']],
  [NEED.far, 'models', ['deer', 'rabbit', 'cottage1']],
  [NEED.far, 'textures', ['card-notext', 'card-nocat']],
  [NEED.far, 'binary', ['card-textpoints.bin']],
  // Santa only sets off once somebody looks at the sky for a while
  [NEED.later, 'models', ['sleigh']],
];
