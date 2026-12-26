import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { DOMParser, Document, Element, XMLSerializer } from '@xmldom/xmldom'
import { exportBlueprint, importBlueprint } from '../src/blueprint.ts'

// Adapt xmldom to the small browser DOM surface used by SEDE's XML adapter.
const serializer = new XMLSerializer()
Object.defineProperty(Element.prototype, 'parentElement', {
  configurable: true,
  get() { return this.parentNode?.nodeType === 1 ? this.parentNode : null },
})
Object.defineProperty(Element.prototype, 'outerHTML', {
  configurable: true,
  get() { return serializer.serializeToString(this) },
})
Element.prototype.append = function (...nodes) {
  for (const node of nodes) this.appendChild(typeof node === 'string' ? this.ownerDocument.createTextNode(node) : node)
}
Element.prototype.remove = function () { this.parentNode?.removeChild(this) }
Document.prototype.querySelector = function (selector) {
  return selector === 'parsererror' ? this.getElementsByTagName('parsererror')[0] ?? null : null
}
globalThis.DOMParser = DOMParser
globalThis.XMLSerializer = XMLSerializer

import {mirrorOrientation,decodeSymmetry} from '../src/core/symmetry.ts'
const xml=(await readFile('fixtures/rotor-pair-4block/bp.sbc','utf8')).replace('<CubeBlocks>', '<XMirroxPlane x="1" y="4" z="3"/><XMirroxOdd>true</XMirroxOdd><ZMirroxPlane x="1" y="4" z="-3"/><ZMirroxOdd>true</ZMirroxOdd><CubeBlocks>')
const project=importBlueprint(xml)
const grid=project.grids[0]
assert.deepEqual(grid.symmetry,{X:0.5,Z:-2.5})
assert.throws(()=>decodeSymmetry({X:0.25}))
grid.symmetry={X:-3.5,Y:0.5,Z:-1.5}
const out=exportBlueprint(project)
assert.match(out, /XMirroxPlane x="-3" y="4" z="3"/)
assert.match(out, /ZMirroxPlane x="1" y="4" z="-2"/)
assert.deepEqual(importBlueprint(out).grids[0].symmetry,grid.symmetry)
grid.symmetry={}
assert.doesNotMatch(exportBlueprint(project),/<[XZ]Mirrox/)
assert.deepEqual(mirrorOrientation({mirroring:{X:'Y',Block:'other'}},'Forward','Up','X'),{forward:'Backward',up:'Up',subtype:'other'})
assert.equal(mirrorOrientation({mirroring:{X:'HalfY'}},'Forward','Up','X').forward,'Right')
const [x,y,z]=grid.blocks[0].min
const grouped=importBlueprint(xml.replace('<CubeBlocks>',`<BlockGroups><MyObjectBuilder_BlockGroup><Name>A</Name><Blocks><Vector3I><X>${x}</X><Y>${y}</Y><Z>${z}</Z></Vector3I></Blocks></MyObjectBuilder_BlockGroup></BlockGroups><CubeBlocks>`))
grouped.grids[0].blocks[0].min=[4,-13,7]
assert.match(exportBlueprint(grouped),/<Vector3I><X>4<\/X><Y>-13<\/Y><Z>7<\/Z>/)
console.log('Native mirror planes, orientation, and terminal group remap passed')

assert.equal(mirrorOrientation({mirroring:{X:'XHalfX'}},'Forward','Up','X').forward,'Up')
assert.equal(mirrorOrientation({mirroring:{X:'XMinusHalfZ'}},'Forward','Up','X').up,'Left')
assert.equal(mirrorOrientation({mirroring:{X:'OffsetX'}},'Forward','Up','X').offset[0],-1)
