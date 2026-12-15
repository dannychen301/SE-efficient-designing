import assert from 'node:assert/strict'
import { blockLocalFaceAxis, logicalBlockFaceCell, mountPointFaceAtLocalHit } from '../src/placement-geometry.ts'
import { STARTER_CATALOG } from '../src/types.ts'

// These samples represent clickable spots on the six logical sides of a
// LargeStator proxy (1 x 2 x 1 cells). They intentionally avoid relying on
// triangle normals so rounded geometry seams cannot change the selected face.
const dimensions = [1, 2, 1]
const cases = [
  { point: [-0.9, -0.2, 0], expected: [-1, 0, 0], label: 'negative X rotor side' },
  { point: [0.9, -0.2, 0], expected: [1, 0, 0], label: 'positive X rotor side' },
  { point: [0, -1.8, 0], expected: [0, -1, 0], label: 'negative Y base face' },
  { point: [0, 1.8, 0], expected: [0, 1, 0], label: 'positive Y rotor head side' },
  { point: [0, -0.2, -0.9], expected: [0, 0, -1], label: 'negative Z rotor side' },
  { point: [0, -0.2, 0.9], expected: [0, 0, 1], label: 'positive Z rotor side' },
  // Near the curved side/top seam the local normal of a rounded mesh may be
  // diagonal; the nearest logical face must stay the X face.
  { point: [-0.95, -0.4, 0.15], expected: [-1, 0, 0], label: 'negative X rounded seam' },
  { point: [0.95, -0.4, -0.15], expected: [1, 0, 0], label: 'positive X rounded seam' },
]

for (const { point, expected, label } of cases) {
  assert.deepEqual(blockLocalFaceAxis(point, dimensions), expected, label)
}

// The LargeStator proxy housing is physically lowered by the vanilla model
// offset. Test mouse hits on that rendered housing against its real five
// MountPoint patches rather than the centered 1x2x1 logical box.
const stator = STARTER_CATALOG.find((item) => item.subtype === 'LargeStator')
assert.ok(stator?.mountPoints)
const proxyHousingHits = [
  { point: [-0.39, -0.70, 0], face: 'Left' },
  { point: [0.39, -0.70, 0], face: 'Right' },
  { point: [0, -0.70, -0.39], face: 'Forward' },
  { point: [0, -0.70, 0.39], face: 'Backward' },
  { point: [0, -1.00, 0], face: 'Down' },
]
for (const { point, face } of proxyHousingHits) {
  assert.equal(mountPointFaceAtLocalHit(point.map((value) => value * 2.5), stator.dimensions, stator.mountPoints, 0.22, 2.5), face,
    `lowered LargeStator proxy hit resolves to its ${face} MountPoint`)
}

// The rendered Stator housing sits below its logical Y bounds. A ray through
// the visible shell can therefore report a raw tangential Y cell below Min Y.
// Placement must clamp it onto the logical block footprint before resolving
// the adjacent cell, for both sides of the axis and both grid scales.
for (const [unit, minY] of [[2.5, 2], [0.5, 7]]) {
  const min = [0, minY, 0], size = [1, 2, 1]
  const cases = [
    { point:[0.2, (minY - 0.2) * unit, 0.4], normal:[0,0,1], expected:[0,minY,1], label:'+Z side with lowered shell hit' },
    { point:[0.2, (minY - 0.2) * unit, 0.4], normal:[0,0,-1], expected:[0,minY,-1], label:'-Z side with lowered shell hit' },
    { point:[0.3, (minY - 0.2) * unit, 0.2], normal:[1,0,0], expected:[1,minY,0], label:'+X side with lowered shell hit' },
    { point:[0.3, (minY - 0.2) * unit, 0.2], normal:[-1,0,0], expected:[-1,minY,0], label:'-X side with lowered shell hit' },
  ]
  for (const sample of cases) {
    assert.deepEqual(logicalBlockFaceCell(sample.point,unit,min,size,sample.normal),sample.expected,
      `${unit} m/cell ${sample.label}`)
  }
}

console.log(`PASS: ${cases.length} logical face-hit classifications, ${proxyHousingHits.length} scaled lowered-stator MountPoint hits, and 8 logical-face snap cases.`)
