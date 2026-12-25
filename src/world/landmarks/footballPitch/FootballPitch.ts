import { Vector3 } from "three";
import { Clothesline } from "./Clothesline";
import { FootballPosts } from "./FootballPosts";
import { landmarks } from "../../Landmarks";

const POSITION = new Vector3(-15, 0.5, -165);
const ARRIVAL_RADIUS_IN_METERS = 35;

export class FootballPitch {
  private readonly clothesline = new Clothesline();

  constructor() {
    new FootballPosts();
    landmarks.register({
      name: "The Green",
      icon: "football",
      position: POSITION,
      arrivalRadius: ARRIVAL_RADIUS_IN_METERS,
    });
  }

  update() {
    this.clothesline.update();
  }
}
