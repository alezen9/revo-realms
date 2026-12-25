import { Vector3 } from "three";
import { Clothesline } from "./Clothesline";
import { EAST_GOAL, FootballPosts, WEST_GOAL } from "./FootballPosts";
import { landmarks } from "../../Landmarks";
import { player } from "../../player/Player";
import { eventBus } from "../../../engine/events/EventBus";

const LANDMARK_POSITION = new Vector3(-15, 0.5, -165);
const ARRIVAL_RADIUS_IN_METERS = 35;
const PITCH_CENTER = new Vector3(-10, 0, -170);
const PITCH_HALF_LENGTH_IN_METERS = 40;
const PITCH_HALF_WIDTH_IN_METERS = 25;

export const GOALS = [WEST_GOAL, EAST_GOAL].map(([leftPost, rightPost]) => ({
  position: leftPost.foot.clone().lerp(rightPost.foot, 0.5),
  widthInMeters: leftPost.foot.distanceTo(rightPost.foot),
}));

export class FootballPitch {
  private readonly clothesline = new Clothesline();
  private wasPlayerOnPitch = false;

  constructor() {
    new FootballPosts();
    landmarks.register({
      name: "The Green",
      icon: "football",
      position: LANDMARK_POSITION,
      arrivalRadius: ARRIVAL_RADIUS_IN_METERS,
    });
  }

  update() {
    this.clothesline.update();

    const isPlayerOnPitch = isOnPitch(player.physicsPosition);
    const hasLeftPitch = this.wasPlayerOnPitch && !isPlayerOnPitch;
    const isInGoal = GOALS.some(
      ({ position, widthInMeters }) =>
        player.physicsPosition.distanceTo(position) < widthInMeters / 2,
    );
    if (hasLeftPitch && isInGoal) eventBus.emit("football-goal");
    this.wasPlayerOnPitch = isPlayerOnPitch;
  }
}

export const isOnPitch = ({ x, z }: Vector3) => {
  const isWithinLength =
    Math.abs(x - PITCH_CENTER.x) < PITCH_HALF_LENGTH_IN_METERS;
  const isWithinWidth =
    Math.abs(z - PITCH_CENTER.z) < PITCH_HALF_WIDTH_IN_METERS;
  return isWithinLength && isWithinWidth;
};
