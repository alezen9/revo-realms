import {
  DoubleSide,
  HalfFloatType,
  type Mesh,
  NearestFilter,
  NoBlending,
  type Object3D,
  OrthographicCamera,
  RedFormat,
  RenderTarget,
  Vector2,
} from "three";
import { Fn, positionWorld, texture, uniform, vec4 } from "three/tsl";
import { type Node, NodeMaterial } from "three/webgpu";
import { renderDevice } from "./RenderDevice";
import { stage } from "./Stage";

const MAP_METERS = 64;
const HALF_MAP_METERS = MAP_METERS / 2;
const MAP_PIXELS = 512;
const PIXELS_PER_METER = MAP_PIXELS / MAP_METERS;
const CAMERA_HEIGHT = 50;
const CAMERA_REACH = 60;
const SURFACE_LAYER = 1;

export class SurfaceHeight {
  private readonly uCenterXZ = uniform(new Vector2());
  private readonly material = new SurfaceHeightMaterial();
  private readonly map = new RenderTarget(MAP_PIXELS, MAP_PIXELS, {
    format: RedFormat,
    type: HalfFloatType,
    minFilter: NearestFilter,
    magFilter: NearestFilter,
  });
  private readonly camera = new OrthographicCamera(
    -HALF_MAP_METERS,
    HALF_MAP_METERS,
    HALF_MAP_METERS,
    -HALF_MAP_METERS,
    0,
    CAMERA_REACH,
  );
  private followed!: Object3D;

  constructor() {
    this.camera.rotation.x = -Math.PI / 2;
    this.camera.layers.set(SURFACE_LAYER);
  }

  add(mesh: Mesh) {
    mesh.layers.enable(SURFACE_LAYER);
  }

  follow(object: Object3D) {
    this.followed = object;
  }

  sample = Fn<[positionXZ: Node<"vec2">], Node<"float">>(([positionXZ]) => {
    const fromCenter = positionXZ.sub(this.uCenterXZ);
    const mapUv = fromCenter.div(MAP_METERS).add(0.5);
    return texture(this.map.texture, mapUv).r;
  });

  // compileAsync loses the positionNode of each mesh
  warmup() {
    this.render();
  }

  render() {
    const { renderer } = renderDevice;
    const { mainScene } = stage;
    const { uCenterXZ, camera, followed } = this;

    // whole pixels keep the edges still while the map moves
    uCenterXZ.value
      .set(followed.position.x, followed.position.z)
      .multiplyScalar(PIXELS_PER_METER)
      .round()
      .divideScalar(PIXELS_PER_METER);
    camera.position.set(uCenterXZ.value.x, CAMERA_HEIGHT, uCenterXZ.value.y);

    const previousRenderTarget = renderer.getRenderTarget();
    mainScene.overrideMaterial = this.material;
    renderer.setRenderTarget(this.map);
    renderer.render(mainScene, camera);
    renderer.setRenderTarget(previousRenderTarget);
    mainScene.overrideMaterial = null;
  }
}

class SurfaceHeightMaterial extends NodeMaterial {
  constructor() {
    super();
    this.side = DoubleSide;
    this.blending = NoBlending;
    this.fragmentNode = vec4(positionWorld.y, 0, 0, 1);
  }
}

export const surfaceHeight = new SurfaceHeight();
