import { CylinderGeometry, DoubleSide } from "three";
import {
  cameraPosition,
  float,
  Fn,
  hash,
  instanceIndex,
  mix,
  positionGeometry,
  uniform,
  uv,
  varyingProperty,
  vec3,
} from "three/tsl";
import { Mesh, MeshBasicNodeMaterial } from "three/webgpu";
import { debugPanel } from "../../../engine/debug/DebugPanel";
import { stage } from "../../../engine/render/Stage";
import {
  DROP_COUNT,
  getFalls,
  getLanding,
  getRainLight,
  isInFrontOfScene,
  isOnLake,
} from "./Rain";

const SIDE_COUNT = 16;
const SPIKE_COUNT = 5;
const CROWN_SHARE_OF_FALL = 0.12;
const RING_SHARE_OF_FALL = 0.35;
const CROWN_LEAN = 0.5;
const RING_LINE_METERS = 0.06;
const LIFT_METERS = 0.02;

const uniforms = {
  uCrownOpacity: uniform(0.8),
  uCrownRadiusInMeters: uniform(0.12),
  uCrownHeightInMeters: uniform(0.18),
  uRingOpacity: uniform(0.35),
  uRingRadiusInMeters: uniform(0.3),
};

export class RainSplashes {
  private readonly mesh;

  constructor() {
    this.mesh = this.createMesh();

    this.debug();
  }

  private createMesh() {
    const geometry = new CylinderGeometry(1, 1, 1, SIDE_COUNT, 1, true);
    const mesh = new Mesh(geometry, new RainSplashMaterial());
    mesh.count = DROP_COUNT;
    mesh.name = "rain-splashes";
    mesh.frustumCulled = false;
    stage.weatherScene.add(mesh);
    return mesh;
  }

  update(amount: number) {
    this.mesh.visible = amount > 0;
  }

  private debug() {
    const folder = debugPanel.world.addFolder({
      title: "Rain splashes",
      expanded: false,
    });
    folder.addBinding(uniforms.uCrownOpacity, "value", {
      label: "Crown opacity",
      min: 0,
      max: 1,
      step: 0.01,
    });
    folder.addBinding(uniforms.uCrownRadiusInMeters, "value", {
      label: "Crown radius (m)",
      min: 0.02,
      max: 0.4,
      step: 0.01,
    });
    folder.addBinding(uniforms.uCrownHeightInMeters, "value", {
      label: "Crown height (m)",
      min: 0.02,
      max: 0.5,
      step: 0.01,
    });
    folder.addBinding(uniforms.uRingOpacity, "value", {
      label: "Lake ring opacity",
      min: 0,
      max: 1,
      step: 0.01,
    });
    folder.addBinding(uniforms.uRingRadiusInMeters, "value", {
      label: "Lake ring radius (m)",
      min: 0.05,
      max: 1,
      step: 0.01,
    });
  }
}

// one short tube per drop: its rim rises into a crown on the ground and lies flat as a ring on the lake
class RainSplashMaterial extends MeshBasicNodeMaterial {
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

    const rimFade = float(1).sub(uv().y.mul(2).sub(1).abs());
    this.opacityNode = this.fade.mul(rimFade).mul(isInFrontOfScene());
  }

  private getVertexPosition = Fn(() => {
    const {
      uCrownOpacity,
      uCrownRadiusInMeters,
      uCrownHeightInMeters,
      uRingOpacity,
      uRingRadiusInMeters,
    } = uniforms;
    const falls = getFalls(hash(instanceIndex)).toVar();
    const landing = getLanding(falls.floor().sub(1)).toVar();
    const onLake = isOnLake(landing.y).toVar();

    const lifetime = mix(CROWN_SHARE_OF_FALL, RING_SHARE_OF_FALL, onLake);
    const age = falls.fract().div(lifetime).min(1).toVar();
    const fullRadius = mix(uCrownRadiusInMeters, uRingRadiusInMeters, onLake);
    const radius = age.sqrt().mul(fullRadius);
    const rise = age.mul(float(1).sub(age)).mul(4);
    const spike = uv().x.mul(SPIKE_COUNT).fract().sub(0.5).abs().mul(2);
    const crownHeight = rise.mul(mix(0.3, 1, spike)).mul(uCrownHeightInMeters);
    const rimHeight = mix(crownHeight, 0, onLake);
    const rimWidth = mix(crownHeight.mul(CROWN_LEAN), RING_LINE_METERS, onLake);

    const outward = positionGeometry.xz.mul(radius.add(rimWidth.mul(uv().y)));
    const height = rimHeight.mul(uv().y).add(LIFT_METERS);

    const towardCamera = cameraPosition.xz.sub(landing.xz).normalize();
    const facing = positionGeometry.xz.dot(towardCamera).mul(0.5).add(0.5);
    const opacity = mix(uCrownOpacity, uRingOpacity, onLake);
    const ageFade = float(1).sub(age);
    this.fade.assign(opacity.mul(landing.w).mul(facing).mul(ageFade));

    return landing.xyz.add(vec3(outward.x, height, outward.y));
  });
}
