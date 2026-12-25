const COLLISION_GROUP_IDS = [
  "player",
  "lily",
  "frog",
  "tars",
  "tarsPath",
  "terrain",
  "water",
  "cloth",
  "clotheslinePost",
] as const;

const IGNORED_COLLISION_GROUP_IDS: Record<
  CollisionGroupId,
  CollisionGroupId[]
> = {
  player: ["lily"],
  lily: ["player", "frog", "tars", "tarsPath", "water"],
  frog: ["lily", "water"],
  tars: ["lily", "tarsPath"],
  tarsPath: ["lily", "tars", "terrain"],
  terrain: ["tarsPath"],
  water: ["lily", "frog"],
  cloth: ["clotheslinePost"],
  clotheslinePost: ["cloth"],
};

type CollisionGroupId = (typeof COLLISION_GROUP_IDS)[number];

export const getCollisionGroups = (groupId: CollisionGroupId) => {
  const ignoredCollisionGroupIds = IGNORED_COLLISION_GROUP_IDS[groupId];
  const groupBit = toGroupBit(groupId);
  const collidingGroupBits = toCollidingGroupBits(ignoredCollisionGroupIds);
  return pack32Bits(groupBit, collidingGroupBits);
};

const toGroupNumber = (groupId: CollisionGroupId) =>
  COLLISION_GROUP_IDS.indexOf(groupId);

const toGroupBit = (groupId: CollisionGroupId) => {
  const groupNumber = toGroupNumber(groupId);
  return 2 ** groupNumber;
};

const toCollidingGroupBits = (ignoredCollisionGroupIds: CollisionGroupId[]) => {
  let collidingGroupBits = 0;
  for (const groupId of COLLISION_GROUP_IDS) {
    const isIgnored = ignoredCollisionGroupIds.includes(groupId);
    if (isIgnored) continue;
    const groupBit = toGroupBit(groupId);
    collidingGroupBits += groupBit;
  }
  return collidingGroupBits;
};

const pack32Bits = (highBits: number, lowBits: number) =>
  highBits * 2 ** 16 + lowBits;
