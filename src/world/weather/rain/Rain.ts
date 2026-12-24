import { DoubleSide, MathUtils } from "three";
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
  positionWorld,
  screenUV,
  smoothstep,
  step,
  texture,
  uniform,
  uv,
  varyingProperty,
  vec2,
  vec3,
} from "three/tsl";
import {
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  type Node,
} from "three/webgpu";
import { assets } from "../../../engine/assets/Assets";
import { debugPanel } from "../../../engine/debug/DebugPanel";
import { uGameDeltaTimeInSeconds } from "../../../engine/loop/gameTime";
import { atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { framePipeline } from "../../../engine/render/FramePipeline";
import { stage } from "../../../engine/render/Stage";
import {
  SURFACE_MAP_METERS,
  surfaceHeight,
} from "../../../engine/render/SurfaceHeight";
import { wind } from "../wind/Wind";

const DROP_COUNT = 20480;
const FADE_START_METERS = 50;
const FADE_END_METERS = 56;
const FALL_METERS = 18;
const LIGHT_RAIN_METERS_PER_SECOND = 10;
const HARD_RAIN_METERS_PER_SECOND = 18;
const SPLASH_SECONDS = 0.3;
const SPLASH_LIFT_METERS = 0.02;
const RING_WIDTH = 0.14;
const WIDEST_RING = 1 - RING_WIDTH;
const SLANT_PER_WIND_SPEED = 0.019;
const WIDTH_PER_METER_AWAY = 0.0032;
const TOP_WIDTH_SHARE = 0.2;
const FULL_OPACITY_METERS = 14;
const SURFACE_TOLERANCE_METERS = 0.05;

const uniforms = {
  uAmount: uniform(1),
  uLifeCount: uniform(0),
  uFallShare: uniform(1),
  uOpacity: uniform(0.13),
  uLengthInMeters: uniform(0.35),
  uSplashSizeInMeters: uniform(0.4),
};

export class Rain {
  private readonly mesh;

  constructor() {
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
    const metersPerSecond = MathUtils.lerp(
      LIGHT_RAIN_METERS_PER_SECOND,
      HARD_RAIN_METERS_PER_SECOND,
      amount,
    );
    const fallSeconds = FALL_METERS / metersPerSecond;
    const lifeSeconds = fallSeconds + SPLASH_SECONDS;
    uniforms.uFallShare.value = fallSeconds / lifeSeconds;
    uniforms.uLifeCount.value += uGameDeltaTimeInSeconds.value / lifeSeconds;
  }

  private debug() {
    const folder = debugPanel.weather.addFolder({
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
    folder.addBinding(uniforms.uSplashSizeInMeters, "value", {
      label: "Splash size (m)",
      min: 0.1,
      max: 1,
      step: 0.01,
    });
  }
}

class RainMaterial extends MeshBasicNodeMaterial {
  private readonly life = varyingProperty("float");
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

    const skylight = atmosphere.skyLightUp.rgb.mul(1.65);
    const sunlight = atmosphere.sunRadiance.rgb.mul(0.32);
    this.colorNode = skylight.add(sunlight);

    this.opacityNode = this.getOpacity();
  }

  private getVertexPosition = Fn(() => {
    const dropSeed = hash(instanceIndex).toVar();
    const speedScale = mix(0.85, 1.15, dropSeed);
    const lifeCount = uniforms.uLifeCount.mul(speedScale).add(dropSeed).toVar();
    const life = lifeCount.fract().toVar();
    const landing = getLanding(lifeCount.floor()).toVar();
    const landingXZ = landing.xy;
    const visibility = landing.z;
    const surface = surfaceHeight.sample(landingXZ).toVar();
    const surfaceNormal = surface.xyz;
    const surfaceY = surface.w;

    const fallProgress = life.div(uniforms.uFallShare).min(1);
    const lengthScale = mix(0.7, 1.3, dropSeed);
    const lengthInMeters = uniforms.uLengthInMeters.mul(lengthScale);
    const topHeight = float(1).sub(fallProgress).mul(FALL_METERS);
    const bottomHeight = topHeight.sub(lengthInMeters).max(0);
    const height = mix(bottomHeight, topHeight, uv().y).toVar();
    const slant = wind.uVelocityXZ.mul(SLANT_PER_WIND_SPEED).toVar();
    const positionXZ = landingXZ.sub(slant.mul(height));
    const position = vec3(
      positionXZ.x,
      surfaceY.add(height),
      positionXZ.y,
    ).toVar();

    const toCamera = cameraPosition.sub(position).toVar();
    const metersAway = toCamera.length().toVar();
    const upward = vec3(slant.x.negate(), 1, slant.y.negate());
    const side = upward.cross(toCamera).normalize();
    const bottomWidth = metersAway.mul(WIDTH_PER_METER_AWAY);
    const topWidth = bottomWidth.mul(TOP_WIDTH_SHARE);
    const widthInMeters = mix(bottomWidth, topWidth, uv().y);
    const dropOffset = side.mul(uv().x.sub(0.5)).mul(widthInMeters);

    const corner = uv().sub(0.5).mul(uniforms.uSplashSizeInMeters).toVar();
    const surfaceTangent = surfaceNormal.cross(vec3(0, 0, 1)).normalize();
    const surfaceBitangent = surfaceNormal.cross(surfaceTangent);
    const lift = surfaceNormal.mul(SPLASH_LIFT_METERS);
    const alongTangent = surfaceTangent.mul(corner.x);
    const alongBitangent = surfaceBitangent.mul(corner.y);
    const splashOffset = lift.add(alongTangent).add(alongBitangent);
    const hasLanded = step(uniforms.uFallShare, life);
    const offset = mix(dropOffset, splashOffset, hasLanded);

    const nearFade = smoothstep(2, 6, metersAway);
    const farFade = float(FULL_OPACITY_METERS).div(metersAway).min(1);
    this.fade.assign(visibility.mul(nearFade).mul(farFade));
    this.life.assign(life);

    return position.add(offset);
  });

  private getOpacity = Fn(() => {
    const acrossFade = float(1).sub(uv().x.mul(2).sub(1).abs());
    const bottomFade = smoothstep(0, 0.25, uv().y);
    const topFade = float(1).sub(uv().y);
    const drop = acrossFade.mul(bottomFade).mul(topFade);

    const { uFallShare } = uniforms;
    const splashShare = float(1).sub(uFallShare);
    const splashProgress = this.life.sub(uFallShare).div(splashShare).max(0);
    const ringRadius = splashProgress.sqrt().mul(WIDEST_RING);
    const fromCenter = uv().sub(0.5).length().mul(2);
    const fromRing = fromCenter.sub(ringRadius).abs();
    const ring = float(1).sub(fromRing.div(RING_WIDTH)).max(0);
    const freshness = float(1).sub(splashProgress);
    const noise = texture(assets.resources.noise, positionWorld.xz).g;
    const arcs = smoothstep(0.42, 0.54, noise);
    const splash = ring.mul(arcs).mul(freshness);

    const hasLanded = step(uFallShare, this.life);
    const mask = mix(drop, splash, hasLanded);

    // the picture that weather draws on has no depth buffer
    const sceneDepth = framePipeline.mainScenePass.depth.sample(screenUV).r;
    const sceneZ = perspectiveDepthToViewZ(sceneDepth, cameraNear, cameraFar);
    const nearestZ = sceneZ.sub(SURFACE_TOLERANCE_METERS);
    const isInFront = step(nearestZ, positionView.z);

    return uniforms.uOpacity.mul(this.fade).mul(mask).mul(isInFront);
  });
}

const getLanding = Fn<[lifeNumber: Node<"float">], Node<"vec3">>(
  ([lifeNumber]) => {
    const seed = lifeNumber.toUint().mul(DROP_COUNT).add(instanceIndex).toVar();
    const spot = vec2(hash(seed), hash(seed.add(DROP_COUNT / 2)));
    const { uCenterXZ } = surfaceHeight;
    const centerSpot = uCenterXZ.div(SURFACE_MAP_METERS);
    const fromCenter = spot
      .sub(centerSpot)
      .fract()
      .sub(0.5)
      .mul(SURFACE_MAP_METERS)
      .toVar();
    const landingXZ = uCenterXZ.add(fromCenter);

    const edgeFade = float(1).sub(
      smoothstep(FADE_START_METERS, FADE_END_METERS, fromCenter.length()),
    );
    const dropShare = float(instanceIndex).div(DROP_COUNT);
    const isFalling = step(dropShare, uniforms.uAmount);
    const visibility = edgeFade.mul(isFalling);
    return vec3(landingXZ, visibility);
  },
);
