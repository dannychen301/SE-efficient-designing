import {acceptsSetting} from './terminalFields.ts'
import {readPlanes,writePlanes} from './core/symmetry.ts'
import { solvePose, workspaceFromWorld } from './kinematics/pose.ts'
import type { CatalogItem, Block, Grid, Joint, Project, Vec3 } from './types.ts'
import { STARTER_CATALOG, colorMaskToHex, newProject } from './types.ts'
import { Matrix4, Quaternion, Vector3 } from 'three'

const XSI = 'http://www.w3.org/2001/XMLSchema-instance'
const CARDINAL: Record<string, Vec3> = {
  Forward: [0, 0, -1], Backward: [0, 0, 1], Left: [-1, 0, 0], Right: [1, 0, 0], Up: [0, 1, 0], Down: [0, -1, 0],
}
function blockExtents(block: Block, dimensions: Vec3 = block.dimensions ?? [1,1,1]): Vec3 {
  const forward = CARDINAL[block.forward] ?? CARDINAL.Forward, up = CARDINAL[block.up] ?? CARDINAL.Up
  const right: Vec3 = [forward[1]*up[2]-forward[2]*up[1], forward[2]*up[0]-forward[0]*up[2], forward[0]*up[1]-forward[1]*up[0]]
  const back = forward.map((value) => -value)
  return [0,1,2].map((axis) => Math.round(Math.abs(right[axis])*dimensions[0] + Math.abs(up[axis])*dimensions[1] + Math.abs(back[axis])*dimensions[2])) as Vec3
}

function child(parent: Element, tag: string): Element | null {
  return Array.from(parent.children).find((e) => e.localName === tag) ?? null
}
function value(parent: Element, tag: string, fallback = ''): string {
  return child(parent, tag)?.textContent?.trim() || fallback
}
function numberValue(parent: Element, tag: string, fallback = 0): number {
  const n = Number(value(parent, tag))
  return Number.isFinite(n) ? n : fallback
}
function vector(node: Element | null, fallback: Vec3 = [0, 0, 0]): Vec3 {
  if (!node) return [...fallback]
  return ['x', 'y', 'z'].map((a, i) => {
    const n = Number(node.getAttribute(a) ?? fallback[i])
    return Number.isFinite(n) ? n : fallback[i]
  }) as Vec3
}
function setVector(doc: Document, parent: Element, tag: string, v: Vec3) {
  let el = child(parent, tag)
  if (!el) { el = doc.createElement(tag); parent.append(el) }
  for (const [i, a] of ['x', 'y', 'z'].entries()) el.setAttribute(a, String(v[i]))
}
function setText(doc: Document, parent: Element, tag: string, v: string) {
  let el = child(parent, tag)
  if (!el) { el = doc.createElement(tag); parent.append(el) }
  if(el.textContent!==v)el.textContent = v
}
function quaternion(poa: Element | null): [number, number, number, number] {
  const o = poa ? child(poa, 'Orientation') : null
  if(o && ['X','Y','Z','W'].every(k=>value(o,k)!=='')){
    const q=['X','Y','Z','W'].map(k=>Number(value(o,k)))
    if(q.every(Number.isFinite)&&Math.hypot(...q)>1e-8)return new Quaternion(...q).normalize().toArray()
  }
  if(poa){
    const back=new Vector3(...vector(child(poa,'Forward'),[0,0,-1])).normalize().negate()
    const right=new Vector3(...vector(child(poa,'Up'),[0,1,0])).cross(back).normalize()
    if(right.lengthSq()>.99)return new Quaternion().setFromRotationMatrix(
      new Matrix4().makeBasis(right,back.clone().cross(right),back)).normalize().toArray()
  }
  return [0,0,0,1]
}
// SBC positions locate cell zero's center. The editor measures Min from its
// lower corner. Convert once per grid, using its own posed rotation and size.
function origin(position:Vec3,rotation:Quaternion,size:Grid['size'],sign:1|-1):Vec3{
  const h=sign*(size==='Large'?1.25:.25)
  return new Vector3(h,h,h).applyQuaternion(rotation).add(new Vector3(...position)).toArray()
}
function typeOf(block: Element): string {
  const t = block.getAttributeNS(XSI, 'type') ?? block.getAttribute('xsi:type') ?? 'MyObjectBuilder_CubeBlock'
  return t.replace(/^MyObjectBuilder_/, '')
}
// Armour often has no entity ID. Explicit 0 is also a sentinel, not an identity.
function designId(el:Element,gridId:string,index:number){
  const id=value(el,'EntityId')
  return id&&id!=='0'?id:`new-${gridId}-${index}`
}
function parseBlock(el: Element, gridId: string, index: number): Block {
  const min = child(el, 'Min')
  const orient = child(el, 'BlockOrientation')
  const id = designId(el,gridId,index)
  let forward = orient?.getAttribute('Forward') ?? 'Forward'
  let up = orient?.getAttribute('Up') ?? 'Up'
  if (!CARDINAL[forward]) forward = 'Forward'
  if (!CARDINAL[up] || CARDINAL[forward].reduce((sum, n, i) => sum + n * CARDINAL[up][i], 0) !== 0) up = Math.abs(CARDINAL[forward][1])===1 ? 'Forward' : 'Up'
  const color = vector(child(el, 'ColorMaskHSV'), [0, 0, 0])
  return {
    enabled:child(el,'Enabled') ? value(el,'Enabled')!=='false' : undefined,
    showInTerminal:child(el,'ShowInTerminal') ? value(el,'ShowInTerminal')!=='false' : undefined,
    showOnHUD:child(el,'ShowOnHUD') ? value(el,'ShowOnHUD')==='true' : undefined,
    id, type: typeOf(el), subtype: value(el, 'SubtypeName', /^(LargeGatlingTurret|LargeMissileTurret|SmallGatlingGun)$/.test(typeOf(el))?'':'UnknownBlock'),
    min: vector(min), forward, up,
    name: value(el, 'CustomName', value(el, 'SubtypeName', '方块')), nativeXml: el.outerHTML,
    color, colorHex: colorMaskToHex(color),
    skin: value(el, 'SkinSubtypeId') || undefined,
    dimensions: [1, 1, 1],
  }
}

