// each level reaches twice as far as the one before, with pages twice as wide
// the last ones hold casters as far away as the world is wide
export const SHADOW_LEVEL_COUNT = 10;
export const SHADOW_LAST_LEVEL = SHADOW_LEVEL_COUNT - 1;
export const SHADOW_FIRST_LEVEL_REACH_METERS = 14;
export const SHADOW_FIRST_PAGE_METERS = 0.5;
export const SHADOW_PAGE_TEXELS = 64;
export const SHADOW_FIRST_TEXEL_METERS =
  SHADOW_FIRST_PAGE_METERS / SHADOW_PAGE_TEXELS;
// one texel of overlap keeps every blur tap inside its page
export const SHADOW_PAGE_APRON = 1;
export const SHADOW_STORED_PAGE_TEXELS =
  SHADOW_PAGE_TEXELS + 2 * SHADOW_PAGE_APRON;
// pages a level can address around the camera
export const SHADOW_PAGES_ACROSS = 64;
// a slice is as deep as it takes a caster to blur one texel wide
// one bit each, so a column of pages is one word
export const SHADOW_SLICE_COUNT = 32;
// slices in front of a surface's own one that hold casters it sees blurred
export const SHADOW_SLICES_IN_FRONT = 2;
export const SHADOW_COLUMNS_PER_LEVEL = SHADOW_PAGES_ACROSS ** 2;
export const SHADOW_COLUMN_COUNT =
  SHADOW_COLUMNS_PER_LEVEL * SHADOW_LEVEL_COUNT;
export const SHADOW_PAGE_COUNT = SHADOW_COLUMN_COUNT * SHADOW_SLICE_COUNT;
export const SHADOW_POOL_CAPACITY = 2048;
export const SHADOW_LIGHT_SIZE_DEGREES = 1;
