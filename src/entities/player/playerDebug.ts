import type { Collider } from "@dimforge/rapier3d";
import type { Mesh } from "three";
import { debugPanel, graphics } from "../../systems";
import {
  playerCameraConfig,
  playerConfig as config,
  playerUniforms,
} from "./playerConfig";
import type { WireframeToggle } from "../../systems/rendering/WireframeMaterials";

type ShadowSettings = { depthBias: number };

export const debugPlayer = (
  collider: Collider,
  mesh: Mesh,
  shadowSettings: ShadowSettings,
  materials: WireframeToggle[],
) => {
  const folder = debugPanel.player;
  const wireframe = { isEnabled: false };
  folder
    .addBinding(wireframe, "isEnabled", { label: "Wireframe" })
    .on("change", () => {
      for (const material of materials) material.toggleWireframe();
    });

  const physics = folder.addFolder({ title: "Physics" });
  physics.addBinding(config, "ACCELERATION_IN_METERS_PER_SECOND_SQUARED", {
    label: "Acceleration",
    min: 5,
    max: 150,
  });
  physics.addBinding(config, "MAX_SPEED_IN_METERS_PER_SECOND", {
    label: "Max speed",
    min: 5,
    max: 100,
  });
  physics.addBinding(config, "TURN_SPEED_IN_RADIANS_PER_SECOND", {
    label: "Turn speed",
    min: 0.5,
    max: 8,
    step: 0.1,
  });
  physics.addBinding(config, "AIR_CONTROL_FACTOR", {
    label: "Air control",
    min: 0,
    max: 1,
  });
  physics
    .addBinding(config, "RESTITUTION", {
      label: "Restitution",
      min: 0,
      max: 1,
    })
    .on("change", ({ value }) => collider.setRestitution(value));
  physics.addBinding(config, "RISE_GRAVITY_MULTIPLIER", {
    label: "Rise gravity multiplier",
    min: 1,
    max: 6,
  });
  physics.addBinding(config, "FALL_GRAVITY_MULTIPLIER", {
    label: "Fall gravity multiplier",
    min: 1,
    max: 6,
  });

  const jump = folder.addFolder({ title: "Jump" });
  jump.addBinding(config, "JUMP_VELOCITY_IN_METERS_PER_SECOND", {
    label: "Jump velocity",
    min: 1,
    max: 14,
  });
  jump.addBinding(config, "DOUBLE_JUMP_VELOCITY_IN_METERS_PER_SECOND", {
    label: "Double jump velocity",
    min: 1,
    max: 14,
  });
  jump.addBinding(config, "JUMP_CUT_MULTIPLIER", {
    label: "Jump cut multiplier",
    min: 0.1,
    max: 1,
  });

  const camera = folder.addFolder({ title: "Camera" });
  camera.addBinding(playerCameraConfig.OFFSET, "y", {
    label: "Offset height",
  });
  camera.addBinding(playerCameraConfig.OFFSET, "z", {
    label: "Offset distance",
  });
  camera.addBinding(playerCameraConfig, "TARGET_HEIGHT_IN_METERS", {
    label: "Target height",
    min: 0,
    max: 5,
    step: 0.1,
  });
  camera.addBinding(
    playerCameraConfig,
    "POSITION_FOLLOW_SPEED_IN_INVERSE_SECONDS",
    { label: "Position follow", min: 1, max: 40, step: 0.5 },
  );
  camera.addBinding(
    playerCameraConfig,
    "TARGET_FOLLOW_SPEED_IN_INVERSE_SECONDS",
    { label: "Target follow", min: 1, max: 50, step: 0.5 },
  );
  camera.addBinding(
    playerCameraConfig,
    "ROTATION_FOLLOW_SPEED_IN_INVERSE_SECONDS",
    { label: "Rotation follow", min: 1, max: 50, step: 0.5 },
  );

  const water = folder.addFolder({ title: "Water" });
  water.addBinding(config, "BUOYANCY_FORCE_IN_NEWTONS", {
    label: "Buoyancy force",
    min: 1,
    max: 20,
  });
  water.addBinding(config, "WATER_VERTICAL_DAMPING_IN_INVERSE_SECONDS", {
    label: "Vertical damping",
    min: 0,
    max: 10,
  });
  water.addBinding(config, "WATER_BOB_FORCE_IN_NEWTONS", {
    label: "Bob force",
    min: 0,
    max: 10,
  });

  const deformation = folder.addFolder({ title: "Deformation" });
  deformation.addBinding(config, "ACCELERATION_SQUASH_STRENGTH", {
    label: "Acceleration squash",
    min: 0,
    max: 0.08,
    step: 0.001,
  });
  deformation.addBinding(config, "JUMP_STRETCH_STRENGTH", {
    label: "Jump stretch",
    min: 0,
    max: 0.6,
    step: 0.01,
  });
  deformation.addBinding(config, "LANDING_SQUASH_STRENGTH", {
    label: "Landing squash",
    min: 0,
    max: 0.35,
    step: 0.01,
  });
  deformation.addBinding(config, "IMPACT_SQUASH_STRENGTH", {
    label: "Impact squash",
    min: 0,
    max: 0.2,
    step: 0.005,
  });
  deformation.addBinding(config, "SQUASH_RECOVERY_SPEED_IN_INVERSE_SECONDS", {
    label: "Squash recovery speed",
    min: 1,
    max: 40,
    step: 0.5,
  });
  deformation.addBinding(config, "MAX_SQUASH_DEFORMATION", {
    label: "Max squash deformation",
    min: 0,
    max: 0.4,
    step: 0.01,
  });
  const material = folder.addFolder({ title: "Material" });
  material.addBinding(playerUniforms.uSpinBlurMax, "value", {
    label: "Spin blur max",
    min: 0,
    max: 1,
    step: 0.01,
  });
  material.addBinding(playerUniforms.uDiffuseScale, "value", {
    label: "Diffuse scale",
    min: 0,
    max: 4,
    step: 0.01,
  });
  material.addBinding(playerUniforms.uSunTintStrength, "value", {
    label: "Sun tint strength",
    min: 0,
    max: 1,
    step: 0.01,
  });
  material
    .addBinding(shadowSettings, "depthBias", {
      label: "Shadow bias (m)",
      min: -0.5,
      max: 0.5,
      step: 0.005,
    })
    .on("change", ({ value }) => {
      graphics.vsmPass.setCasterDepthBias(mesh, value);
    });
};
