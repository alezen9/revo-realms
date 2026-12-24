import {
  DoubleSide,
  HalfFloatType,
  type Mesh,
  NearestFilter,
  NoBlending,
  OrthographicCamera,
  RenderTarget,
  Vector2,
  Vector3,
} from "three";
import {
  Fn,
  normalWorldGeometry,
  positionWorld,
  texture,
  uniform,
  vec4,
} from "three/tsl";
import { type Node, NodeMaterial } from "three/webgpu";
import { renderDevice } from "./RenderDevice";
import { stage } from "./Stage";

export const SURFACE_MAP_METERS = 112;
const HALF_MAP_METERS = SURFACE_MAP_METERS / 2;
const MAP_PIXELS = 512;
const PIXELS_PER_METER = MAP_PIXELS / SURFACE_MAP_METERS;
const METERS_ALONG_VIEW = 63;
const CAMERA_HEIGHT = 50;
const CAMERA_REACH = 60;
export const SURFACE_LAYER = 1;

export class SurfaceHeight {
  readonly uCenterXZ = uniform(new Vector2());
  private readonly material = new SurfaceHeightMaterial();
  private readonly map = new RenderTarget(MAP_PIXELS, MAP_PIXELS, {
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
  private readonly center = new Vector3();

  constructor() {
    this.camera.rotation.x = -Math.PI / 2;
    this.camera.layers.set(SURFACE_LAYER);
  }

  add(mesh: Mesh) {
    mesh.layers.enable(SURFACE_LAYER);
  }

  sample = Fn<[positionXZ: Node<"vec2">], Node<"vec4">>(([positionXZ]) => {
    const fromCenter = positionXZ.sub(this.uCenterXZ);
    const mapUv = fromCenter.div(SURFACE_MAP_METERS).add(0.5);
    return texture(this.map.texture, mapUv);
  });

  // compileAsync loses the positionNode of each mesh
  warmup() {
    this.render();
  }

  render() {
    const { renderer } = renderDevice;
    const { autoClear } = renderer;
    const { mainCamera } = stage;
    const { uCenterXZ, camera, center } = this;

    mainCamera
      .getWorldDirection(center)
      .multiplyScalar(METERS_ALONG_VIEW)
      .add(mainCamera.position);

    // whole pixels keep the edges still while the map moves
    uCenterXZ.value
      .set(center.x, center.z)
      .multiplyScalar(PIXELS_PER_METER)
      .round()
      .divideScalar(PIXELS_PER_METER);
    camera.position.set(uCenterXZ.value.x, CAMERA_HEIGHT, uCenterXZ.value.y);

    const previousRenderTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(this.map);
    renderer.autoClear = false;
    renderer.clear();
    for (const scene of stage.scenes) {
      scene.overrideMaterial = this.material;
      renderer.render(scene, camera);
      scene.overrideMaterial = null;
    }
    renderer.autoClear = autoClear;
    renderer.setRenderTarget(previousRenderTarget);
  }
}

class SurfaceHeightMaterial extends NodeMaterial {
  constructor() {
    super();
    this.side = DoubleSide;
    this.blending = NoBlending;
    this.fragmentNode = vec4(normalWorldGeometry, positionWorld.y);
  }
}

export const surfaceHeight = new SurfaceHeight();
