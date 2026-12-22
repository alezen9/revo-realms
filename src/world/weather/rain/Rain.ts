import {
  Box3,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  MathUtils,
  Mesh,
  PlaneGeometry,
  Vector2,
} from "three";
import { NodeMaterial, type TextureNode } from "three/webgpu";
import {
  attribute,
  cameraFar,
  cameraNear,
  cameraPosition,
  cos,
  Discard,
  float,
  Fn,
  If,
  mix,
  perspectiveDepthToViewZ,
  positionGeometry,
  positionView,
  positionWorld,
  screenSize,
  screenUV,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  uv,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  computeMapUvByPosition,
  sampleTerrainHeight,
} from "../../terrain/heightfield";
import { wind } from "../wind/Wind";
import { stage } from "../../../engine/render/Stage";
import { framePipeline } from "../../../engine/render/FramePipeline";
import { atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { assets } from "../../../engine/assets/Assets";

const DROP_COUNT = 4096;
const IMPACT_COUNT = 256;
const STRENGTH_RATE = 0.9;
const BEND_RATE = 1.5;
const FIELD_RADIUS = 24;
const FIELD_DIAMETER = FIELD_RADIUS * 2;
const FALL_HEIGHT = 18;
const SNOW_COLUMN_HEIGHT = 24;
const SNOW_BELOW_CAMERA = 18;

const uniforms = {
  uElapsed: uniform(0),
  uBend: uniform(new Vector2()),
  uHasWater: uniform(false),
  uSnowElapsed: uniform(0),
  uSnowDrift: uniform(new Vector2()),
};

export class Rain {
  intensity = 0;
  snowIntensity = 0;
  private strength = 0;
  private snowStrength = 0;
  private drops: Mesh<InstancedBufferGeometry, RainMaterial>;
  private impacts: Mesh<InstancedBufferGeometry, RainMaterial>;
  private flakes: Mesh<InstancedBufferGeometry, SnowMaterial>;
  private bendDirection = new Vector2(0, -1);
  private bendMagnitude = 0;

  constructor() {
    const sceneDepth = framePipeline.mainSceneDepthNode;
    const waterCoverage = framePipeline.mainSceneWaterNode;
    const { terrainModel } = assets.resources;
    const lakeSurface = assets.getMesh("lake-surface", terrainModel);
    const waterHeight = new Box3().setFromObject(lakeSurface, true).min.y;
    const plane = new PlaneGeometry(1, 1);
    const positions = new Float32Array(DROP_COUNT * 4);
    const lengths = new Float32Array(DROP_COUNT);
    let seed = 7213;
    for (let index = 0; index < DROP_COUNT; index++) {
      for (let lane = 0; lane < 4; lane++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        positions[index * 4 + lane] = seed / 4294967296;
      }
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      lengths[index] = seed / 4294967296;
    }
    const positionSeeds = new InstancedBufferAttribute(positions, 4);
    const lengthSeeds = new InstancedBufferAttribute(lengths, 1);
    this.drops = this.createMesh(
      plane,
      positionSeeds,
      lengthSeeds,
      new RainMaterial(sceneDepth, waterCoverage, waterHeight, false),
    );
    this.impacts = this.createMesh(
      plane,
      positionSeeds,
      lengthSeeds,
      new RainMaterial(sceneDepth, waterCoverage, waterHeight, true),
    );
    this.flakes = this.createMesh(
      plane,
      positionSeeds,
      lengthSeeds,
      new SnowMaterial(sceneDepth, waterHeight),
    );
    this.drops.renderOrder = 1;
    stage.rainScene.add(this.impacts, this.drops, this.flakes);
  }

  get isVisible() {
    const hasDrops = this.drops.geometry.instanceCount > 0;
    return hasDrops || this.flakes.geometry.instanceCount > 0;
  }

  update(delta: number) {
    const { uElapsed } = uniforms;
    const { intensity, snowIntensity } = this;
    const isRainSettled = this.strength === 0 && intensity === 0;
    const isSnowSettled = this.snowStrength === 0 && snowIntensity === 0;
    if (isRainSettled && isSnowSettled) return;

    this.strength = approach(this.strength, intensity, delta * STRENGTH_RATE);
    this.snowStrength = approach(
      this.snowStrength,
      snowIntensity,
      delta * STRENGTH_RATE,
    );
    this.drops.geometry.instanceCount = Math.round(this.strength * DROP_COUNT);
    this.impacts.geometry.instanceCount = Math.round(
      this.strength * IMPACT_COUNT,
    );
    this.flakes.geometry.instanceCount = Math.round(
      this.snowStrength * DROP_COUNT,
    );
    this.updateSnowDrift(delta);
    if (this.drops.geometry.instanceCount === 0) {
      this.bendMagnitude = 0;
      return;
    }

    uElapsed.value += delta;
    this.updateBend(delta);
  }

  setWaterVisible(isVisible: boolean) {
    uniforms.uHasWater.value = isVisible;
  }

  private updateBend(delta: number) {
    const { uDirection, uStrength } = wind;
    const direction = uDirection.value;
    if (this.bendMagnitude === 0) this.bendDirection.copy(direction);
    const isSameDirection = direction.dot(this.bendDirection) > 0.999;
    const target = isSameDirection ? uStrength.value * 0.34 : 0;
    this.bendMagnitude = approach(
      this.bendMagnitude,
      target,
      delta * BEND_RATE,
    );
    uniforms.uBend.value
      .copy(this.bendDirection)
      .multiplyScalar(this.bendMagnitude);
  }

  private updateSnowDrift(delta: number) {
    const { uSnowElapsed, uSnowDrift } = uniforms;
    uSnowElapsed.value += delta;
    const drift = uSnowDrift.value.addScaledVector(wind.velocityXZ, delta);
    drift.set(drift.x % FIELD_DIAMETER, drift.y % FIELD_DIAMETER);
  }

  private createMesh<Material extends NodeMaterial>(
    plane: PlaneGeometry,
    positionSeeds: InstancedBufferAttribute,
    lengthSeeds: InstancedBufferAttribute,
    material: Material,
  ) {
    const geometry = new InstancedBufferGeometry();
    geometry.setIndex(plane.index);
    geometry.setAttribute("position", plane.attributes.position);
    geometry.setAttribute("uv", plane.attributes.uv);
    geometry.setAttribute("rainSeed", positionSeeds);
    geometry.setAttribute("rainLength", lengthSeeds);
    geometry.instanceCount = 0;
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    return mesh;
  }
}

class RainMaterial extends NodeMaterial {
  private fade = varyingProperty("float");
  private water = varyingProperty("float");

  constructor(
    private sceneDepth: TextureNode,
    private waterCoverage: TextureNode,
    private waterHeight: number,
    private isImpact: boolean,
  ) {
    super();
    this.transparent = true;
    this.depthWrite = false;
    this.depthTest = false;
    this.side = DoubleSide;
    this.forceSinglePass = true;
    this.toneMapped = false;

    this.positionNode = this.position();

    this.fragmentNode = this.shade();
  }

  private position = Fn(() => {
    const seed = attribute<"vec4">("rainSeed");
    const lengthSeed = attribute<"float">("rainLength");
    const { uElapsed, uBend } = uniforms;
    const diameter = 2 * FIELD_RADIUS;
    const cameraXZ = cameraPosition.xz;
    const relative = seed.xy
      .mul(diameter)
      .sub(cameraXZ)
      .add(FIELD_RADIUS)
      .div(diameter)
      .fract()
      .mul(diameter)
      .sub(FIELD_RADIUS)
      .toVar();
    const landingXZ = cameraXZ.add(relative).toVar();
    const mapUv = computeMapUvByPosition(landingXZ);
    const groundHeight = sampleTerrainHeight(
      landingXZ,
      texture(assets.resources.heightfield.texture),
    ).toVar();
    const waterMask = texture(assets.resources.terrainMasks, mapUv).level(
      float(0),
    ).b;
    const isWater = waterMask
      .greaterThan(0.5)
      .and(groundHeight.lessThan(this.waterHeight));
    const landingY = isWater.select(this.waterHeight, groundHeight);
    const distanceFade = float(1).sub(
      smoothstep(15, FIELD_RADIUS, relative.length()),
    );
    const speed = mix(5.5, 10.5, seed.w).toVar();
    const phase = uElapsed
      .mul(speed)
      .div(FALL_HEIGHT)
      .add(seed.z)
      .fract()
      .toVar();
    const style = mix(0.65, 1, lengthSeed);
    this.fade.assign(distanceFade.mul(style));

    if (this.isImpact) {
      const age = phase.mul(FALL_HEIGHT).div(speed);
      const lifetime = isWater.select(0.38, 0.18);
      const progress = age.div(lifetime).clamp().toVar();
      const radius = mix(0.035, isWater.select(0.22, 0.11), progress);
      const xz = landingXZ.add(positionGeometry.xy.mul(radius.mul(2)));
      const lift = isWater.select(0.02, 0.04);
      this.water.assign(isWater.select(1, 0));
      this.fade.mulAssign(
        smoothstep(0, 0.1, progress).mul(
          float(1).sub(smoothstep(0.12, 1, progress)),
        ),
      );
      return vec3(xz.x, landingY.add(lift), xz.y);
    }

    const height = float(1).sub(phase).mul(FALL_HEIGHT);
    const xz = landingXZ.sub(uBend.mul(height));
    const head = vec3(xz.x, landingY.add(height), xz.y).toVar();
    const up = vec3(uBend.x.negate(), 1, uBend.y.negate()).normalize();
    const toCamera = cameraPosition.sub(head).toVar();
    const side = up.cross(toCamera).toVar();
    const sideAxis = side.div(side.length().max(0.0001));
    const distance = toCamera.length().toVar();
    const width = mix(0.012, 0.026, lengthSeed).mul(distance.div(11).min(1));
    const quadWidth = width.max(distance.div(screenSize.y).mul(1.7)).toVar();
    const length = mix(0.16, 0.56, lengthSeed)
      .mul(mix(0.88, 1.12, seed.w))
      .mul(distance.div(21).min(1));
    const respawnFade = smoothstep(0, 0.08, phase);
    const nearFade = smoothstep(0.35, 1.75, distance);
    this.fade.mulAssign(respawnFade.mul(nearFade).mul(width.div(quadWidth)));
    return head
      .add(sideAxis.mul(positionGeometry.x.mul(quadWidth)))
      .add(up.mul(positionGeometry.y.add(0.5).mul(length)));
  });

  private shade = Fn(() => {
    const coords = uv();
    const alpha = this.fade.mul(0.66).toVar();

    if (this.isImpact) {
      const radius = coords.sub(0.5).length().mul(2);
      const ring = float(1).sub(
        smoothstep(0.035, 0.24, radius.sub(0.72).abs()),
      );
      alpha.mulAssign(ring.mul(mix(0.32, 0.68, this.water)));
    } else {
      const across = coords.x.mul(2).sub(1).abs();
      const taper = mix(1, 0.28, coords.y);
      const edge = float(1).sub(smoothstep(0.05, taper, across));
      const tail = float(1).sub(smoothstep(0.08, 1, coords.y));
      alpha.mulAssign(edge.mul(tail).mul(smoothstep(0, 0.12, coords.y)));
    }

    Discard(alpha.lessThan(0.001));
    const opaqueDepth = perspectiveDepthToViewZ(
      this.sceneDepth.sample(screenUV).r,
      cameraNear,
      cameraFar,
    ).negate();
    const gap = opaqueDepth.add(positionView.z);
    const depthFade = this.isImpact
      ? smoothstep(-0.02, 0.06, gap)
      : smoothstep(0, 0.13, gap);
    alpha.mulAssign(depthFade);

    const isAcrossWater = cameraPosition.y
      .sub(this.waterHeight)
      .mul(positionWorld.y.sub(this.waterHeight))
      .lessThan(0);
    If(uniforms.uHasWater.and(isAcrossWater), () => {
      const waterDistance = this.waterCoverage
        .sample(screenUV)
        .level(float(0)).a;
      alpha.mulAssign(float(waterDistance.equal(0)));
    });

    const sky = atmosphere.uSkyIrradianceUp.rgb;
    const sun = atmosphere.sunRadiance.rgb;
    const color = sky.mul(1.65).add(sun.mul(0.32));
    return vec4(color, alpha);
  });
}

class SnowMaterial extends NodeMaterial {
  private fade = varyingProperty("float");

  constructor(
    private sceneDepth: TextureNode,
    private waterHeight: number,
  ) {
    super();
    this.transparent = true;
    this.depthWrite = false;
    this.depthTest = false;
    this.side = DoubleSide;
    this.forceSinglePass = true;
    this.toneMapped = false;

    this.positionNode = this.position();

    this.fragmentNode = this.shade();
  }

  private position = Fn(() => {
    const seed = attribute<"vec4">("rainSeed");
    const sizeSeed = attribute<"float">("rainLength");
    const { uSnowElapsed, uSnowDrift } = uniforms;
    const fallSpeed = mix(0.6, 1.3, seed.w);
    const drift = uSnowDrift.mul(mix(0.85, 1.15, sizeSeed));
    const swayPhase = uSnowElapsed.mul(mix(0.8, 1.6, seed.z));
    const swayAngle = swayPhase.add(seed.x.mul(40));
    const sway = vec2(sin(swayAngle), cos(swayAngle.mul(0.7))).mul(0.35);
    const fieldXZ = seed.xy.mul(FIELD_DIAMETER).add(drift).add(sway);
    const relativeXZ = fieldXZ
      .sub(cameraPosition.xz)
      .add(FIELD_RADIUS)
      .div(FIELD_DIAMETER)
      .fract()
      .mul(FIELD_DIAMETER)
      .sub(FIELD_RADIUS)
      .toVar();
    const worldXZ = cameraPosition.xz.add(relativeXZ).toVar();
    const fallen = seed.z
      .mul(SNOW_COLUMN_HEIGHT)
      .sub(uSnowElapsed.mul(fallSpeed));
    const relativeY = fallen
      .sub(cameraPosition.y)
      .add(SNOW_BELOW_CAMERA)
      .div(SNOW_COLUMN_HEIGHT)
      .fract()
      .mul(SNOW_COLUMN_HEIGHT)
      .sub(SNOW_BELOW_CAMERA);
    const center = vec3(
      worldXZ.x,
      cameraPosition.y.add(relativeY),
      worldXZ.y,
    ).toVar();
    const groundHeight = sampleTerrainHeight(
      worldXZ,
      texture(assets.resources.heightfield.texture),
    );
    const floorHeight = groundHeight.max(this.waterHeight);
    const isAboveFloor = step(floorHeight, center.y);

    const cameraMatrix = stage.uCurrentCameraWorldMatrix;
    const right = cameraMatrix.mul(vec4(1, 0, 0, 0)).xyz;
    const up = cameraMatrix.mul(vec4(0, 1, 0, 0)).xyz;
    const distance = cameraPosition.distance(center).toVar();
    const size = mix(0.02, 0.045, sizeSeed);
    const quadSize = size.max(distance.div(screenSize.y).mul(1.6)).toVar();
    const nearFade = smoothstep(0.3, 1.2, distance);
    const edgeFade = float(1).sub(
      smoothstep(15, FIELD_RADIUS, relativeXZ.length()),
    );
    const coverage = size.div(quadSize);
    this.fade.assign(isAboveFloor.mul(nearFade).mul(edgeFade).mul(coverage));
    return center
      .add(right.mul(positionGeometry.x.mul(quadSize)))
      .add(up.mul(positionGeometry.y.mul(quadSize)));
  });

  private shade = Fn(() => {
    const radius = uv().sub(0.5).length().mul(2);
    const disc = float(1).sub(smoothstep(0.35, 1, radius));
    const alpha = this.fade.mul(disc).mul(0.85).toVar();
    Discard(alpha.lessThan(0.001));
    const opaqueDepth = perspectiveDepthToViewZ(
      this.sceneDepth.sample(screenUV).r,
      cameraNear,
      cameraFar,
    ).negate();
    const gap = opaqueDepth.add(positionView.z);
    alpha.mulAssign(smoothstep(0, 0.1, gap));

    const sky = atmosphere.uSkyIrradianceUp.rgb;
    const sun = atmosphere.sunRadiance.rgb;
    const color = sky.mul(1.9).add(sun.mul(0.5));
    return vec4(color, alpha);
  });
}

const approach = (value: number, target: number, step: number) =>
  value + MathUtils.clamp(target - value, -step, step);
