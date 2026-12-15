import assert from 'node:assert/strict'
import { gridCellFromFacePoint } from '../src/placement-geometry.ts'

const unit = 2.5
const cases = [
  { point:[0,0,0], normal:[-1,0,0], expected:[-1,0,0], label:'-X face at grid origin' },
  { point:[unit,0,0], normal:[1,0,0], expected:[1,0,0], label:'+X face at upper boundary' },
  { point:[0,0,0], normal:[0,-1,0], expected:[0,-1,0], label:'-Y face at grid origin' },
  { point:[0,unit,0], normal:[0,1,0], expected:[0,1,0], label:'+Y face at upper boundary' },
  { point:[0,0,0], normal:[0,0,-1], expected:[0,0,-1], label:'-Z face at grid origin' },
  { point:[0,0,unit], normal:[0,0,1], expected:[0,0,1], label:'+Z face at upper boundary' },
  { point:[12.5,7.5,5], normal:[-1,0,0], expected:[4,3,2], label:'-X face on a translated block' },
]

for (const { point, normal, expected, label } of cases) {
  assert.deepEqual(gridCellFromFacePoint(point,unit,normal),expected,label)
}
console.log(`PASS: ${cases.length} face-hit cell cases, including all six directions and translated -X.`)
