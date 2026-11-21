import {
  AnimationClip,
  type AnimationAction,
  AnimationMixer,
  Color,
  DoubleSide,
  Group,
  LoopOnce,
  MathUtils,
  Mesh,
  SphereGeometry,
  Vector3,
} from "three";
import { normalMap, texture, uniform, uv } from "three/tsl";
import type { State } from "../../Game";
import { assets, debugPanel, eventBus, graphics, stage } from "../../systems";
import { srgbColorTarget } from "../../systems/debug/tweakpaneColor";
import { VSMReceiverStandardMaterial } from "../../systems/vsm/VSMReceiverMaterials";
import { realmConfig } from "../realmConfig";
import type { WaterLilies } from "../waterLilies/WaterLilies";

const TRIGGER_RADIUS = 6;
const HOP_REACH = 4;
const COOLDOWN = 0.1;
const RESPAWN_DISTANCE = 10;
const FLEE_SPEED = 14;
const TAKEOFF_SECONDS = 0.2;
const LANDING_SECONDS = 20 / 30;

const uTint = uniform(new Color(1, 1, 1));
const uDiffuseScale = uniform(0.8);
const uNormalScale = uniform(1);

type Spot = {
  readonly position: Vector3;
  readonly radius: number;
  readonly type: "lily" | "rock" | "shore" | "grass";
};

type Hop = {
  target: Spot;
  startYaw: number;
  takeoff?: Vector3;
  height: number;
};

type Frog = {
  root: Group;
  size: number;
  mixer: AnimationMixer;
  jump: AnimationAction;
  shadow: Mesh;
  current: Spot;
  lastSpawn: Spot;
  hop?: Hop;
  cooldown: number;
  isEscaping: boolean;
  isHidden: boolean;
};

const distanceSquared = (a: Vector3, b: Vector3) =>
  (a.x - b.x) ** 2 + (a.z - b.z) ** 2;

export class Frogs {
  private readonly waterLilies: WaterLilies;
  private readonly occupiedLilies = new Set<Vector3>();
  private readonly spots: Spot[];
  private readonly lilies: readonly Spot[];
  private readonly grass: Spot[];
  private readonly frogs: Frog[] = [];

  constructor(lilies: WaterLilies) {
    this.waterLilies = lilies;
    this.lilies = lilies.perches;
    const rocks = this.readSpots("frog-rock-spots", "rock");
    const shore = this.readSpots("frog-shore-spots", "shore");
    this.grass = this.readSpots("frog-grass-spots", "grass");
    this.addMapEdgeSpots(shore);
    this.spots = [...this.lilies, ...rocks, ...shore, ...this.grass];

    const bigFrogScale = 1.65;
    const bigFrog = this.createFrog(bigFrogScale);
    const smallFrogScale = 1.25;
    const smallFrog = this.createFrog(smallFrogScale);
    this.frogs.push(bigFrog, smallFrog);
    eventBus.on("engine-render-update", this.onRenderUpdate);
    this.debug();
  }

  private createFrog(size: number): Frog {
    const availableLilies = this.lilies.filter(
      (spot) => !this.occupiedLilies.has(spot.position),
    );
    const connectedLilies = availableLilies.filter((spot) =>
      this.spots.some(
        (other) =>
          other !== spot &&
          distanceSquared(spot.position, other.position) <= HOP_REACH ** 2,
      ),
    );
    const candidates = connectedLilies.length
      ? connectedLilies
      : availableLilies;
    const startingPerch =
      candidates[Math.floor(Math.random() * candidates.length)];
    if (!startingPerch) throw new Error("Frog needs a lily to perch on");
    this.occupiedLilies.add(startingPerch.position);

    const { frogModel, frogDiffuse, frogNormal } = assets.resources;
    const model = frogModel.scene.clone();
    const mesh = model.getObjectByName("Frog");
    const jumpClip = AnimationClip.findByName(frogModel.animations, "Jump");
    if (!(mesh instanceof Mesh) || !jumpClip)
      throw new Error("Frog needs a mesh and a Jump animation");

    const material = new VSMReceiverStandardMaterial();
    material.colorNode = texture(frogDiffuse, uv())
      .rgb.mul(uTint)
      .mul(uDiffuseScale);
    material.normalNode = normalMap(texture(frogNormal, uv()), uNormalScale);
    material.roughness = 0.65;
    material.metalness = 0;
    material.side = DoubleSide;
    mesh.material = material;
    mesh.frustumCulled = false;

    const root = new Group();
    root.name = "frog";
    root.scale.setScalar(size);
    root.add(model);
    root.position.copy(startingPerch.position);
    stage.mainScene.add(root);
    const shadow = new Mesh(new SphereGeometry(1, 8, 6));
    shadow.name = "frog-shadow";
    shadow.position.set(0, 0.1, 0);
    shadow.scale.set(0.22, 0.1, 0.26);
    shadow.visible = false;
    root.add(shadow);
    graphics.vsmPass.registerCaster(shadow, { type: "dynamic" });

    const mixer = new AnimationMixer(model);
    const jump = mixer.clipAction(jumpClip).setLoop(LoopOnce, 1);
    jump.clampWhenFinished = true;
    return {
      root,
      size,
      mixer,
      jump,
      shadow,
      current: startingPerch,
      lastSpawn: startingPerch,
      cooldown: 0,
      isEscaping: false,
      isHidden: false,
    };
  }

