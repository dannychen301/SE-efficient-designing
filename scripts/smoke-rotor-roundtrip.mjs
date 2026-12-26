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
assert.equal(roundTripXml,fixtureXml,'untouched source including inert false fields must round trip exactly')
assert.ok(Math.abs(roundTrip.joints[0].displacement - 0.05) < 1e-8, 're-import should recover 0.05 m displacement')

console.log('PASS: import fixture -> export in memory -> re-import')
console.log('PASS: 2 grids, 4 blocks, 1 rotor joint')
console.log('PASS: TopBlockId / ParentEntityId references match')
console.log('PASS: DummyDisplacement = 0.05 m (also recovered after re-import)')
console.log('PASS: Unmodified fixture returned verbatim')
console.log('No files written.')
for (const [kind,baseType,baseName,topType,topName] of [
  ['hinge','MotorAdvancedStator','LargeHinge','MotorAdvancedRotor','LargeHingeHead'],
  ['wheel','MotorSuspension','Suspension3x3','Wheel','RealWheel'],
]) {
  const sample = importBlueprint(fixtureXml,'test.sbc')
  const joint = sample.joints[0]
  const all = sample.grids.flatMap(g=>g.blocks)
  const base = all.find(b=>b.id===joint.baseBlockId)
  const top = all.find(b=>b.id===joint.topBlockId)
  Object.assign(base,{type:baseType,subtype:baseName,nativeXml:undefined})
  Object.assign(top,{type:topType,subtype:topName,nativeXml:undefined})
  Object.assign(joint,{kind,displacement:0,referenceDisplacement:0,min:-90,max:90})
  for(const grid of sample.grids)grid.nativeXml=undefined
  sample.sourceXml=undefined; for(const b of all)b.nativeXml=undefined
  const saved=importBlueprint(exportBlueprint(sample),'test-roundtrip.sbc')
  assert.equal(saved.joints.length,1)
  assert.equal(saved.joints[0].kind,kind)
  assert.equal(saved.joints[0].topBlockId,top.id)
  assert.equal(saved.grids.flatMap(g=>g.blocks).find(b=>b.id===top.id).subtype,topName)
  console.log('PASS: '+kind+' child link round trip')
}

const {createBlock}=await import('../src/blueprint.ts')
const {newProject,STARTER_CATALOG}=await import('../src/types.ts')
const {Vector3,Quaternion}=await import('three')
const defs=[...STARTER_CATALOG,
 {type:'Drill',subtype:'LargeBlockDrill',size:'Large',dimensions:[1,1,3]},
 {type:'CargoContainer',subtype:'LargeBlockLargeContainer',size:'Large',dimensions:[3,3,3]}]
const close=(a,b)=>assert.ok(new Vector3(...a).distanceTo(new Vector3(...b))<1e-6,JSON.stringify({a,b}))
const dirs={Forward:[0,0,-1],Backward:[0,0,1],Up:[0,1,0],Down:[0,-1,0],Right:[1,0,0],Left:[-1,0,0]}
let trials=0
for(const [forward,f] of Object.entries(dirs))for(const [up,u] of Object.entries(dirs)){
  if(new Vector3(...f).dot(new Vector3(...u)))continue
  const p=newProject(),g=p.grids[0]
  g.position=[-10,5,13]
  g.quaternion=new Quaternion().setFromAxisAngle(new Vector3(1,2,3).normalize(),.77).toArray()
  for(const [n,def] of [defs.at(-2),defs.at(-1),defs.find(d=>d.subtype==='LargeStator')].entries()){
    const b=createBlock(def.type,def.subtype,[-8+n*5,-2,4],def.dimensions)
    Object.assign(b,{forward,up,id:String(8100+n)})
    g.blocks.push(b)
  }
  const xml=exportBlueprint(p)
  const again=importBlueprint(xml,'multi.sbc',defs)
  for(const [i,b] of again.grids[0].blocks.entries()){
    const before=g.blocks[i]
    for(const key of ['dimensions','min','forward','up'])assert.deepEqual(b[key],before[key])
  }
  close(again.grids[0].position,g.position)
  const native=new DOMParser().parseFromString(xml,'application/xml').getElementsByTagName('Position')[0]
  close(['x','y','z'].map(a=>Number(native.getAttribute(a))),new Vector3(1.25,1.25,1.25).applyQuaternion(new Quaternion(...g.quaternion)).add(new Vector3(...g.position)).toArray())
  const vectorsOnly=importBlueprint(xml.replace(/<Orientation>.*?<\/Orientation>/gs,''),'vectors.sbc',defs)
  close(vectorsOnly.grids[0].position,g.position)
  assert(Math.abs(new Quaternion(...vectorsOnly.grids[0].quaternion).dot(new Quaternion(...g.quaternion)))>.999999)
  trials++
}
assert.equal(trials,24)
console.log('PASS 24 orientations x 3 non-unit blocks and grid origin')

