import { QueryFilterFlags } from "@dimforge/rapier3d";
import { LineSegments2 } from "three/examples/jsm/lines/webgpu/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/Addons.js";
import { Line2NodeMaterial } from "three/webgpu";
import { physics } from "../../physics/Physics";
import { stage } from "../../rendering/scene/Stage";
import { debugPanel } from "./DebugPanel";
import { TOOLING_FLAGS } from "./toolingFlags";

export class PhysicsDebug {
  private fixedRevision = -1;
  private fixedDebugMesh?: LineSegments2;
  private dynamicDebugMesh?: LineSegments2;
  private dynamicDebugGeometry?: LineSegmentsGeometry;
  private debug = { enabled: false };

  constructor() {
    this.setupDebug();
  }

  private setupDebug() {
    const folder = debugPanel.engine.addFolder({
      title: "Physics",
      expanded: false,
    });

    folder
      .addBinding(this.debug, "enabled", { label: "Debug render" })
      .on("change", ({ value }) => this.setDebugEnabled(value));
  }

  private setDebugEnabled(enabled: boolean) {
    this.debug.enabled = enabled;
    if (this.fixedDebugMesh) this.fixedDebugMesh.visible = enabled;
    if (this.dynamicDebugMesh) this.dynamicDebugMesh.visible = enabled;
  }

  private createDebugMesh(positions: Float32Array) {
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(positions);

    const material = new Line2NodeMaterial();

    const debugMesh = new LineSegments2(geometry, material);
    debugMesh.frustumCulled = false;
    return { debugMesh, geometry };
  }

  private createFixedDebugMesh() {
    if (this.fixedRevision === physics.colliderRevision) return;
    this.fixedRevision = physics.colliderRevision;
    this.disposeMesh(this.fixedDebugMesh);
    this.fixedDebugMesh = undefined;

    const vertices = physics.debugVertices(QueryFilterFlags.ONLY_FIXED);
    if (!vertices.length) return;

    const { debugMesh } = this.createDebugMesh(vertices);
    this.fixedDebugMesh = debugMesh;
    debugMesh.visible = this.debug.enabled;
    stage.mainScene.add(debugMesh);
  }

  private updateDynamicDebugMesh() {
    const vertices = physics.debugVertices(QueryFilterFlags.EXCLUDE_FIXED);
    if (!vertices.length) {
      if (this.dynamicDebugMesh) this.dynamicDebugMesh.visible = false;
      return;
    }

    if (!this.dynamicDebugMesh) {
      const { debugMesh, geometry } = this.createDebugMesh(vertices);
      this.dynamicDebugMesh = debugMesh;
      this.dynamicDebugGeometry = geometry;
      debugMesh.visible = this.debug.enabled;
      stage.mainScene.add(debugMesh);
      return;
    }

    this.dynamicDebugMesh.visible = true;
    if (!this.dynamicDebugGeometry) return;
    const instanceStart = this.dynamicDebugGeometry.attributes.instanceStart;
    const instanceEnd = this.dynamicDebugGeometry.attributes.instanceEnd;
    const positions = instanceStart.array;

    if (positions.length !== vertices.length) {
      this.dynamicDebugGeometry.setPositions(vertices);
      return;
    }

    positions.set(vertices);
    instanceStart.needsUpdate = true;
    instanceEnd.needsUpdate = true;
  }

  update() {
    if (!this.debug.enabled) return;

    this.createFixedDebugMesh();
    this.updateDynamicDebugMesh();
  }

  private disposeMesh(mesh?: LineSegments2) {
    mesh?.removeFromParent();
    mesh?.geometry.dispose();
    mesh?.material.dispose();
  }

  dispose() {
    this.disposeMesh(this.fixedDebugMesh);
    this.disposeMesh(this.dynamicDebugMesh);
  }
}

export const physicsDebug = TOOLING_FLAGS.debug
  ? new PhysicsDebug()
  : undefined;
