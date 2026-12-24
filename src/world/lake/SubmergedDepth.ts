import {
  HalfFloatType,
  NoBlending,
  OrthographicCamera,
  RedFormat,
  RenderTarget,
} from "three";
import { float, Fn, positionWorld, texture, vec2, vec4 } from "three/tsl";
import { type Node, NodeMaterial } from "three/webgpu";
import { realmConfig } from "../realmConfig";
import { renderDevice } from "../../engine/render/RenderDevice";
import { stage } from "../../engine/render/Stage";
import { SURFACE_LAYER } from "../../engine/render/SurfaceHeight";

export const LAKE_CELLS_PER_SIDE = 512;
export const LAKE_METERS_PER_CELL = 0.16;
const LAKE_SIZE_IN_METERS = LAKE_CELLS_PER_SIDE * LAKE_METERS_PER_CELL;
const HALF_LAKE_IN_METERS = LAKE_SIZE_IN_METERS / 2;
const LAKE_CENTER_X = 3;
const LAKE_CENTER_Z = -9;
const CAMERA_DEPTH_IN_METERS = 10;
const DEEPEST_FELT_IN_METERS = 1;
const { WATER_SURFACE_Y_IN_METERS } = realmConfig;

class SubmergedDepth {
  // r -> meters below the water surface
  private readonly maps = [createMap(), createMap()];
  readonly latestMap = texture(this.maps[0].texture);
  readonly previousMap = texture(this.maps[1].texture);
  private readonly material = new SubmergedDepthMaterial();
  private readonly camera = new OrthographicCamera(
    -HALF_LAKE_IN_METERS,
    HALF_LAKE_IN_METERS,
    HALF_LAKE_IN_METERS,
    -HALF_LAKE_IN_METERS,
    0,
    CAMERA_DEPTH_IN_METERS,
  );

  constructor() {
    const cameraY = WATER_SURFACE_Y_IN_METERS - CAMERA_DEPTH_IN_METERS;
    this.camera.position.set(LAKE_CENTER_X, cameraY, LAKE_CENTER_Z);
    this.camera.rotation.x = Math.PI / 2;
    this.camera.layers.set(SURFACE_LAYER);
  }

  render() {
    this.maps.reverse();
    const [latestMap, previousMap] = this.maps;

    const previousRenderTarget = renderDevice.renderer.getRenderTarget();
    renderDevice.renderer.setRenderTarget(latestMap);
    stage.mainScene.overrideMaterial = this.material;
    renderDevice.renderer.render(stage.mainScene, this.camera);
    stage.mainScene.overrideMaterial = null;
    renderDevice.renderer.setRenderTarget(previousRenderTarget);

    this.latestMap.value = latestMap.texture;
    this.previousMap.value = previousMap.texture;
  }
}

export const toLakeUv = Fn<[worldXZ: Node<"vec2">], Node<"vec2">>(
  ([worldXZ]) => {
    const metersEast = worldXZ.x.sub(LAKE_CENTER_X);
    const metersNorth = float(LAKE_CENTER_Z).sub(worldXZ.y);
    const fromCenter = vec2(metersEast, metersNorth);
    return fromCenter.div(LAKE_SIZE_IN_METERS).add(0.5);
  },
);

const createMap = () =>
  new RenderTarget(LAKE_CELLS_PER_SIDE, LAKE_CELLS_PER_SIDE, {
    format: RedFormat,
    type: HalfFloatType,
    samples: 4,
  });

class SubmergedDepthMaterial extends NodeMaterial {
  constructor() {
    super();
    this.blending = NoBlending;
    const depth = float(WATER_SURFACE_Y_IN_METERS).sub(positionWorld.y);
    const feltDepth = depth.clamp(0, DEEPEST_FELT_IN_METERS);
    this.fragmentNode = vec4(feltDepth, 0, 0, 1);
  }
}

export const submergedDepth = new SubmergedDepth();
