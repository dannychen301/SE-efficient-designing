import type { Vec3 } from './types.ts'

/** Convert a face hit point in grid-local metres to the adjacent voxel. */
export function gridCellFromFacePoint(localPoint: Vec3, unit: number, faceNormal: Vec3): Vec3 {
  return localPoint.map((value, axis) => Math.floor(value / unit + faceNormal[axis] * 1e-4 + (faceNormal[axis] === 0 ? 1e-7 : 0))) as Vec3
}

/**
 * Resolve a hit on rendered geometry to a cell on a block's logical face.
 * Some vanilla mechanical models (notably LargeStator) are offset from their
 * grid bounds. Clamp only the tangential coordinates to the block footprint;
 * snap the face coordinate to the exact logical voxel boundary.
 */
export function logicalBlockFaceCell(localPoint: Vec3, unit: number, min: Vec3, size: Vec3, normal: Vec3): Vec3 {
  const coordinates = [...localPoint] as Vec3
  for (let axis = 0; axis < 3; axis++) {
    const low = min[axis], high = low + size[axis]
    if (normal[axis] > 0) coordinates[axis] = high * unit
    else if (normal[axis] < 0) coordinates[axis] = low * unit
    else coordinates[axis] = Math.min(high * unit - unit * 1e-5, Math.max(low * unit + unit * 1e-5, coordinates[axis]))
  }
  return gridCellFromFacePoint(coordinates,unit,normal)
}

/** Pick the nearest logical block face in block-local space.
 *
 * Use the block's logical extents rather than render-triangle normals. Rounded
 * mechanical proxies (rotors/hinges) have curved triangles whose normals can
 * point diagonally or flip near seams even though the clicked location clearly
 * belongs to one of the six grid faces.
 */
export function blockLocalFaceAxis(localPoint: Vec3, dimensions: Vec3): Vec3 {
  const ratios = localPoint.map((value, axis) => Math.abs(value) / Math.max(dimensions[axis], 1e-8))
  const axis = ratios.indexOf(Math.max(...ratios))
  const normal: Vec3 = [0, 0, 0]
  normal[axis] = localPoint[axis] >= 0 ? 1 : -1
  return normal
}

/** Resolve a mechanical proxy hit to the nearest enabled game MountPoint patch.
 *
 * Mechanical render meshes are not centered on their logical grid bounds (the
 * stator body is deliberately lowered to its vanilla model origin). Choosing
 * the nearest axis from the logical box can therefore report the top/bottom
 * when the user clicked a visible side. Use the same face-local MountPoint
 * rectangles that placement validation uses instead.
 */
export function mountPointFaceAtLocalHit(
  localPoint: Vec3,
  dimensions: Vec3,
  points: { face: string; start: [number, number]; end: [number, number]; enabled: boolean }[],
  tolerance = 0.22,
  unit = 1,
): string | undefined {
  // Model-space hits arrive in metres; SBC mount rectangles are in cells.
  const pointInCells = localPoint.map((value) => value / unit) as Vec3
  let best: { face: string; score: number } | undefined
  for (const point of points) {
    if (!point.enabled) continue
    const [u0, v0] = point.start, [u1, v1] = point.end
    const frame = mountPointPlaneFrame(point.face, (u0 + u1) / 2, (v0 + v1) / 2, dimensions)
    const delta = pointInCells.map((value, axis) => value - frame.position[axis]) as Vec3
    const planeDistance = Math.abs(delta.reduce((sum, value, axis) => sum + value * frame.z[axis], 0))
    const patchU = Math.abs(delta.reduce((sum, value, axis) => sum + value * frame.x[axis], 0))
    const patchV = Math.abs(delta.reduce((sum, value, axis) => sum + value * frame.y[axis], 0))
    const halfU = Math.abs(u1 - u0) / 2, halfV = Math.abs(v1 - v0) / 2
    if (planeDistance > tolerance || patchU > halfU + tolerance || patchV > halfV + tolerance) continue
    // Prefer a point inside the actual patch, then the nearest patch plane.
    const outside = Math.max(0, patchU - halfU) + Math.max(0, patchV - halfV)
    const score = planeDistance + outside * 2
    if (!best || score < best.score) best = { face: point.face, score }
  }
  return best?.face
}

/** Center and oriented U/V/normal axes for an SBC MountPoint patch. */
export function mountPointPlaneFrame(face: string, u: number, v: number, dimensions: Vec3): { position: Vec3; x: Vec3; y: Vec3; z: Vec3 } {
  const [dx,dy,dz] = dimensions
  const frames: Record<string, { position: Vec3; x: Vec3; y: Vec3; z: Vec3 }> = {
    Up:       { position:[u-dx/2,dy/2,dz/2-v], x:[1,0,0], y:[0,0,-1], z:[0,1,0] },
    Down:     { position:[u-dx/2,-dy/2,v-dz/2], x:[1,0,0], y:[0,0,1], z:[0,-1,0] },
    Forward:  { position:[dx/2-u,v-dy/2,-dz/2], x:[-1,0,0], y:[0,1,0], z:[0,0,-1] },
    Backward: { position:[u-dx/2,v-dy/2,dz/2], x:[1,0,0], y:[0,1,0], z:[0,0,1] },
    Left:     { position:[-dx/2,v-dy/2,u-dz/2], x:[0,0,1], y:[0,1,0], z:[-1,0,0] },
    Right:    { position:[dx/2,v-dy/2,dz/2-u], x:[0,0,-1], y:[0,1,0], z:[1,0,0] },
  }
  const frame = frames[face]
  if (!frame) throw new Error(`Unknown mount face: ${face}`)
  return frame
}
