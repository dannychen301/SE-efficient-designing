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

const fixturePath = resolve('fixtures/rotor-pair-4block/bp.sbc')
const fixtureXml = await readFile(fixturePath, 'utf8')
const imported = importBlueprint(fixtureXml, 'bp.sbc')
assert.equal(imported.grids.length, 2, 'fixture import should contain 2 grids')
assert.equal(imported.grids.reduce((n, grid) => n + grid.blocks.length, 0), 4, 'fixture import should contain 4 blocks')
assert.equal(imported.joints.length, 1, 'fixture import should contain 1 mechanical joint')
assert.equal(imported.joints[0].kind, 'rotor', 'fixture joint should be a rotor')

const roundTripXml = exportBlueprint(imported)
const roundTrip = importBlueprint(roundTripXml, 'roundtrip.sbc')
assert.equal(roundTrip.grids.length, 2, 'round-trip import should contain 2 grids')
assert.equal(roundTrip.grids.reduce((n, grid) => n + grid.blocks.length, 0), 4, 'round-trip import should contain 4 blocks')
assert.equal(roundTrip.joints.length, 1, 'round-trip import should contain 1 mechanical joint')

const outputDoc = new DOMParser().parseFromString(roundTripXml, 'application/xml')
const direct = (parent, tag) => Array.from(parent.children).find((node) => node.localName === tag) ?? null
const value = (parent, tag) => direct(parent, tag)?.textContent?.trim() ?? ''
const blocks = Array.from(outputDoc.getElementsByTagName('MyObjectBuilder_CubeBlock'))
const rotorBase = blocks.find((block) => value(block, 'SubtypeName') === 'LargeStator')
const rotorTop = blocks.find((block) => value(block, 'SubtypeName') === 'LargeRotor')
assert.ok(rotorBase, 'export should contain the rotor base')
assert.ok(rotorTop, 'export should contain the rotor top')
assert.equal(value(rotorBase, 'TopBlockId'), value(rotorTop, 'EntityId'), 'base TopBlockId should match top EntityId')
assert.equal(value(rotorTop, 'ParentEntityId'), value(rotorBase, 'EntityId'), 'top ParentEntityId should match base EntityId')
assert.ok(Math.abs(Number(value(rotorBase, 'DummyDisplacement')) - 0.05) < 1e-8, 'DummyDisplacement should remain 0.05 m')
assert.equal(Number(value(rotorBase, 'TargetVelocity')), 0, 'TargetVelocity should be zero')
assert.equal(value(rotorBase, 'RotorLock'), 'false', 'RotorLock should remain false')
assert.ok(Math.abs(roundTrip.joints[0].displacement - 0.05) < 1e-8, 're-import should recover 0.05 m displacement')

console.log('PASS: import fixture -> export in memory -> re-import')
console.log('PASS: 2 grids, 4 blocks, 1 rotor joint')
console.log('PASS: TopBlockId / ParentEntityId references match')
console.log('PASS: DummyDisplacement = 0.05 m (also recovered after re-import)')
console.log('PASS: TargetVelocity = 0 and RotorLock = false')
console.log('No files written.')
