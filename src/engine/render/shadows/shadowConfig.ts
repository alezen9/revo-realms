export const SHADOW_LEVEL_COUNT = 8;
export const SHADOW_LAST_LEVEL = SHADOW_LEVEL_COUNT - 1;
// each level reaches twice as far as the one before, with pages twice as wide
export const SHADOW_FIRST_LEVEL_REACH_METERS = 8;
export const SHADOW_FIRST_PAGE_METERS = 0.25;
export const SHADOW_PAGE_TEXELS = 64;
export const SHADOW_FIRST_TEXEL_METERS =
  SHADOW_FIRST_PAGE_METERS / SHADOW_PAGE_TEXELS;
// one texel of overlap keeps every blur tap inside its page
export const SHADOW_PAGE_APRON = 1;
export const SHADOW_STORED_PAGE_TEXELS =
  SHADOW_PAGE_TEXELS + 2 * SHADOW_PAGE_APRON;
// pages a level can address around the camera
export const SHADOW_PAGES_ACROSS = 64;
export const SHADOW_SLICE_COUNT = 32;
export const SHADOW_PAGES_PER_LEVEL =
  SHADOW_PAGES_ACROSS ** 2 * SHADOW_SLICE_COUNT;
export const SHADOW_PAGE_COUNT = SHADOW_PAGES_PER_LEVEL * SHADOW_LEVEL_COUNT;
// one bit per page
export const SHADOW_PAGES_PER_WORD = 32;
export const SHADOW_PAGE_WORD_COUNT = SHADOW_PAGE_COUNT / SHADOW_PAGES_PER_WORD;
export const SHADOW_POOL_CAPACITY = 1024;
export const SHADOW_LIGHT_SIZE_DEGREES = 1;
