import { ColliderDesc } from "@dimforge/rapier3d";
import { Box3, DoubleSide, Mesh, PlaneGeometry, Vector2, Vector3 } from "three";
import {
  faceDirection,
  float,
  Fn,
  positionGeometry,
  positionLocal,
  step,
  texture,
  transformNormalToView,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { placeAtAnchor } from "../placeAtAnchor";
import { Expedition33Petals } from "./Expedition33Petals";
import { petalUniforms } from "./Expedition33PetalsCompute";
import {
  ClothCompute,
  getPlaneCell,
  TETHER_SLACK_FACTOR,
} from "../../cloth/ClothCompute";
import { UP } from "../../axes";
import { landmarks } from "../../Landmarks";
import { player } from "../../player/Player";
import { weatherSystem } from "../../weather/WeatherSystem";
import { RevoLambertMaterial } from "../../../engine/render/materials/RevoLambertMaterial";
import { RevoStandardMaterial } from "../../../engine/render/materials/RevoStandardMaterial";
import { computePass } from "../../../engine/render/compute/ComputePass";
import { shadowCasters } from "../../../engine/render/shadows/casters/ShadowCasters";
import { physics } from "../../../engine/physics/Physics";
import { assets } from "../../../engine/assets/Assets";
import { stage } from "../../../engine/render/Stage";
import { debugPanel } from "../../../engine/debug/DebugPanel";

const SIMULATION_DISTANCE_IN_METERS = 80;
const COLUMNS = 24;
const ROWS = 16;

const flagUniforms = {
  uStaffAxis: uniform(new Vector3()),
  uSizeInMeters: uniform(new Vector2()),
  uTopInMeters: uniform(0),
  uDiffuseScale: uniform(5),
  uEmissive: uniform(3),
};

export class Expedition33Flag {
  private readonly cloth: ClothCompute;
  private readonly petals: Expedition33Petals;
  private readonly origin = new Vector3();

  constructor() {
    const { expedition33FlagModel } = assets.resources;
    const staff = assets
      .getMesh("expedition-33-staff", expedition33FlagModel)
      .clone(false);
    const flag = assets.getMesh("expedition-33-flag", expedition33FlagModel);
    const staffBounds = getModelBounds(staff);
    const flagBounds = getModelBounds(flag);
    placeAtAnchor("expedition-33-flag", [staff]);
    const anchorScale = staff.scale.x;
    const staffSize = staffBounds
      .getSize(new Vector3())
      .multiplyScalar(anchorScale);
    const flagSize = flagBounds
      .getSize(new Vector3())
      .multiplyScalar(anchorScale);
    const flagTop = (flagBounds.max.y - staffBounds.min.y) * anchorScale;

    this.origin.copy(staff.position);
    const staffAxis = UP.clone().applyQuaternion(staff.quaternion);

    staff.material = new RevoStandardMaterial({
      color: 0x8a8f98,
      metalness: 0.9,
      roughness: 0.35,
    });
    stage.mainScene.add(staff);
    shadowCasters.add(staff);

    landmarks.register({
      name: "Farwatch",
      icon: "flag",
      position: staff.position,
      arrivalRadius: 15,
    });

    // physics
    const staffHalfHeight = staffSize.y / 2;
    const staffCenter = this.origin
      .clone()
      .addScaledVector(staffAxis, staffHalfHeight);
    const staffColliderDesc = ColliderDesc.cylinder(
      staffHalfHeight,
      staffSize.x / 2,
    )
      .setTranslation(...staffCenter.toArray())
      .setRotation(staff.quaternion)
      .setRestitution(0.4);
    physics.addCollider(staffColliderDesc);

    // cloth
    const { x: width, y: height } = flagSize;
    const reach = width * TETHER_SLACK_FACTOR;
    flagUniforms.uStaffAxis.value.copy(staffAxis);
    flagUniforms.uSizeInMeters.value.set(width, height);
    flagUniforms.uTopInMeters.value = flagTop;
    this.cloth = new ClothCompute({
      name: "Expedition33",
      columns: COLUMNS,
      rows: ROWS,
      dragFactor: 3,
      paddingInMeters: 0.05,
      origin: this.origin,
      reach: new Box3(
        new Vector3(-reach, flagTop - height - reach, -reach),
        new Vector3(reach, flagTop, reach),
      ),
      getFlatPosition,
      getStartPosition,
      getFreeAxes,
      getAnchorCell,
      getLinkFactor,
    });
    computePass.add(this.cloth);
    this.createFlag();
    this.petals = new Expedition33Petals(this.origin, this.cloth);

    this.debug();
  }

  private createFlag() {
    const geometry = new PlaneGeometry(1, 1, COLUMNS, ROWS);
    this.cloth.setBounds(geometry);
    const material = new Expedition33FlagMaterial(this.cloth);
    const flag = new Mesh(geometry, material);
    flag.position.copy(this.origin);
    stage.mainScene.add(flag);
    shadowCasters.add(flag, {
      positionNode: this.cloth.getPoint(
        getPlaneCell(positionLocal, this.cloth.lastCell),
      ),
    });
  }

  update() {
    const isPlayerNear =
      player.position.distanceToSquared(this.origin) <
      SIMULATION_DISTANCE_IN_METERS ** 2;
    this.petals.update(isPlayerNear);
    this.cloth.isActive = isPlayerNear;
    if (isPlayerNear) this.cloth.update();
  }

  private debug() {
    const folder = debugPanel.landmarks.addFolder({
      title: "Expedition 33",
      expanded: false,
    });
    const cloth = folder.addFolder({
      title: "Cloth simulation",
      expanded: false,
    });
    const material = folder.addFolder({ title: "Flag", expanded: false });
    cloth.addBinding(this.cloth.uWindStrength, "value", {
      label: "Wind strength",
      min: 0,
      max: 2,
    });
    cloth.addBinding(this.cloth.uWindSpeed, "value", {
      label: "Wind speed",
      min: 0,
      max: 20,
    });
    cloth.addBinding(this.cloth.uDrag, "value", {
      label: "Drag",
      min: 0,
      max: 10,
    });
    cloth.addBinding(this.cloth.uGustStrength, "value", {
      label: "Gust strength",
      min: 0,
      max: 1,
    });
    cloth.addBinding(this.cloth.uGustSpeed, "value", {
      label: "Gust speed",
      min: 0,
      max: 1,
    });
    cloth.addBinding(this.cloth.uGravity, "value", {
      label: "Gravity",
      min: 0,
      max: 20,
    });
    cloth.addBinding(this.cloth.uDamping, "value", {
      label: "Damping",
      min: 0,
      max: 8,
    });
    cloth.addBinding(this.cloth.obstacles.uPaddingInMeters, "value", {
      label: "Collision padding",
      min: 0,
      max: 1,
    });
    material.addBinding(flagUniforms.uDiffuseScale, "value", {
      label: "Diffuse scale",
      min: 0,
      max: 6,
    });
    material.addBinding(flagUniforms.uEmissive, "value", {
      label: "Emissive",
      min: 0,
      max: 40,
    });

    const petals = folder.addFolder({ title: "Petals", expanded: false });
    petals.addBinding(petalUniforms.uCalmShedRate, "value", {
      label: "Calm shed rate",
      min: 0,
      max: 0.1,
    });
    petals.addBinding(petalUniforms.uWindShedRate, "value", {
      label: "Wind shed rate",
      min: 0,
      max: 0.5,
    });
    petals.addBinding(petalUniforms.uFallSpeed, "value", {
      label: "Fall speed",
      min: 0,
      max: 3,
    });
    petals.addBinding(petalUniforms.uWindSpeed, "value", {
      label: "Wind speed",
      min: 0,
      max: 10,
    });
    petals.addBinding(petalUniforms.uSway, "value", {
      label: "Sway",
      min: 0,
      max: 3,
    });
    petals.addBinding(petalUniforms.uSpin, "value", {
      label: "Spin",
      min: 0,
      max: 6,
    });
    petals.addBinding(petalUniforms.uAirDrag, "value", {
      label: "Air drag",
      min: 0.1,
      max: 6,
    });
    petals.addBinding(petalUniforms.uSize, "value", {
      label: "Size",
      min: 0.05,
      max: 0.6,
      step: 0.01,
    });
    petals.addBinding(petalUniforms.uWhiteShare, "value", {
      label: "White share",
      min: 0,
      max: 1,
      step: 0.01,
    });
    petals.addBinding(petalUniforms.uBordeaux, "value", {
      label: "Bordeaux",
      view: "color",
      color: { type: "float" },
    });
    petals.addBinding(petalUniforms.uWhite, "value", {
      label: "White",
      view: "color",
      color: { type: "float" },
    });
  }
}

class Expedition33FlagMaterial extends RevoLambertMaterial {
  constructor(cloth: ClothCompute) {
    super();
    this.side = DoubleSide;

    const cell = getPlaneCell(positionGeometry, cloth.lastCell);
    this.positionNode = cloth.getPoint(cell);

    const normal = cloth.getNormal(cell);
    const normalView = varying(transformNormalToView(normal));
    this.normalNode = normalView.normalize().mul(faceDirection);

    const flagUv = uv();
    const flippedV = float(1).sub(flagUv.y);
    const designUv = vec2(flagUv.x, flippedV);
    const design = texture(assets.resources.expedition33FlagDiffuse, designUv);
    const brightestChannel = design.r.max(design.g).max(design.b);
    const isGold = step(0.25, brightestChannel);
    this.colorNode = design.rgb.mul(flagUniforms.uDiffuseScale);

    this.emissiveNode = design.rgb.mul(isGold.mul(flagUniforms.uEmissive));
  }
}

const getFlatPosition = Fn<[cell: Node<"vec2">], Node<"vec2">>(([cell]) =>
  cell.div(vec2(COLUMNS, ROWS)).mul(flagUniforms.uSizeInMeters),
);

const getStartPosition = Fn<[cell: Node<"vec2">], Node<"vec3">>(([cell]) => {
  const { uWindDirectionXZ } = weatherSystem;
  const windDirection = vec3(uWindDirectionXZ.x, 0, uWindDirectionXZ.y);
  const flatPosition = getFlatPosition(cell);
  const fromStaff = windDirection.mul(flatPosition.x);
  const alongStaff = flagUniforms.uTopInMeters.sub(flatPosition.y);
  return flagUniforms.uStaffAxis.mul(alongStaff).add(fromStaff);
});

const getFreeAxes = Fn<[cell: Node<"vec2">], Node<"vec3">>(([cell]) =>
  vec3(step(1, cell.x)),
);

const getAnchorCell = Fn<[cell: Node<"vec2">], Node<"vec2">>(([cell]) =>
  vec2(0, cell.y),
);

const getLinkFactor = () => float(1);

const getModelBounds = (mesh: Mesh) => {
  mesh.geometry.computeBoundingBox();
  const bounds = mesh.geometry.boundingBox ?? new Box3();
  return bounds.clone().applyMatrix4(mesh.matrix);
};
