import type { Block, Grid, Joint, Project, Vec3 } from './types.ts'
import { colorMaskToHex, newProject } from './types.ts'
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
  el.textContent = v
}
function quaternion(poa: Element | null): [number, number, number, number] {
  const o = poa ? child(poa, 'Orientation') : null
  if (!o) return [0, 0, 0, 1]
  const q = ['X', 'Y', 'Z', 'W'].map((k, i) => Number(value(o, k, i === 3 ? '1' : '0')))
  const norm = Math.hypot(...q)
  return (norm > 1e-8 ? q.map((x) => x / norm) : [0, 0, 0, 1]) as [number, number, number, number]
}
function typeOf(block: Element): string {
  const t = block.getAttributeNS(XSI, 'type') ?? block.getAttribute('xsi:type') ?? 'MyObjectBuilder_CubeBlock'
  return t.replace(/^MyObjectBuilder_/, '')
}
function parseBlock(el: Element, gridId: string, index: number): Block {
  const min = child(el, 'Min')
  const orient = child(el, 'BlockOrientation')
  const id = value(el, 'EntityId', `new-${gridId}-${index}`)
  let forward = orient?.getAttribute('Forward') ?? 'Forward'
  let up = orient?.getAttribute('Up') ?? 'Up'
  if (!CARDINAL[forward]) forward = 'Forward'
  if (!CARDINAL[up] || CARDINAL[forward].reduce((sum, n, i) => sum + n * CARDINAL[up][i], 0) !== 0) up = forward === 'Up' ? 'Forward' : 'Up'
  const color = vector(child(el, 'ColorMaskHSV'), [0, 0, 0])
  return {
    id, type: typeOf(el), subtype: value(el, 'SubtypeName', 'UnknownBlock'),
    min: vector(min), forward, up,
    name: value(el, 'CustomName', value(el, 'SubtypeName', '方块')), nativeXml: el.outerHTML,
    color, colorHex: color.some((n) => Math.abs(n) > 1e-8) ? colorMaskToHex(color) : undefined,
    skin: value(el, 'SkinSubtypeId') || undefined,
    dimensions: [1, 1, 1],
  }
}

export function importBlueprint(xml: string, filename = 'bp.sbc'): Project {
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
    const blocksNode = child(node, 'CubeBlocks')
    const blocks = blocksNode ? Array.from(blocksNode.children).filter((e) => e.localName.endsWith('CubeBlock')).map((e, bi) => {
      const b = parseBlock(e, entityId, bi)
      blockNodes.set(b.id, e)
      return b
    }) : []
    const grid: Grid = {
      id: entityId, entityId, name: value(node, 'DisplayName', `网格 ${i + 1}`),
      size: value(node, 'GridSizeEnum', 'Large') === 'Small' ? 'Small' : 'Large',
      position: vector(p), quaternion: quaternion(poa), blocks, nativeXml: node.outerHTML,
    }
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
    const kind = low.includes('piston') ? 'piston' : block.subtype.toLowerCase().includes('hinge') ? 'hinge' : 'rotor'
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
      min: numberValue(node, kind === 'piston' ? 'MinLimit' : 'MinAngle') * (kind === 'piston' ? 1000 : 180 / Math.PI),
      max: numberValue(node, kind === 'piston' ? 'MaxLimit' : 'MaxAngle') * (kind === 'piston' ? 1000 : 180 / Math.PI),
      angle: numberValue(node, kind === 'piston' ? 'CurrentPosition' : 'CurrentAngle') * (kind === 'piston' ? 1000 : 180 / Math.PI),
      referenceAngle: numberValue(node, kind === 'piston' ? 'CurrentPosition' : 'CurrentAngle') * (kind === 'piston' ? 1000 : 180 / Math.PI),
      displacement: kind === 'piston' ? 0 : numberValue(node, 'DummyDisplacement'),
      referenceDisplacement: kind === 'piston' ? 0 : numberValue(node, 'DummyDisplacement'),
      // Missing limit fields are not evidence of a fixed joint; numberValue's
      // zero fallback would otherwise classify every unbounded joint as fixed.
      fixed: child(node, minLimitTag) !== null && child(node, maxLimitTag) !== null
        && Math.abs(numberValue(node, maxLimitTag) - numberValue(node, minLimitTag)) < 1e-7,
    }
    project.joints.push(joint)
  }
  return project
}