// Terminal metres = serialized dummy travel + RotorDisplacementInModel.
export function rotorBias(subtype:string) {
  return subtype==='SmallAdvancedStator' ? .11 :
    ['SmallStator','SmallAdvancedStatorSmall'].includes(subtype) ? .045 : 0
}
export function importBlueprint(xml: string, filename = 'bp.sbc', catalog:readonly CatalogItem[]=STARTER_CATALOG): Project {
  const dims=new Map([...STARTER_CATALOG,...catalog].map(d=>[[d.type,d.subtype,d.size].join('/'),d.dimensions]))
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.querySelector('parsererror')) throw new Error('SBC XML 解析失败，请确认选择的是 bp.sbc。')
  const ship = doc.getElementsByTagName('ShipBlueprint')[0]
  if (!ship) throw new Error('文件中没有 ShipBlueprint。')
  const name = value(ship, 'DisplayName', filename.replace(/\.[^.]+$/, ''))
  const project = newProject()
  project.name = name
  project.sourceXml = xml
  project.sourceName = filename
  project.grids = []
  project.components = [{ id: crypto.randomUUID(), name, parentId: null, gridIds: [] }]
  const gridElements = Array.from(ship.getElementsByTagName('CubeGrid'))
  if (!gridElements.length) throw new Error('蓝图中没有 CubeGrid 网格。')
  const gridByEntity = new Map<string, Grid>()
  const blockNodes = new Map<string, Element>()
  for (const [i, node] of gridElements.entries()) {
    const entityId = value(node, 'EntityId', String(i + 1))
    const poa = child(node, 'PositionAndOrientation')
    const p = poa ? child(poa, 'Position') : null
    const size=value(node,'GridSizeEnum','Large')==='Small'?'Small':'Large'
    const orientation=quaternion(poa)
    const blocksNode = child(node, 'CubeBlocks')
    const blocks = blocksNode ? Array.from(blocksNode.children).filter((e) => e.localName.endsWith('CubeBlock')).map((e, bi) => {
      const b = parseBlock(e, entityId, bi)
      const dimensions=dims.get([b.type,b.subtype,size].join('/'))
      if(dimensions)b.dimensions=[...dimensions]
      blockNodes.set(b.id, e)
      return b
    }) : []
    const grid: Grid = {
      id: entityId, entityId, name: value(node, 'DisplayName', `网格 ${i + 1}`),
      isStatic:child(node,'IsStatic')?['true','1'].includes(value(node,'IsStatic')):undefined,
      symmetry:readPlanes(node), size, position: origin(vector(p),new Quaternion(...orientation),size,-1), quaternion: orientation, blocks, nativeXml: node.outerHTML,
    }
    if (blocks.length === 1) grid.viewAnchor = [...blocks[0].min]
    project.grids.push(grid)
    gridByEntity.set(entityId, grid)
    project.components[0].gridIds.push(grid.id)
  }
  project.joints = []
  for (const grid of project.grids) for (const block of grid.blocks) {
    const node = blockNodes.get(block.id)
    if (!node) continue
    const topId = value(node, 'TopBlockId')
    const topGrid = topId ? gridByEntity.get(topId) ?? project.grids.find((g) => g.blocks.some((b) => b.id === topId)) : undefined
    if (!topGrid || topGrid.id === grid.id) continue
    const low = block.type.toLowerCase()
    const kind = low==='motorsuspension'?'wheel':low.includes('piston') ? 'piston' : block.subtype.toLowerCase().includes('hinge') ? 'hinge' : 'rotor'
    const displacement = kind==='wheel' ? numberValue(node,'Height',grid.size==='Small'?(/5x5/i.test(block.subtype)?-.5:-.32):-1.5)
      : kind==='piston' ? 0 : +(numberValue(node,'DummyDisplacement')+rotorBias(block.subtype)).toFixed(10)
    const minLimitTag = kind === 'piston' ? 'MinLimit' : 'MinAngle'
    const maxLimitTag = kind === 'piston' ? 'MaxLimit' : 'MaxAngle'
    const cell = grid.size === 'Large' ? 2.5 : 0.5
    const dimensions: Vec3 = block.subtype === 'LargeStator' || block.subtype === 'SmallStator' ? [1,2,1] : block.dimensions ?? [1,1,1]
    const occupiedSize = blockExtents(block, dimensions)
    const baseUp = CARDINAL[block.up] ?? [0,1,0]
    const modelOffsetY = block.subtype === 'LargeStator' ? -1.25 : block.subtype === 'SmallStator' ? -0.25 : 0
    const dummyY = block.subtype === 'LargeStator' ? 0.4208642244 : block.subtype === 'SmallStator' ? 0.0360398926 : 0
    const pivot: Vec3 = [0,1,2].map((i) => (block.min[i] + occupiedSize[i] / 2) * cell + baseUp[i] * (modelOffsetY + dummyY)) as Vec3
    const joint: Joint = {
      id: `joint-${block.id}`, name: block.name || (kind === 'hinge' ? '铰链' : kind === 'piston' ? '活塞' : '转子'),
      kind, baseGridId: grid.id, topGridId: topGrid.id, baseBlockId: block.id,
      topBlockId: topId,
      axis: baseUp, pivot,
      min: kind==='wheel'?-180:numberValue(node, kind === 'piston' ? 'MinLimit' : 'MinAngle') * (kind === 'piston' ? 1000 : 180 / Math.PI),
      max: kind==='wheel'?180:numberValue(node, kind === 'piston' ? 'MaxLimit' : 'MaxAngle') * (kind === 'piston' ? 1000 : 180 / Math.PI),
      angle: numberValue(node, kind === 'piston' ? 'CurrentPosition' : 'CurrentAngle') * (kind === 'piston' ? 1000 : 180 / Math.PI),
      referenceAngle: numberValue(node, kind === 'piston' ? 'CurrentPosition' : 'CurrentAngle') * (kind === 'piston' ? 1000 : 180 / Math.PI),
      displacement: displacement,
      referenceDisplacement: displacement,
      // Missing limit fields are not evidence of a fixed joint; numberValue's
      // zero fallback would otherwise classify every unbounded joint as fixed.
      fixed: child(node, minLimitTag) !== null && child(node, maxLimitTag) !== null
        && Math.abs(numberValue(node, maxLimitTag) - numberValue(node, minLimitTag)) < 1e-7,
    }
    if (kind==='rotor' || kind==='hinge') {
      const span = kind==='hinge'?90:180
      joint.preserveLimits = !child(node,minLimitTag) || !child(node,maxLimitTag) || joint.min < -1e6 || joint.max > 1e6
      if (!child(node,minLimitTag) || joint.min < -1e6) joint.min=Math.min(-span,joint.angle)
      if (!child(node,maxLimitTag) || joint.max > 1e6) joint.max=Math.max(span,joint.angle)
    }
    // A native piston can omit either bound or store crossed limits. Keep
    // its XML intact until the user explicitly edits the preview bounds.
    if(kind==='piston'){
      if(!value(node,minLimitTag))joint.min=Math.min(0,joint.angle)
      if(!value(node,maxLimitTag))joint.max=Math.max(grid.size==='Small'?2000:10000,joint.angle)
      if(!value(node,minLimitTag)||!value(node,maxLimitTag))joint.fixed=false
    }
    if(joint.min>joint.max){
      joint.min=joint.max=joint.angle
      joint.preserveLimits=true
      joint.fixed=false
    }
    project.joints.push(joint)
  }
  // Marker restores the absolute blueprint frame on direct SEDE re-import.
  // All transforms themselves are standard grid PositionAndOrientation values.
  const datum=gridElements.findIndex(node=>Array.from(node.childNodes).some(n=>n.nodeType===8&&n.nodeValue==='SEDE datum v1'))
  if(datum>=0){
    const g=project.grids[datum]
    const rotation=new Quaternion(...g.quaternion).normalize()
    project.workFrame={gridId:g.id,rotation:rotation.toArray(),origin:new Vector3(...g.position).negate().applyQuaternion(rotation.invert()).toArray()}
  }
  return project
}