// A horizontal rotor, a vertical child rotor and a payload. Compute the
// expected world positions by chaining socket centers, independent of XML.
for(const size of ['Large','Small']){
  const project=newProject()
  const unit=size==='Large'?2.5:.5
  const half=unit/2
  const dummy=size==='Large'?.4208642244:.0360398926
  const headDistance=dummy+.05
  const root=project.grids[0]
  root.size=size
  root.position=[-24,17,-51]
  const rootQ=new Quaternion().setFromAxisAngle(new Vector3(0,1,0),.32)
  root.quaternion=rootQ.toArray()
  const c=new Vector3(half,half,half)
  const base0=new Vector3(-2*unit,0,0).add(c)
  const pivots=[base0.clone().add(new Vector3(dummy,0,0)),c.clone().add(new Vector3(unit,dummy,0))]
  const axes=[new Vector3(1,0,0),new Vector3(0,1,0)]
  const angles=[37,-52]
  for(let i=0;i<2;i++){
    const parent=project.grids[i]
    const stator=createBlock('MotorStator',size+'Stator',i?[1,0,0]:[-2,0,0],[1,2,1])
    const head=createBlock('MotorRotor',size+'Rotor',[0,0,0])
    stator.up=head.up=i?'Up':'Right'
    parent.blocks.push(stator)
    const pos=pivots[i].clone().addScaledVector(axes[i],.05).sub(c).applyQuaternion(rootQ).add(new Vector3(...parent.position))
    const top={...root,id:'sub'+i,entityId:String(991+i),position:pos.toArray(),blocks:[head]}
    project.grids.push(top)
    project.joints.push({id:'j'+i,name:'rotor',kind:'rotor',baseGridId:parent.id,topGridId:top.id,baseBlockId:stator.id,topBlockId:head.id,axis:axes[i].toArray(),pivot:pivots[i].toArray(),min:-180,max:180,angle:angles[i],referenceAngle:0,displacement:.05,referenceDisplacement:.05})
  }
  const payload=createBlock('CubeBlock',size+'BlockArmorBlock',[0,1,0])
  project.grids[2].blocks.push(payload)
  let xml=exportBlueprint(project)
  for(let pass=0;pass<3;pass++){
    const copy=importBlueprint(xml,'nested.sbc',defs)
    assert.equal(copy.joints.length,2)
    let q=rootQ.clone(),corner=new Vector3(...root.position)
    for(let i=0;i<2;i++){
      close(copy.joints[i].axis,axes[i].toArray())
      close(copy.joints[i].pivot,pivots[i].toArray())
      const socket=pivots[i].clone().addScaledVector(axes[i],.05).applyQuaternion(q).add(corner)
      q.multiply(new Quaternion().setFromAxisAngle(axes[i],angles[i]*Math.PI/180))
      const g=copy.grids[i+1]
      close(c.clone().applyQuaternion(new Quaternion(...g.quaternion)).add(new Vector3(...g.position)).toArray(),socket.toArray())
      assert(Math.abs(q.dot(new Quaternion(...g.quaternion)))>.99999999)
      corner=socket.sub(c.clone().applyQuaternion(q))
    }
    xml=exportBlueprint(copy)
  }
  console.log('PASS '+size+' nested rotor pivots, 3 posed round trips')
}

import { colorMaskToHex, hexToColorMask } from '../src/types.ts'
assert.equal(colorMaskToHex([0,0,0]), '#731717')
assert.deepEqual(createBlock('CubeBlock','LargeBlockArmorBlock',[0,0,0]).color,[0,-0.8,0])
assert.equal(colorMaskToHex([0,-0.8,0]), '#737373')
for (const hex of ['#ff0000','#00ff00','#0000ff','#123456','#ffffff','#000000','#737373']) {
  assert.equal(colorMaskToHex(hexToColorMask(hex)),hex)
}
console.log('PASS native zero red, neutral grey, RGB picker round trips')