function ensure(parent: Element, doc: Document, tag: string): Element {
  let el = child(parent, tag)
  if (!el) { el = doc.createElement(tag); parent.append(el) }
  return el
}
function writeGrid(doc: Document, grid: Grid, old?: Element): Element {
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
  setText(doc, node, 'EntityId', grid.entityId)
  setText(doc, node, 'GridSizeEnum', grid.size)
  setText(doc, node, 'DisplayName', grid.name)
  const poa = ensure(node, doc, 'PositionAndOrientation')
  let poseChanged = !old
  if (old && grid.nativeXml) {
    const source = new DOMParser().parseFromString(grid.nativeXml, 'application/xml').documentElement
    const sourcePoa = child(source, 'PositionAndOrientation')
    const sourcePosition = sourcePoa ? vector(child(sourcePoa, 'Position')) : [0,0,0]
    const sourceQuaternion = new Quaternion(...quaternion(sourcePoa))
    const currentQuaternion = new Quaternion(...grid.quaternion).normalize()
    poseChanged = sourcePosition.some((n, i) => Math.abs(n - grid.position[i]) > 1e-9)
      || 1 - Math.abs(sourceQuaternion.dot(currentQuaternion)) > 1e-10
  }
  if (poseChanged) {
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
  const oldBlocks = new Map(Array.from(blocksNode.children).map((b) => [value(b, 'EntityId'), b]))
  const keep = new Set(grid.blocks.map((b) => b.id))
  for (const b of Array.from(blocksNode.children)) if (!keep.has(value(b, 'EntityId'))) b.remove()
  for (const block of grid.blocks) {
    let b = oldBlocks.get(block.id)
    if (!b && block.nativeXml) {
      const parsed = new DOMParser().parseFromString(block.nativeXml, 'application/xml').documentElement
      b = doc.importNode(parsed, true) as Element
    }
    if (!b) {
      b = doc.createElement('MyObjectBuilder_CubeBlock')
      b.setAttributeNS(XSI, 'xsi:type', `MyObjectBuilder_${block.type}`)
      setText(doc, b, 'SubtypeName', block.subtype)
      setText(doc, b, 'EntityId', block.id)
      setVector(doc, b, 'ColorMaskHSV', block.color ?? [0, 0, 0])
      setText(doc, b, 'SkinSubtypeId', block.skin ?? '')
      setText(doc, b, 'BuiltBy', '0')
      setText(doc, b, 'ShareMode', 'None')
      setText(doc, b, 'ShowOnHUD', 'false')
      setText(doc, b, 'ShowInTerminal', 'true')
      setText(doc, b, 'ShowInToolbarConfig', 'true')
      setText(doc, b, 'ShowInInventory', 'true')
      setText(doc, b, 'Enabled', 'true')
      setText(doc, b, 'CustomName', block.name)
      setVector(doc, b, 'Min', block.min)
      const orient = ensure(b, doc, 'BlockOrientation')
      orient.setAttribute('Forward', block.forward); orient.setAttribute('Up', block.up)
      blocksNode.append(b)
    } else {
      if (!b.parentElement) blocksNode.append(b)
      setVector(doc, b, 'Min', block.min)
      const orient = ensure(b, doc, 'BlockOrientation')
      orient.setAttribute('Forward', block.forward); orient.setAttribute('Up', block.up)
      if (block.name) setText(doc, b, 'CustomName', block.name)
    }
    // Keep appearance edits on both new blocks and blocks cloned from source XML.
    setVector(doc, b, 'ColorMaskHSV', block.color ?? [0, 0, 0])
    setText(doc, b, 'SkinSubtypeId', block.skin ?? '')
  }
  return node
}

export function exportBlueprint(project: Project): string {
  const parser = new DOMParser()
  const doc = project.sourceXml
    ? parser.parseFromString(project.sourceXml, 'application/xml')
    : parser.parseFromString('<Definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><ShipBlueprints><ShipBlueprint xsi:type="MyObjectBuilder_ShipBlueprintDefinition"><Id Type="MyObjectBuilder_ShipBlueprintDefinition" Subtype="SEDE"/><DisplayName/><CubeGrids/></ShipBlueprint></ShipBlueprints></Definitions>', 'application/xml')
  if (doc.querySelector('parsererror')) throw new Error('源蓝图 XML 已损坏，无法导出。')
  let ship = doc.getElementsByTagName('ShipBlueprint')[0]
  if (!ship) throw new Error('没有 ShipBlueprint 节点。')
  setText(doc, ship, 'DisplayName', project.name)
  const gridsNode = ensure(ship, doc, 'CubeGrids')
  const oldByEntity = new Map(Array.from(gridsNode.children).map((g) => [value(g, 'EntityId'), g]))
  const keep = new Set(project.grids.map((g) => g.entityId))
  for (const old of Array.from(gridsNode.children)) if (!keep.has(value(old, 'EntityId'))) old.remove()
  for (const grid of project.grids) {
    const updated = writeGrid(doc, grid, oldByEntity.get(grid.entityId))
    if (!updated.parentElement) gridsNode.append(updated)
  }
  const gridNodes = new Map(Array.from(gridsNode.children).map((g) => [value(g, 'EntityId'), g]))
  const blockNodes = new Map<string, Element>()
  for (const node of gridNodes.values()) for (const block of Array.from(ensure(node, doc, 'CubeBlocks').children)) blockNodes.set(value(block, 'EntityId'), block)
  for (const block of blockNodes.values()) {
    const parentId = value(block, 'ParentEntityId')
    const topId = value(block, 'TopBlockId')
    if (parentId && !blockNodes.has(parentId)) child(block, 'ParentEntityId')?.remove()
    if (topId && !blockNodes.has(topId)) child(block, 'TopBlockId')?.remove()
  }
  const rest = new Map(project.grids.map((g) => [g.id, new Matrix4().compose(new Vector3(...g.position), new Quaternion(...g.quaternion), new Vector3(1, 1, 1))]))
  const posed = new Map<string, Matrix4>()
  const posedDirty = new Set<string>()
  const childJoints = new Map<string, Joint[]>()
  const hasParent = new Set(project.joints.map((j) => j.topGridId))
  for (const joint of project.joints) childJoints.set(joint.baseGridId, [...(childJoints.get(joint.baseGridId) ?? []), joint])
  const propagate = (gridId: string, matrix: Matrix4, dirty = false) => {
    if (posed.has(gridId)) return
    posed.set(gridId, matrix)
    if (dirty) posedDirty.add(gridId)
    for (const joint of childJoints.get(gridId) ?? []) {
      const baseRest = rest.get(joint.baseGridId), topRest = rest.get(joint.topGridId)
      if (!baseRest || !topRest || posed.has(joint.topGridId)) continue
      const relative = baseRest.clone().invert().multiply(topRest)
      const pivot = new Matrix4().makeTranslation(...joint.pivot)
      let motion: Matrix4
      if (joint.kind === 'piston') {
        const slide = joint.axis.map((x) => x * (joint.angle - joint.referenceAngle) / 1000) as Vec3
        motion = new Matrix4().makeTranslation(...slide)
      } else {
        const rotation = new Matrix4().makeRotationAxis(new Vector3(...joint.axis).normalize(), (joint.angle - joint.referenceAngle) * Math.PI / 180)
        motion = rotation
      }
      const axisOffset = joint.kind === 'piston' ? new Vector3() : new Vector3(...joint.axis).normalize().multiplyScalar(joint.displacement - joint.referenceDisplacement)
      const childOffset: Vec3 = [-joint.pivot[0] + axisOffset.x, -joint.pivot[1] + axisOffset.y, -joint.pivot[2] + axisOffset.z]
      const moved = matrix.clone().multiply(pivot).multiply(motion).multiply(new Matrix4().makeTranslation(...childOffset)).multiply(relative)
      const jointMoved = Math.abs(joint.angle - joint.referenceAngle) > 1e-7 || Math.abs(joint.displacement - joint.referenceDisplacement) > 1e-7
      propagate(joint.topGridId, moved, dirty || jointMoved)
    }
  }
  for (const grid of project.grids) if (!hasParent.has(grid.id)) propagate(grid.id, rest.get(grid.id)!)
  for (const joint of project.joints) {
    const node = blockNodes.get(joint.baseBlockId)
    if (!node) continue
    const type = typeOf(node).toLowerCase()
    if ((!type.includes('stator') && !type.includes('piston')) || !joint.topBlockId) continue
    setText(doc, node, 'TopBlockId', joint.topBlockId)
    const topNode = blockNodes.get(joint.topBlockId)
    if (topNode) setText(doc, topNode, 'ParentEntityId', joint.baseBlockId)
    if (joint.kind === 'piston') setText(doc, node, 'CurrentPosition', String(joint.angle / 1000))
    else {
      setText(doc, node, 'CurrentAngle', String(joint.angle * Math.PI / 180))
      setText(doc, node, 'DummyDisplacement', String(joint.displacement))
    }
    setText(doc, node, 'TargetVelocity', '0')
    setText(doc, node, 'RotorLock', 'false')
    if (joint.kind === 'piston') {
      const min = joint.fixed ? joint.angle : joint.min, max = joint.fixed ? joint.angle : joint.max
      setText(doc, node, 'MinLimit', String(min / 1000)); setText(doc, node, 'MaxLimit', String(max / 1000))
    } else {
      const min = joint.fixed ? joint.angle : joint.min, max = joint.fixed ? joint.angle : joint.max
      setText(doc, node, 'MinAngle', String(min * Math.PI / 180)); setText(doc, node, 'MaxAngle', String(max * Math.PI / 180))
      setText(doc, node, 'LimitsActive', 'true')
    }
  }
  for (const [gridId, matrix] of posed) {
    const grid = project.grids.find((g) => g.id === gridId)
    if (!grid || !posedDirty.has(gridId)) continue
    const node = gridNodes.get(grid.entityId)
    if (!node) continue
    const position = new Vector3(), rotation = new Quaternion()
    matrix.decompose(position, rotation, new Vector3())
    const poa = ensure(node, doc, 'PositionAndOrientation')
    setVector(doc, poa, 'Position', [position.x, position.y, position.z])
    const forward = new Vector3(0, 0, -1).applyQuaternion(rotation)
    const up = new Vector3(0, 1, 0).applyQuaternion(rotation)
    setVector(doc, poa, 'Forward', [forward.x, forward.y, forward.z]); setVector(doc, poa, 'Up', [up.x, up.y, up.z])
    const orientation = ensure(poa, doc, 'Orientation')
    for (const [key, val] of [['X', rotation.x], ['Y', rotation.y], ['Z', rotation.z], ['W', rotation.w]] as const) setText(doc, orientation, key, String(val))
  }
  return new XMLSerializer().serializeToString(doc)
}

export function createBlock(type: string, subtype: string, min: Vec3, dimensions: Vec3 = [1, 1, 1]): Block {
  return {
    id: `${Date.now()}${Math.floor(Math.random() * 1e6)}`, type, subtype, min: [...min],
    forward: 'Forward', up: 'Up', name: subtype.replace(/([A-Z])/g, ' $1').trim(), color: [0, 0, 0], dimensions: [...dimensions],
  }
}