function ensure(parent: Element, doc: Document, tag: string): Element {
  let el = child(parent, tag)
  if (!el) { el = doc.createElement(tag); parent.append(el) }
  return el
}
function writeGrid(doc: Document, grid: Grid, old?: Element, fallbackName=''): Element {
  const node = old ?? doc.createElement('CubeGrid')
  if (!old) {
    setText(doc, node, 'SubtypeName', '')
    setText(doc, node, 'PersistentFlags', 'CastShadows InScene')
    const poa = ensure(node, doc, 'PositionAndOrientation')
    setVector(doc, poa, 'Position', grid.position)
    setVector(doc, poa, 'Forward', [0, 0, -1])
    setVector(doc, poa, 'Up', [0, 1, 0])
    const orient = ensure(poa, doc, 'Orientation')
    for (const [i, k] of ['X', 'Y', 'Z', 'W'].entries()) setText(doc, orient, k, String(grid.quaternion[i]))
    const local = ensure(node, doc, 'LocalPositionAndOrientation'); local.setAttributeNS(XSI, 'xsi:nil', 'true')
    setText(doc, node, 'GridSizeEnum', grid.size)
    setText(doc, node, 'DestructibleBlocks', 'true')
    setText(doc, node, 'IsRespawnGrid', 'false')
    setText(doc, node, 'LocalCoordSys', '0')
  }
  if(!old||child(node,'EntityId'))setText(doc, node, 'EntityId', grid.entityId)
  setText(doc, node, 'GridSizeEnum', grid.size)
  if(!old||grid.name!==value(node,'DisplayName',fallbackName))setText(doc, node, 'DisplayName', grid.name)
  if(grid.isStatic!==undefined&&(!old||grid.isStatic!==['1','true'].includes(value(node,'IsStatic'))))
    setText(doc,node,'IsStatic',String(grid.isStatic))
  let poseChanged = !old
  if (old && grid.nativeXml) {
    const source = new DOMParser().parseFromString(grid.nativeXml, 'application/xml').documentElement
    const sourcePoa = child(source, 'PositionAndOrientation')
    const sourcePosition = sourcePoa ? vector(child(sourcePoa, 'Position')) : [0,0,0]
    const sourceQuaternion = new Quaternion(...quaternion(sourcePoa))
    const currentQuaternion = new Quaternion(...grid.quaternion).normalize()
    poseChanged = sourcePosition.some((n, i) => Math.abs(n - grid.position[i]) > Math.max(1e-9,Math.abs(n)*Number.EPSILON*4))
      || 1 - Math.abs(sourceQuaternion.dot(currentQuaternion)) > 1e-10
  }
  if (poseChanged) {
    const poa = ensure(node, doc, 'PositionAndOrientation')
    setVector(doc, poa, 'Position', grid.position)
    const gridRotation = new Quaternion(...grid.quaternion).normalize()
    const forward = new Vector3(0, 0, -1).applyQuaternion(gridRotation)
    const up = new Vector3(0, 1, 0).applyQuaternion(gridRotation)
    setVector(doc, poa, 'Forward', [forward.x, forward.y, forward.z])
    setVector(doc, poa, 'Up', [up.x, up.y, up.z])
    const orientation = ensure(poa, doc, 'Orientation')
    for (const [key, val] of [['X', gridRotation.x], ['Y', gridRotation.y], ['Z', gridRotation.z], ['W', gridRotation.w]] as const) setText(doc, orientation, key, String(val))
  }
  const blocksNode = ensure(node, doc, 'CubeBlocks')
  writePlanes(node,grid.symmetry)
  // Native terminal groups address cells, not block IDs. Resolve original membership
  // before modifying Min so swaps, deletions and copies don't reassign groups.
  const groups=child(node,'BlockGroups')
  if(groups?.children.length){
    const byId=new Map(grid.blocks.map(b=>[b.id,b.min]))
    const cells=new Map(Array.from(blocksNode.children).map((b,i)=>[
      vector(child(b,'Min')).join(','),byId.get(designId(b,grid.id,i))
    ]))
    for(const group of Array.from(groups.children)){
      const members=child(group,'Blocks')
      if(!members) continue
      for(const ref of Array.from(members.children)){
        const keys=['X','Y','Z']
        const key=keys.map(k=>numberValue(ref,k)).join(',')
        if(!cells.has(key)) continue
        const next=cells.get(key)
        if(!next) ref.remove()
        else keys.forEach((k,i)=>setText(doc,ref,k,String(next[i])))
      }
    }
  }
  if(grid.groupEdits?.length){
    const root=ensure(node,doc,'BlockGroups')
    const byId=new Map(grid.blocks.map(b=>[b.id,b.min]))
    for(const edit of grid.groupEdits){
      let group=Array.from(root.children).find(g=>value(g,'Name')===edit.name)
      const members=Array.from(new Set(edit.ids)).flatMap(id=>byId.has(id)?[byId.get(id)!]:[])
      if(!members.length){group?.remove();continue}
      if(!group){
        group=doc.createElement('MyObjectBuilder_BlockGroup')
        root.appendChild(group)
        setText(doc,group,'Name',edit.name)
      }
      const list=ensure(group,doc,'Blocks')
      while(list.firstChild)list.removeChild(list.firstChild)
      for(const min of members){
        const cell=doc.createElement('Vector3I')
        ;['X','Y','Z'].forEach((k,i)=>setText(doc,cell,k,String(min[i])))
        list.appendChild(cell)
      }
    }
  }
  const oldBlocks = new Map(Array.from(blocksNode.children).map((b,i) => [designId(b,grid.id,i), b]))
  const keep = new Set(grid.blocks.map((b) => b.id))
  for (const [id,b] of oldBlocks) if (!keep.has(id)) b.remove()
  for (const block of grid.blocks) {
    let b = oldBlocks.get(block.id)
    if (!b && block.nativeXml) {
      const parsed = new DOMParser().parseFromString(block.nativeXml, 'application/xml').documentElement
      b = doc.importNode(parsed, true) as Element
    }
    const fresh=!b
    if (!b) {
      b = doc.createElement('MyObjectBuilder_CubeBlock')
      b.setAttributeNS(XSI, 'xsi:type', `MyObjectBuilder_${block.type}`)
      setText(doc, b, 'SubtypeName', block.subtype)
      setText(doc, b, 'EntityId', block.id)
      setVector(doc, b, 'ColorMaskHSV', block.color ?? [0, -0.8, 0])
      setText(doc, b, 'SkinSubtypeId', block.skin ?? '')
      setText(doc, b, 'BuiltBy', '0')
      setText(doc, b, 'ShareMode', 'None')
      setText(doc, b, 'ShowOnHUD', 'false')
      setText(doc, b, 'ShowInTerminal', 'true')
      setText(doc, b, 'ShowInToolbarConfig', 'true')
      setText(doc, b, 'ShowInInventory', 'true')
      setText(doc, b, 'Enabled', 'true')
      if(block.name&&block.name!==block.subtype.replace(/([A-Z])/g,' $1').trim()&&block.name!==block.subtype)
        setText(doc,b,'CustomName',block.name)
      setVector(doc, b, 'Min', block.min)
      const orient = ensure(b, doc, 'BlockOrientation')
      orient.setAttribute('Forward', block.forward); orient.setAttribute('Up', block.up)
      blocksNode.append(b)
    } else {
      if (block.subtype !== 'UnknownBlock' && value(b,'SubtypeName')!==block.subtype) setText(doc,b,'SubtypeName',block.subtype)
      if (!b.parentElement) blocksNode.append(b)
      if(vector(child(b,'Min')).some((n,i)=>n!==block.min[i]))setVector(doc,b,'Min',block.min)
      const oldOrient=child(b,'BlockOrientation')
      if((oldOrient?.getAttribute('Forward')??'Forward')!==block.forward||(oldOrient?.getAttribute('Up')??'Up')!==block.up){
        const orient=ensure(b,doc,'BlockOrientation')
        orient.setAttribute('Forward',block.forward);orient.setAttribute('Up',block.up)
      }
      if(block.name!==value(b,'CustomName',value(b,'SubtypeName','方块')))setText(doc,b,'CustomName',block.name)
    }
    for(const [key,v] of Object.entries(block.settings??{})){
      if(!acceptsSetting(block.type,key,v)||/^(RotorLock|EntityId|TopBlockId|ParentEntityId|Min|BlockOrientation|SubtypeName|CustomName|ColorMaskHSV|SkinSubtypeId)$/i.test(key)||typeof v!=='string'||child(b,key)?.children.length)
        throw Error('无效的终端设置 '+key)
      if(key.startsWith('TargetAngularVelocity.')){
        const target=ensure(b,doc,'TargetAngularVelocity')
        for(const a of ['x','y','z'])if(!target.hasAttribute(a))target.setAttribute(a,'0')
        target.setAttribute(key.split('.')[1],v)
      }else setText(doc,b,key,v)
    }
    for(const [key,v] of [['Enabled',block.enabled],['ShowInTerminal',block.showInTerminal],['ShowOnHUD',block.showOnHUD]] as const){
      if(v!==undefined&&(!child(b,key)||['1','true'].includes(value(b,key))!==v))setText(doc,b,key,String(v))
    }
    if(!fresh&&block.color&&vector(child(b,'ColorMaskHSV')).some((n,i)=>n!==block.color![i]))setVector(doc,b,'ColorMaskHSV',block.color)
    if(value(b,'SkinSubtypeId')!==(block.skin??''))setText(doc,b,'SkinSubtypeId',block.skin??'')
  }
  return node
}