  private readSpots(name: string, type: "rock" | "shore" | "grass") {
    const group = assets.getObject(name, assets.resources.terrainModel);
    group.updateWorldMatrix(true, true);
    const spots: Spot[] = [];
    for (const marker of group.children) {
      const position = marker.getWorldPosition(new Vector3());
      const scale = marker.getWorldScale(new Vector3());
      spots.push({ position, radius: scale.x, type });
    }
    return spots;
  }

  private addMapEdgeSpots(shore: Spot[]) {
    const { HALF_MAP_SIZE } = realmConfig;
    for (const spot of shore) {
      const { x, z } = spot.position;
      if (HALF_MAP_SIZE - Math.abs(x) < HOP_REACH - 0.25) {
        this.grass.push({
          position: new Vector3(Math.sign(x) * (HALF_MAP_SIZE + 0.25), 0, z),
          radius: spot.radius,
          type: "grass",
        });
      }
      if (HALF_MAP_SIZE - Math.abs(z) < HOP_REACH - 0.25) {
        this.grass.push({
          position: new Vector3(x, 0, Math.sign(z) * (HALF_MAP_SIZE + 0.25)),
          radius: spot.radius,
          type: "grass",
        });
      }
    }
  }

  private findDestination(frog: Frog, player: Vector3) {
    let destination: Spot | undefined;
    let grassDistance = Infinity;
    let farthest = -Infinity;
    const currentDistance = distanceSquared(player, frog.current.position);
    for (const spot of this.spots) {
      if (spot === frog.current) continue;
      if (spot.type === "lily" && this.occupiedLilies.has(spot.position))
        continue;
      const hopDistance = distanceSquared(frog.current.position, spot.position);
      if (hopDistance === 0 || hopDistance > HOP_REACH ** 2) continue;
      const distance = distanceSquared(player, spot.position);
      if (distance <= currentDistance) continue;
      let nearestGrass = Infinity;
      for (const grass of this.grass) {
        nearestGrass = Math.min(
          nearestGrass,
          distanceSquared(spot.position, grass.position),
        );
      }
      if (nearestGrass > grassDistance) continue;
      if (nearestGrass === grassDistance && distance <= farthest) continue;
      grassDistance = nearestGrass;
      farthest = distance;
      destination = spot;
    }
    return destination;
  }

  private startHop(frog: Frog, target: Spot) {
    if (target.type === "lily") this.occupiedLilies.add(target.position);
    frog.hop = {
      target,
      startYaw: frog.root.rotation.y,
      height: 0,
    };
    const distance = Math.sqrt(
      distanceSquared(frog.current.position, target.position),
    );
    const flightDuration = Math.max(0.2, distance / FLEE_SPEED);
    frog.jump
      .reset()
      .setEffectiveTimeScale(
        (LANDING_SECONDS - TAKEOFF_SECONDS) / flightDuration,
      )
      .play();
    frog.mixer.update(0);
  }

