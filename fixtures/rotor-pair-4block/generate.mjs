import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DOMParser, Element, XMLSerializer, Document } from '@xmldom/xmldom'
import { exportBlueprint, importBlueprint } from '../../src/blueprint.ts'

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

const rootGridId = '10001'
const topGridId = '10002'
const supportId = '11001'
const statorId = '11002'
const rotorId = '11003'
const topArmorId = '11004'
const displacement = 0.05
const statorPivot = [3.75, 1.6708642244, 1.25]

const project = {
  schemaVersion: 1,
  name: 'SEDE Large Rotor Mountpoint Demo',
  grids: [
    {
      id: rootGridId, entityId: rootGridId, name: 'Rotor Base Grid', size: 'Large',
      position: [0, 0, 0], quaternion: [0, 0, 0, 1],
      blocks: [
        { id: supportId, type: 'CubeBlock', subtype: 'LargeBlockArmorBlock', min: [0,0,0], forward: 'Forward', up: 'Up', name: 'Stator Side Support', dimensions: [1,1,1], color: [0,0,0] },
        { id: statorId, type: 'MotorStator', subtype: 'LargeStator', min: [1,0,0], forward: 'Forward', up: 'Up', name: 'Vertical Rotor Stator', dimensions: [1,2,1], color: [0,0,0] },
      ],
    },
    {
      id: topGridId, entityId: topGridId, name: 'Rotor Head Grid', size: 'Large',
      position: [2.5, statorPivot[1] - 1.25 + displacement, 0], quaternion: [0,0,0,1],
      blocks: [
        { id: rotorId, type: 'MotorRotor', subtype: 'LargeRotor', min: [0,0,0], forward: 'Forward', up: 'Up', name: 'Rotor Top', dimensions: [1,1,1], color: [0,0,0] },
        { id: topArmorId, type: 'CubeBlock', subtype: 'LargeBlockArmorBlock', min: [0,1,0], forward: 'Forward', up: 'Up', name: 'Armor On Rotor Top', dimensions: [1,1,1], color: [0,0,0] },
      ],
    },
  ],
  components: [{ id: 'component-rotor-demo', name: 'Rotor Mountpoint Demo', parentId: null, gridIds: [rootGridId, topGridId] }],
  joints: [{
    id: 'joint-large-stator-demo', name: 'Vertical Rotor Joint', kind: 'rotor',
    baseGridId: rootGridId, topGridId, baseBlockId: statorId, topBlockId: rotorId,
    axis: [0,1,0], pivot: statorPivot, min: -180, max: 180, angle: 0, referenceAngle: 0,
    displacement, referenceDisplacement: displacement, fixed: false,
  }],
  poses: [],
}

const xml = exportBlueprint(project)
const doc = new DOMParser().parseFromString(xml, 'application/xml')
const grids = Array.from(doc.getElementsByTagName('CubeGrid'))
const blocks = Array.from(doc.getElementsByTagName('MyObjectBuilder_CubeBlock'))
const direct = (parent, tag) => Array.from(parent.children).find((node) => node.localName === tag) ?? null
const value = (parent, tag) => direct(parent, tag)?.textContent?.trim() ?? ''
const stator = blocks.find((block) => value(block, 'SubtypeName') === 'LargeStator')
const rotor = blocks.find((block) => value(block, 'SubtypeName') === 'LargeRotor')
const armor = blocks.find((block) => value(block, 'EntityId') === topArmorId)
if (grids.length !== 2 || blocks.length !== 4) throw new Error(`Expected 2 grids / 4 blocks, got ${grids.length} / ${blocks.length}`)
if (value(stator, 'TopBlockId') !== rotorId || value(rotor, 'ParentEntityId') !== statorId) throw new Error('Mechanical endpoint IDs do not link the rotor pair.')
if (direct(armor, 'Min')?.getAttribute('y') !== '1') throw new Error('Armor must be placed in cell Y=1 above the rotor head.')
if (value(stator, 'RotorLock') !== 'false' || Number(value(stator, 'TargetVelocity')) !== 0) throw new Error('Rotor must be unlocked with target speed zero.')
if (Math.abs(Number(value(stator, 'DummyDisplacement')) - displacement) > 1e-8) throw new Error('Rotor displacement was not preserved.')
const roundTrip = importBlueprint(xml, 'bp.sbc')
if (roundTrip.grids.length !== 2 || roundTrip.grids.reduce((count, grid) => count + grid.blocks.length, 0) !== 4 || roundTrip.joints.length !== 1) {
  throw new Error('SEDE blueprint import did not recover the 2-grid / 4-block rotor assembly.')
}
if (roundTrip.joints[0].topBlockId !== rotorId || Math.abs(roundTrip.joints[0].displacement - displacement) > 1e-8) {
  throw new Error('SEDE import did not recover rotor endpoint or displacement data.')
}

const outDir = dirname(fileURLToPath(import.meta.url))
await mkdir(outDir, { recursive: true })
await writeFile(resolve(outDir, 'rotor-pair-4block.sede.json'), `${JSON.stringify(project, null, 2)}\n`, 'utf8')
await writeFile(resolve(outDir, 'bp.sbc'), `${serializer.serializeToString(doc)}\n`, 'utf8')
await writeFile(resolve(outDir, 'validation.json'), `${JSON.stringify({
  status: 'offline_export_checked_game_unverified',
  game_verification: {
    status: 'not_loaded',
    note: 'Space Engineers launched to the main menu, but UI input could not activate New Game. No world was created and this blueprint was not loaded.',
    checked: '2026-12-13',
  },
  grids: grids.length,
  blocks: blocks.length,
  rotor_axis: 'vertical / grid +Y',
  rotor_top_mount_cell: [0,1,0],
  rotor_displacement_m: displacement,
  rotor_lock: false,
  target_velocity: 0,
  joint_limits_degrees: [-180,180],
  checks: ['TopBlockId / ParentEntityId match', 'armor mounted above rotor head', 'unlocked zero-speed rotor', 'DummyDisplacement retained', 'SEDE SBC import round trip'],
}, null, 2)}\n`, 'utf8')
console.log(`Generated ${grids.length} grids / ${blocks.length} blocks at ${outDir}`)
