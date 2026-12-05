import { CameraHelper, MOUSE, type PerspectiveCamera } from "three";
import { MapControls } from "three/addons/controls/MapControls.js";
import { debugPanel } from "./DebugPanel";
import { eventBus } from "../../app/EventBus";
import { stage } from "../../engine/render/Stage";
import { TOOLING_FLAGS } from "./toolingFlags";
import { renderDevice, type Sizes } from "../../engine/render/RenderDevice";

export class DebugCameraControls {
  private cameraHelper: CameraHelper;
  private orbitCamera: PerspectiveCamera;
  private controls: MapControls;
  private readonly offResize: VoidFunction;

  constructor() {
    this.cameraHelper = new CameraHelper(stage.playerCamera);
    this.cameraHelper.visible = false;
    stage.mainScene.add(this.cameraHelper);

    this.orbitCamera = stage.playerCamera.clone();
    this.orbitCamera.near = 0.01;
    this.orbitCamera.far = 5000;

    const controls = new MapControls(this.orbitCamera, renderDevice.canvas);
    controls.screenSpacePanning = true;
    controls.enableDamping = true;
    controls.dampingFactor = 0.05;
    controls.maxPolarAngle = Math.PI / 2.05;
    controls.minDistance = 0.1;
    controls.maxDistance = 1000;
    controls.zoomSpeed = 2;
    controls.panSpeed = 2;
    controls.rotateSpeed = 1;
    controls.mouseButtons = {
      LEFT: MOUSE.ROTATE,
      MIDDLE: MOUSE.DOLLY,
      RIGHT: MOUSE.PAN,
    };
    controls.enabled = false;
    this.controls = controls;
    this.offResize = eventBus.on("engine-render-target-resize", this.onResize);

    this.debug();
  }

  update() {
    if (this.controls.enabled) this.controls.update();
  }

  dispose() {
    this.offResize();
    this.controls.dispose();
    this.cameraHelper.removeFromParent();
    this.cameraHelper.dispose();
  }

  private onResize = ({ aspect }: Sizes) => {
    this.orbitCamera.aspect = aspect;
    this.orbitCamera.updateProjectionMatrix();
    this.cameraHelper.update();
  };

  private onPlayerCameraChange = () => {
    stage.playerCamera.updateProjectionMatrix();
    this.cameraHelper.update();
  };

  private onOrbitToggle = (isOrbitEnabled: boolean) => {
    stage.renderCamera = stage.playerCamera;
    if (isOrbitEnabled) stage.renderCamera = this.orbitCamera;
    this.cameraHelper.visible = isOrbitEnabled;
    eventBus.emit("engine-camera-change");
  };

  private debug() {
    const { controls } = this;
    const { playerCamera } = stage;
    const folder = debugPanel.engine.addFolder({
      title: "Cameras",
      expanded: false,
    });
    const player = folder.addFolder({ title: "Player" });
    player
      .addBinding(playerCamera, "near", {
        label: "Near plane",
        min: 0.01,
        max: 5,
        step: 0.01,
      })
      .on("change", this.onPlayerCameraChange);
    player
      .addBinding(playerCamera, "far", {
        label: "Far plane",
        min: 20,
        max: 300,
        step: 1,
      })
      .on("change", this.onPlayerCameraChange);

    const orbit = folder.addFolder({ title: "Orbit" });
    orbit
      .addBinding(controls, "enabled", { label: "Enabled" })
      .on("change", ({ value }) => this.onOrbitToggle(value));
    orbit.addBinding(controls, "zoomSpeed", {
      label: "Zoom speed",
      min: 0.1,
      max: 5,
      step: 0.1,
    });
    orbit.addBinding(controls, "panSpeed", {
      label: "Pan speed",
      min: 0.1,
      max: 10,
      step: 0.1,
    });
    orbit.addBinding(controls, "rotateSpeed", {
      label: "Rotate speed",
      min: 0.1,
      max: 3,
      step: 0.1,
    });
    orbit.addBinding(controls, "screenSpacePanning", {
      label: "Screen space panning",
    });
    orbit.addBinding(controls, "dampingFactor", {
      label: "Damping factor",
      min: 0.01,
      max: 0.3,
      step: 0.01,
    });
  }
}

export const debugCamera = TOOLING_FLAGS.debug
  ? new DebugCameraControls()
  : undefined;