  private updateHop(frog: Frog, hop: Hop) {
    const { position, rotation } = frog.root;
    const { target, startYaw } = hop;
    const { time } = frog.jump;
    if (!hop.takeoff) {
      position.copy(frog.current.position);
      const heading = Math.atan2(
        target.position.x - position.x,
        target.position.z - position.z,
      );
      const turn =
        MathUtils.euclideanModulo(heading - startYaw + Math.PI, Math.PI * 2) -
        Math.PI;
      rotation.y =
        startYaw + turn * MathUtils.smoothstep(time, 0, TAKEOFF_SECONDS);
      if (time < TAKEOFF_SECONDS) return;
      if (distanceSquared(position, target.position) > HOP_REACH ** 2) {
        if (target.type === "lily") this.occupiedLilies.delete(target.position);
        frog.hop = undefined;
        frog.jump.stop();
        frog.mixer.update(0);
        return;
      }
      hop.takeoff = position.clone();
      if (frog.current.type === "lily") {
        const direction = new Vector3().subVectors(target.position, position);
        this.waterLilies.pushPerch(frog.current.position, direction);
      }
      const distance = Math.sqrt(distanceSquared(position, target.position));
      hop.height = Math.min(distance * 0.2, 1.3);
    }

    const progress = MathUtils.clamp(
      (time - TAKEOFF_SECONDS) / (LANDING_SECONDS - TAKEOFF_SECONDS),
      0,
      1,
    );
    position.lerpVectors(hop.takeoff, target.position, progress);
    position.y += 4 * hop.height * progress * (1 - progress);
    if (time < frog.jump.getClip().duration) return;

    if (frog.current.type === "lily")
      this.occupiedLilies.delete(frog.current.position);
    frog.current = target;
    if (target.type === "shore") frog.isEscaping = true;
    frog.hop = undefined;
    frog.cooldown = COOLDOWN;
    frog.jump.stop();
    frog.mixer.update(0);
    if (target.type !== "grass") return;

    frog.isEscaping = false;
    frog.isHidden = true;
    frog.root.visible = false;
    graphics.vsmPass.unregisterCaster(frog.shadow);
  }

  private updateFrog(frog: Frog, { player, delta }: State) {
    const { position } = player;
    if (frog.isHidden) {
      if (distanceSquared(position, frog.root.position) < RESPAWN_DISTANCE ** 2)
        return;
      const candidates = this.lilies.filter(
        (spot) =>
          !this.occupiedLilies.has(spot.position) &&
          distanceSquared(position, spot.position) >= RESPAWN_DISTANCE ** 2,
      );
      if (candidates.length > 1) {
        const previousIndex = candidates.indexOf(frog.lastSpawn);
        if (previousIndex >= 0) candidates.splice(previousIndex, 1);
      }
      const perch = candidates[Math.floor(Math.random() * candidates.length)];
      if (!perch) return;
      frog.current = perch;
      this.occupiedLilies.add(perch.position);
      frog.lastSpawn = perch;
      frog.root.position.copy(perch.position);
      frog.root.visible = true;
      frog.isHidden = false;
      graphics.vsmPass.registerCaster(frog.shadow, { type: "dynamic" });
      return;
    }

    frog.mixer.update(delta);
    if (frog.hop) {
      this.updateHop(frog, frog.hop);
      return;
    }

    frog.root.position.copy(frog.current.position);
    frog.cooldown = Math.max(0, frog.cooldown - delta);
    const isPlayerNear =
      distanceSquared(frog.root.position, position) <= TRIGGER_RADIUS ** 2;
    if (isPlayerNear && frog.current.type === "shore") frog.isEscaping = true;
    if (!isPlayerNear && !frog.isEscaping) {
      return;
    }
    if (frog.cooldown > 0) return;

    const destination = this.findDestination(frog, position);
    if (!destination) return;

    this.startHop(frog, destination);
  }

  private onRenderUpdate = (state: State) => {
    for (const frog of this.frogs) this.updateFrog(frog, state);
  };

  private debug() {
    const folder = debugPanel.world.addFolder({
      title: "Frogs",
      expanded: false,
    });
    folder.addBinding(srgbColorTarget(uTint.value), "value", {
      label: "Tint",
      view: "color",
      color: { type: "float" },
    });
    folder.addBinding(uDiffuseScale, "value", {
      label: "Diffuse scale",
      min: 0,
      max: 5,
    });
    folder.addBinding(uNormalScale, "value", {
      label: "Normal scale",
      min: 0,
      max: 4,
      step: 0.01,
    });
    const scale = { value: 1 };
    folder
      .addBinding(scale, "value", {
        label: "Scale",
        min: 0.5,
        max: 2,
        step: 0.01,
      })
      .on("change", ({ value }) => {
        for (const frog of this.frogs)
          frog.root.scale.setScalar(frog.size * value);
      });
  }
}
