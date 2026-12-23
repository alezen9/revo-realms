import { Box3, DoubleSide } from "three";
import {
  cameraFar,
  cameraNear,
  cameraPosition,
  float,
  Fn,
  hash,
  instanceIndex,
  mix,
  perspectiveDepthToViewZ,
  positionView,
  screenUV,
  smoothstep,
  step,
  uniform,
  uv,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  type Node,
} from "three/webgpu";
import { assets } from "../../../engine/assets/Assets";
import { debugPanel } from "../../../engine/debug/DebugPanel";
import { uGameTimeInSeconds } from "../../../engine/loop/gameTime";
import { atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { framePipeline } from "../../../engine/render/FramePipeline";
import { stage } from "../../../engine/render/Stage";
import {
  SURFACE_MAP_METERS,
  surfaceHeight,
} from "../../../engine/render/SurfaceHeight";
import { wind } from "../wind/Wind";

export const DROP_COUNT = 16384;
const FADE_START_METERS = 50;
const FADE_END_METERS = 56;
const FALL_METERS = 18;
const SLANT_PER_WIND_SPEED = 0.019;
const WIDTH_PER_METER_AWAY = 0.0015;
const FULL_OPACITY_METERS = 14;
const SURFACE_TOLERANCE_METERS = 0.05;

const uniforms = {
  uAmount: uniform(1),
  uLakeHeight: uniform(0),
  uOpacity: uniform(0.3),
  uLengthInMeters: uniform(1),
  uFallSeconds: uniform(2),
};

export class Rain {
  private readonly mesh;

  constructor() {
    const { terrainModel } = assets.resources;
    const lakeSurface = assets.getMesh("lake-surface", terrainModel);
    const lakeBounds = new Box3().setFromObject(lakeSurface, true);
    uniforms.uLakeHeight.value = lakeBounds.min.y;
    this.mesh = this.createMesh();

    this.debug();
  }

  private createMesh() {
    const mesh = new Mesh(new PlaneGeometry(), new RainMaterial());
    mesh.count = DROP_COUNT;
    mesh.name = "rain";
    mesh.frustumCulled = false;
    stage.weatherScene.add(mesh);
    return mesh;
  }

  update(amount: number) {
    this.mesh.visible = amount > 0;
    uniforms.uAmount.value = amount;
  }

  private debug() {
    const folder = debugPanel.world.addFolder({
      title: "Rain",
      expanded: false,
    });
    folder.addBinding(uniforms.uOpacity, "value", {
      label: "Opacity",
      min: 0,
      max: 1,
      step: 0.01,
    });
    folder.addBinding(uniforms.uLengthInMeters, "value", {
      label: "Length (m)",
      min: 0.1,
      max: 3,
      step: 0.05,
    });
    folder.addBinding(uniforms.uFallSeconds, "value", {
      label: "Fall time (s)",
      min: 0.5,
      max: 5,
      step: 0.1,
    });
  }
}

class RainMaterial extends MeshBasicNodeMaterial {
  private readonly fade = varyingProperty("float");

  constructor() {
    super({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      forceSinglePass: true,
      side: DoubleSide,
    });

    this.positionNode = this.getVertexPosition();

    this.colorNode = getRainLight();

    const acrossFade = float(1).sub(uv().x.mul(2).sub(1).abs());
    const alongFade = uv().y.mul(float(1).sub(uv().y)).mul(4);
    this.opacityNode = uniforms.uOpacity
      .mul(this.fade)
      .mul(acrossFade)
      .mul(alongFade)
      .mul(isInFrontOfScene());
  }

  private getVertexPosition = Fn(() => {
    const dropSeed = hash(instanceIndex).toVar();
    const falls = getFalls(dropSeed).toVar();
    const landing = getLanding(falls.floor()).toVar();

    const lengthScale = mix(0.7, 1.3, dropSeed);
    const lengthInMeters = uniforms.uLengthInMeters.mul(lengthScale);
    const topHeight = float(1).sub(falls.fract()).mul(FALL_METERS);
    const bottomHeight = topHeight.sub(lengthInMeters).max(0);
    const height = mix(bottomHeight, topHeight, uv().y).toVar();
    const slant = wind.uVelocityXZ.mul(SLANT_PER_WIND_SPEED).toVar();
    const positionXZ = landing.xz.sub(slant.mul(height));
    const position = vec3(
      positionXZ.x,
      landing.y.add(height),
      positionXZ.y,
    ).toVar();

    const toCamera = cameraPosition.sub(position).toVar();
    const metersAway = toCamera.length().toVar();
    const upward = vec3(slant.x.negate(), 1, slant.y.negate());
    const side = upward.cross(toCamera).normalize();
    const widthInMeters = metersAway.mul(WIDTH_PER_METER_AWAY);
    const sideOffset = side.mul(uv().x.sub(0.5)).mul(widthInMeters);

    const nearFade = smoothstep(2, 6, metersAway);
    const farFade = float(FULL_OPACITY_METERS).div(metersAway).min(1);
    this.fade.assign(landing.w.mul(nearFade).mul(farFade));

    return position.add(sideOffset);
  });
}

// whole part -> which fall the drop is on
// fraction -> how far down it is
export const getFalls = Fn<[dropSeed: Node<"float">], Node<"float">>(
  ([dropSeed]) => {
    const fallScale = mix(1.15, 0.85, dropSeed);
    const secondsPerFall = uniforms.uFallSeconds.mul(fallScale);
    return uGameTimeInSeconds.div(secondsPerFall).add(dropSeed);
  },
);

// xyz -> where the drop lands
// w -> how visible it is, less toward the edge of the rain
export const getLanding = Fn<[fall: Node<"float">], Node<"vec4">>(([fall]) => {
  const seed = fall.toUint().mul(DROP_COUNT).add(instanceIndex).toVar();
  const spot = vec2(hash(seed), hash(seed.add(DROP_COUNT / 2)));
  const { uCenterXZ } = surfaceHeight;
  const centerSpot = uCenterXZ.div(SURFACE_MAP_METERS);
  const fromCenter = spot
    .sub(centerSpot)
    .fract()
    .sub(0.5)
    .mul(SURFACE_MAP_METERS)
    .toVar();
  const landingXZ = uCenterXZ.add(fromCenter).toVar();
  const height = surfaceHeight.sample(landingXZ).max(uniforms.uLakeHeight);

  const edgeFade = float(1).sub(
    smoothstep(FADE_START_METERS, FADE_END_METERS, fromCenter.length()),
  );
  const dropShare = float(instanceIndex).div(DROP_COUNT);
  const isFalling = step(dropShare, uniforms.uAmount);
  return vec4(landingXZ.x, height, landingXZ.y, edgeFade.mul(isFalling));
});

export const isOnLake = Fn<[height: Node<"float">], Node<"float">>(([height]) =>
  step(height, uniforms.uLakeHeight),
);

export const getRainLight = Fn(() => {
  const skylight = atmosphere.skyLightUp.rgb.mul(1.65);
  const sunlight = atmosphere.sunRadiance.rgb.mul(0.32);
  return skylight.add(sunlight);
});

// the picture that weather draws on has no depth buffer
export const isInFrontOfScene = Fn(() => {
  const sceneDepth = framePipeline.mainSceneDepthNode.sample(screenUV).r;
  const sceneZ = perspectiveDepthToViewZ(sceneDepth, cameraNear, cameraFar);
  return step(sceneZ.sub(SURFACE_TOLERANCE_METERS), positionView.z);
});
