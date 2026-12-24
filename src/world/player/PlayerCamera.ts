import { PerspectiveCamera, Quaternion, Vector3 } from "three";
import { UP } from "../axes";
import { playerCameraConfig } from "./playerConfig";
import { uGameDeltaTimeInSeconds } from "../../engine/time/gameTime";

export class PlayerCamera {
  private camera: PerspectiveCamera;
  private smoothedPosition = new Vector3();
  private desiredPosition = new Vector3();
  private smoothedTarget = new Vector3();
  private desiredTarget = new Vector3();
  private yawInRadians = 0;
  private yawQuaternion = new Quaternion();

  constructor(camera: PerspectiveCamera) {
    this.camera = camera;
  }

  update(focusPosition: Vector3, playerYawInRadians: number) {
    const delta = uGameDeltaTimeInSeconds.value;
    const {
      POSITION_FOLLOW_SPEED_IN_INVERSE_SECONDS: positionFollow,
      TARGET_FOLLOW_SPEED_IN_INVERSE_SECONDS: targetFollow,
      TARGET_HEIGHT_IN_METERS: targetHeight,
    } = playerCameraConfig;

    this.updateYaw(playerYawInRadians);

    this.desiredPosition
      .copy(playerCameraConfig.OFFSET)
      .applyQuaternion(this.yawQuaternion)
      .add(focusPosition);
    this.smoothedPosition.lerp(
      this.desiredPosition,
      1 - Math.exp(-positionFollow * delta),
    );

    this.desiredTarget.copy(focusPosition);
    this.desiredTarget.y += targetHeight;
    this.smoothedTarget.lerp(
      this.desiredTarget,
      1 - Math.exp(-targetFollow * delta),
    );

    this.camera.position.copy(this.smoothedPosition);
    this.camera.lookAt(this.smoothedTarget);
    this.camera.updateMatrixWorld();
  }

  snap(focusPosition: Vector3, playerYawInRadians: number) {
    this.yawInRadians = playerYawInRadians;
    this.yawQuaternion.setFromAxisAngle(UP, this.yawInRadians);
    this.smoothedPosition
      .copy(playerCameraConfig.OFFSET)
      .applyQuaternion(this.yawQuaternion)
      .add(focusPosition);
    this.smoothedTarget.copy(focusPosition);
    this.smoothedTarget.y += playerCameraConfig.TARGET_HEIGHT_IN_METERS;
    this.camera.position.copy(this.smoothedPosition);
    this.camera.lookAt(this.smoothedTarget);
    this.camera.updateMatrixWorld();
  }

  private updateYaw(playerYawInRadians: number) {
    const delta = uGameDeltaTimeInSeconds.value;
    const { ROTATION_FOLLOW_SPEED_IN_INVERSE_SECONDS: rotationFollow } =
      playerCameraConfig;

    const yawOffset = playerYawInRadians - this.yawInRadians;
    const yawDelta = Math.atan2(Math.sin(yawOffset), Math.cos(yawOffset));

    this.yawInRadians += yawDelta * (1 - Math.exp(-rotationFollow * delta));
    this.yawQuaternion.setFromAxisAngle(UP, this.yawInRadians);
  }
}
