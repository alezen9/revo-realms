import { Matrix4, Vector2, Vector3 } from "three";
import { SHADOW_FIRST_TEXEL_METERS, SHADOW_PAGE_TEXELS } from "../shadowConfig";

const MIDDLE_OF_SLICE = 0.5;

// the sun one level's pages were drawn for
export class ShadowLevelLight {
  // world -> pages of the level as they were drawn
  // xy -> page widths across the sun rays
  // z -> slices along them, away from the sun
  readonly pageMatrix = new Matrix4();
  // the same, following the sun since the pages were drawn
  readonly readMatrix = new Matrix4();
  // how far the sun has slid the shadows since, in texels
  shiftSquared = 0;
  private readonly texelMeters;
  private readonly pageScale = new Matrix4();
  private readonly sunRay = new Vector3();
  private readonly lightX = new Vector3();
  private readonly lightY = new Vector3();
  private readonly cameraBefore = new Vector3();
  private readonly cameraAfter = new Vector3();
  private readonly shiftInTexels = new Vector2();

  constructor(level: number) {
    this.texelMeters = SHADOW_FIRST_TEXEL_METERS * 2 ** level;
  }

  setLightRadius(lightRadius: number) {
    const texelsPerMeter = 1 / this.texelMeters;
    const pagesPerMeter = texelsPerMeter / SHADOW_PAGE_TEXELS;
    const slicesPerMeter = texelsPerMeter * lightRadius;
    this.pageScale.makeScale(pagesPerMeter, pagesPerMeter, slicesPerMeter);
  }

  // a caster one texel of blur away sits texel / lightRadius before the surface,
  // so the sun turning slides its shadow by the same texels at every level
  followSun(sunRay: Vector3, lightRadius: number) {
    const { pageMatrix, readMatrix, shiftInTexels } = this;
    const along = sunRay.dot(this.sunRay);
    const across = sunRay.dot(this.lightX);
    const up = sunRay.dot(this.lightY);
    shiftInTexels.set(across, up).divideScalar(along * lightRadius);
    readMatrix.copy(pageMatrix);
    readMatrix.elements[12] -= shiftInTexels.x / SHADOW_PAGE_TEXELS;
    readMatrix.elements[13] -= shiftInTexels.y / SHADOW_PAGE_TEXELS;
    const isAhead = along > 0;
    this.shiftSquared = isAhead ? shiftInTexels.lengthSq() : Infinity;
  }

  // turning around the camera keeps nearby shadow texels in place
  turn(sunRay: Vector3, cameraPosition: Vector3) {
    const { pageMatrix, cameraBefore, cameraAfter } = this;
    cameraBefore.copy(cameraPosition).applyMatrix4(pageMatrix);
    this.reset(sunRay);
    cameraAfter.copy(cameraPosition).applyMatrix4(pageMatrix);
    const offset = cameraBefore.sub(cameraAfter);
    offset.z += MIDDLE_OF_SLICE;
    pageMatrix.setPosition(offset);
  }

  // turns add up to an offset, a new light drops it to keep the numbers small
  reset(sunRay: Vector3) {
    const { pageMatrix, lightX, lightY } = this;
    this.sunRay.copy(sunRay);
    const horizontalSquared = sunRay.x * sunRay.x + sunRay.z * sunRay.z;
    const isVertical = horizontalSquared < 1e-8;
    if (isVertical) lightX.set(1, 0, 0);
    else lightX.set(sunRay.z, 0, -sunRay.x).normalize();
    lightY.crossVectors(sunRay, lightX).normalize();
    pageMatrix.makeBasis(lightX, lightY, sunRay).transpose();
    pageMatrix.premultiply(this.pageScale);
    pageMatrix.setPosition(0, 0, MIDDLE_OF_SLICE);
  }
}