export function exportBlueprint(project: Project,mode:'original'|'workspace'='original'): string {
  const parser = new DOMParser()
  const doc = project.sourceXml
    ? parser.parseFromString(project.sourceXml, 'application/xml')
    : parser.parseFromString('<Definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><ShipBlueprints><ShipBlueprint xsi:type="MyObjectBuilder_ShipBlueprintDefinition"><Id Type="MyObjectBuilder_ShipBlueprintDefinition" Subtype="SEDE"/><DisplayName/><CubeGrids/></ShipBlueprint></ShipBlueprints></Definitions>', 'application/xml')
  if (doc.querySelector('parsererror')) throw new Error('源蓝图 XML 已损坏，无法导出。')
  let ship = doc.getElementsByTagName('ShipBlueprint')[0]
  if (!ship) throw new Error('没有 ShipBlueprint 节点。')
  const baseline=project.sourceXml?new XMLSerializer().serializeToString(doc):undefined
  if(!project.sourceXml||project.name!==value(ship,'DisplayName',(project.sourceName??'bp.sbc').replace(/\.[^.]+$/,'')))setText(doc, ship, 'DisplayName', project.name)
  const gridsNode = ensure(ship, doc, 'CubeGrids')
  const originalIds=new Set(Array.from(gridsNode.getElementsByTagName('CubeBlocks')).flatMap(n=>Array.from(n.children,b=>value(b,'EntityId'))).filter(id=>id&&id!=='0'))
  const oldByEntity = new Map(Array.from(gridsNode.children).map((g) => [value(g, 'EntityId'), g]))
  const keep = new Set(project.grids.map((g) => g.entityId))
  for (const old of Array.from(gridsNode.children)) if (!keep.has(value(old, 'EntityId'))) old.remove()
  for (const grid of project.grids) {
    const position=origin(grid.position,new Quaternion(...grid.quaternion).normalize(),grid.size,1)
    const updated = writeGrid(doc, {...grid,position}, oldByEntity.get(grid.entityId),`网格 ${project.grids.indexOf(grid)+1}`)
    if (!updated.parentElement) gridsNode.append(updated)
  }
  const gridNodes = new Map(Array.from(gridsNode.children).map((g) => [value(g, 'EntityId'), g]))
  const blockNodes = new Map<string, Element>()
  for (const node of gridNodes.values()) for (const block of Array.from(ensure(node, doc, 'CubeBlocks').children)) blockNodes.set(value(block, 'EntityId'), block)
  for (const block of blockNodes.values()) {
    const parentId = value(block, 'ParentEntityId')
    const topId = value(block, 'TopBlockId')
    if (originalIds.has(parentId) && !blockNodes.has(parentId)) child(block, 'ParentEntityId')?.remove()
    if (originalIds.has(topId) && !blockNodes.has(topId)) child(block, 'TopBlockId')?.remove()
  }
  const originalLinks=new Map((project.sourceXml&&project.joints.length?importBlueprint(project.sourceXml).joints:[]).map(j=>[j.baseBlockId,j]))
  const editedSpeeds=new Set(project.grids.flatMap(g=>g.blocks.filter(b=>b.settings?.TargetVelocity!=null||b.settings?.Velocity!=null).map(b=>b.id)))
  const solved=solvePose(project)
  const {world:posed, moved:posedDirty, issues}=solved
  const bake=mode==='workspace'?workspaceFromWorld(project,solved):undefined
  if(bake){
    const children=new Set(project.joints.map(j=>j.topGridId))
    const ref=project.grids.find(g=>g.id===project.workFrame?.gridId)??project.grids.find(g=>!children.has(g.id))??project.grids[0]
    for(const node of gridNodes.values()){
      for(const n of Array.from(node.childNodes))if(n.nodeType===8&&n.nodeValue==='SEDE datum v1')n.remove()
      for(const key of ['LinearVelocity','AngularVelocity','LocalPositionAndOrientation','PlayerCameraData','CameraController','CameraEntity','TargetingTargets'])child(node,key)?.remove()
    }
    gridNodes.get(ref.entityId)?.appendChild(doc.createComment('SEDE datum v1'))
  }
  if (issues.length) throw new Error('无法导出当前姿态：' + issues.join('；'))
  for (const joint of project.joints) {
    const node = blockNodes.get(joint.baseBlockId)
    if (!node) continue
    const type = typeOf(node).toLowerCase()
    if ((type!=='motorsuspension' && !type.includes('stator') && !type.includes('piston')) || !joint.topBlockId) continue
    const prior=originalLinks.get(joint.baseBlockId)
    if(!prior||prior.topBlockId!==joint.topBlockId){
      setText(doc,node,'TopBlockId',joint.topBlockId)
      const head=blockNodes.get(joint.topBlockId)
      if(head)setText(doc,head,'ParentEntityId',joint.baseBlockId)
    }
    if(type==='motorsuspension'){
      if(!prior||prior.displacement!==joint.displacement)
        setText(doc,node,'Height',String(joint.displacement))
      continue
    }
    const piston=joint.kind==='piston'
    const scale=piston?0.001:Math.PI/180
    const changedAngle=!prior||joint.angle!==prior.angle
    if(changedAngle)setText(doc,node,piston?'CurrentPosition':'CurrentAngle',String(joint.angle*scale))
    if(!piston&&(!prior||prior.displacement!==joint.displacement))
      setText(doc,node,'DummyDisplacement',String(+(joint.displacement-rotorBias(value(node,'SubtypeName'))).toFixed(10)))
    const changedLimits=!prior||prior.min!==joint.min||prior.max!==joint.max||prior.fixed!==joint.fixed
      ||!!prior.preserveLimits!==!!joint.preserveLimits||(joint.fixed&&changedAngle)
    if(!prior&&!child(node,piston?'Velocity':'TargetVelocity'))setText(doc,node,piston?'Velocity':'TargetVelocity','0')
    if(joint.fixed&&(changedLimits||editedSpeeds.has(joint.baseBlockId))){
      setText(doc,node,piston?'Velocity':'TargetVelocity','0')
      if(!piston)child(node,'RotorLock')?.remove()
    }
    if(!changedLimits||joint.preserveLimits&&!joint.fixed)continue
    setText(doc,node,piston?'MinLimit':'MinAngle',String((joint.fixed?joint.angle:joint.min)*scale))
    setText(doc,node,piston?'MaxLimit':'MaxAngle',String((joint.fixed?joint.angle:joint.max)*scale))
    if(!piston)setText(doc,node,'LimitsActive','true')
  }
  // Composing identity drives at planetary coordinates can add floating-point
  // noise. Only bake solved poses when an actual drive moved.
  const driven=project.joints.some(j=>j.angle!==j.referenceAngle||j.displacement!==j.referenceDisplacement)
  if(driven||bake)for (const [gridId, matrix] of posed) {
    const grid = project.grids.find((g) => g.id === gridId)
    if (!grid || (!bake&&!posedDirty.has(gridId))) continue
    const node = gridNodes.get(grid.entityId)
    if (!node) continue
    const position = new Vector3(), rotation = new Quaternion()
    const output=bake?bake.clone().multiply(matrix):matrix
    output.decompose(position, rotation, new Vector3())
    const poa = ensure(node, doc, 'PositionAndOrientation')
    setVector(doc, poa, 'Position', origin(position.toArray(),rotation,grid.size,1))
    const forward = new Vector3(0, 0, -1).applyQuaternion(rotation)
    const up = new Vector3(0, 1, 0).applyQuaternion(rotation)
    setVector(doc, poa, 'Forward', [forward.x, forward.y, forward.z]); setVector(doc, poa, 'Up', [up.x, up.y, up.z])
    const orientation = ensure(poa, doc, 'Orientation')
    for (const [key, val] of [['X', rotation.x], ['Y', rotation.y], ['Z', rotation.z], ['W', rotation.w]] as const) setText(doc, orientation, key, String(val))
  }
  const xml=new XMLSerializer().serializeToString(doc)
  return xml===baseline?project.sourceXml!:xml
}

let lastBlockId = 0n
function nextBlockId() {
  const candidate = BigInt(Date.now()) * 1000000n + BigInt(Math.floor(Math.random() * 1e6))
  lastBlockId = candidate > lastBlockId ? candidate : lastBlockId + 1n
  return String(lastBlockId)
}

export function createBlock(type: string, subtype: string, min: Vec3, dimensions: Vec3 = [1, 1, 1]): Block {
  return {
    id: nextBlockId(), type, subtype, min: [...min],
    forward: 'Forward', up: 'Up', name: (subtype||type).replace(/([A-Z])/g, ' $1').trim(), color: [0, -0.8, 0], colorHex: '#737373', dimensions: [...dimensions],
  }
}