import { decodeProject } from '../src/core/document.ts'
{
  const old = importBlueprint(fixtureXml,'v1.sbc')
  const restored = decodeProject(JSON.parse(JSON.stringify(old)))
  restored.joints[0].angle = 51
  restored.grids[0].viewAnchor = [2,-1,3]
  const xmlBefore = exportBlueprint(restored)
  restored.workFrame = {gridId:restored.grids[1].id,rotation:[0,1,0,0],origin:[-81,23.25,104]}
  const reloaded = decodeProject(JSON.parse(JSON.stringify(restored)))
  assert.deepEqual(reloaded.workFrame,restored.workFrame)
  assert.deepEqual(reloaded.grids[0].viewAnchor,[2,-1,3])
  assert.equal(exportBlueprint(reloaded),xmlBefore)
  reloaded.joints.push({...reloaded.joints[0],id:'other',angle:15})
  assert.throws(()=>exportBlueprint(reloaded),/闭环/)
  console.log('PASS v1 restore, moving work frame, identical XML, conflicting drive export blocked')
}
{
 const original=importBlueprint(fixtureXml,'channels.sbc')
 const joint=original.joints[0]
 joint.travel=true
 joint.drive=false
 joint.displacement=.12
 original.poses=[{name:'travel',frame:40,joints:{},offsets:{[joint.id]:.12}}]
 const copy=decodeProject(JSON.parse(JSON.stringify(original)))
 assert.equal(copy.joints[0].travel,true)
 assert.equal(copy.joints[0].drive,false)
 assert.deepEqual(copy.poses,original.poses)
 assert.equal(importBlueprint(exportBlueprint(copy)).joints[0].displacement,.12)
 delete joint.drive
 original.poses[0].joints[joint.id]=45
 assert.equal(decodeProject(original).joints[0].drive,true)
 console.log('PASS saved channels, XML displacement, legacy angle migration')
}
{
 const noLimits=fixtureXml.replace(/<(MinAngle|MaxAngle)>[^<]*<\/\1>/g,'')
 const p=importBlueprint(noLimits)
 assert.ok(p.joints[0].min<p.joints[0].max)
 assert.doesNotMatch(exportBlueprint(p),/<(MinAngle|MaxAngle)>/)
 console.log('PASS preview bounds do not add game limits')
}

import {terminalIndex,filterTerminal} from '../src/terminal-index.ts'
{
 const design=importBlueprint(fixtureXml)
 const link=design.joints[0]
 const base=design.grids.flatMap(g=>g.blocks).find(b=>b.id===link.baseBlockId)
 Object.assign(base,{name:'左肩 & 抬臂 01',enabled:false,showOnHUD:true,showInTerminal:false})
 for(const g of design.grids) for(const b of g.blocks) if(b.type==='CubeBlock') b.showInTerminal=true
 const saved=decodeProject(JSON.parse(JSON.stringify(design)))
 const reread=importBlueprint(exportBlueprint(saved))
 const rows=terminalIndex(reread,b=>b.subtype)
 assert.equal(filterTerminal(rows,'','functional','',false).length,0)
 const [target]=filterTerminal(rows,'左肩 rotor 01','functional','',true)
 assert.equal(target.block.name,base.name)
 assert.equal(target.block.enabled,false)
 assert.equal(target.block.showOnHUD,true)
 assert.equal(target.block.showInTerminal,false)
 assert.equal(filterTerminal(rows,'抬臂','rotor',target.grid.id,true).length,1)
 assert.equal(filterTerminal(rows,'','all','',true).length,1)
 console.log('PASS terminal name, flags, filters and XML round trip')
}
{
 const blocks=['CargoContainer','Cockpit','MotorStator','MotorRotor','PistonTop','Wheel','Conveyor','ConveyorSorter','ShipConnector','CubeBlock'].map(type=>({type,subtype:type,id:type,name:type,min:[0,0,0],enabled:true,showInTerminal:true}))
 const rows=terminalIndex({joints:[],grids:[{id:'test',blocks}]},b=>b.type)
 assert.deepEqual(filterTerminal(rows,'','functional','',false).map(r=>r.block.type),['CargoContainer','Cockpit','MotorStator','ConveyorSorter','ShipConnector'])
 assert.deepEqual(rows.filter(r=>r.switchable).map(r=>r.block.type),['MotorStator','ConveyorSorter','ShipConnector'])
 console.log('PASS vanilla terminal classes and enabled controls')
}

