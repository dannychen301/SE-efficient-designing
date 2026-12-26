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
import {fields} from '../src/terminalFields.ts'
import {createBlock} from '../src/blueprint.ts'
import {decodeProject} from '../src/core/document.ts'
import {mkdir,writeFile} from 'node:fs/promises'
if(process.env.SEDE_TEST_SB){
  const original=await readFile(process.env.SEDE_TEST_SB,'utf8')
  const vehicle=decodeProject(JSON.parse(JSON.stringify(importBlueprint(original))))
  assert.equal(exportBlueprint(vehicle)===original,true,'original mismatch')
  const wheel=vehicle.grids.flatMap(g=>g.blocks).find(b=>b.type==='MotorSuspension')
  vehicle.grids[0].name='SEDE Grid Test'
  wheel.name='SEDE Wheel Test'
  wheel.settings={SpeedLimit:'88'}
  await mkdir('.bench',{recursive:true})
  await writeFile('.bench/edited-ship.sbc',exportBlueprint(vehicle))
}
const fixture=await readFile('fixtures/rotor-pair-4block/bp.sbc','utf8')
const source=fixture.replace('<TargetVelocity>0<','<TargetVelocity>0.42<')
const p=importBlueprint(source),g=p.grids[0]
assert.equal(exportBlueprint(p),source)
const rotor=g.blocks.find(b=>b.type==='MotorStator')
rotor.name='Shoulder 42'
const single=exportBlueprint(p)
assert.equal(single.includes('<TargetVelocity>0.42<'),true)
assert.equal((single.match(/<CustomName>/g)||[]).length,(source.match(/<CustomName>/g)||[]).length+(rotor.nativeXml.includes('<CustomName>')?0:1))
g.groupEdits=[{name:'Shoulders',ids:[rotor.id]}];g.name='Static Grid';g.isStatic=true;g.symmetry={X:-1.5,Y:0,Z:2.5}
rotor.settings={TargetVelocity:'0.25',Torque:'1500'}
rotor.showOnHUD=true
for(const [type,subtype,settings] of [
 ['BatteryBlock','LargeBlockBatteryBlock',{ChargeMode:'1'}],
 ['MotorSuspension','Suspension3x3',{StrengthNew:'.7',Steering:'false',SpeedLimit:'125'}],
 ['Thrust','LargeBlockSmallThrust',{ThrustOverride:'500'}],
 ['Gyro','LargeBlockGyro',{GyroPower:'.4','TargetAngularVelocity.x':'0.3','TargetAngularVelocity.z':'-0.25'}],
 ['TimerBlock','TimerBlockLarge',{Delay:'5000'}]]){
 const block=createBlock(type,subtype,[g.blocks.length*10,0,0])
 block.settings=settings;g.blocks.push(block)
}
const out=exportBlueprint(decodeProject(JSON.parse(JSON.stringify(p))))
assert.equal(exportBlueprint(importBlueprint(out)),out)
await mkdir('.bench',{recursive:true})
await writeFile('.bench/serializer-check.sbc',out)
await writeFile('.bench/terminal-schema.json',JSON.stringify(Object.fromEntries(Object.entries(fields).map(([type,items])=>[type,items.map(f=>f.key.split('.')[0])]))))
Object.assign(p.joints[0],{angle:25,fixed:true,min:25,max:25})
const fixed=exportBlueprint(p)
assert.ok(fixed.includes('<TargetVelocity>0<')&&!fixed.includes('<RotorLock>'))
console.log('Edited project, speed preservation and fixed limits PASS')
