import './style.css'
import { Euler, Quaternion, Vector3 } from 'three'
import { createBlock, exportBlueprint, importBlueprint } from './blueprint.ts'
import { DesignViewport } from './viewport.ts'
import { openLocalContent, type LocalDefinition, type NativeAssetReader } from './local-content.ts'
import { colorMaskToHex, hexToColorMask, newProject, STARTER_CATALOG, type Block, type CatalogItem, type Component, type Grid, type Joint, type MountFace, type MountPoint, type Pose, type Project, type Vec3 } from './types.ts'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const el = (tag: string, cls?: string, text?: string) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const DIRECTIONS: Record<string, Vec3> = { Forward:[0,0,-1],Backward:[0,0,1],Left:[-1,0,0],Right:[1,0,0],Up:[0,1,0],Down:[0,-1,0] }
const MOUNT_FACE_LABEL: Record<MountFace,string> = { Forward:'前面', Backward:'后面', Left:'左面', Right:'右面', Up:'顶面', Down:'底面' }
type PlacementAxis = 'x'|'y'|'z'
type PlacementFrame = { x:Vec3; y:Vec3; z:Vec3 }
type PlacementHover = { gridId:string; blockId:string|null; face:Vec3; cell?:Vec3 }
type PlacementResolution = { candidate:Block|null; grid?:Grid; targetFace?:MountFace; contactFace?:MountFace; valid:boolean; reason:string }
const PLACEMENT_AXIS_VECTOR: Record<PlacementAxis,Vec3> = { x:[1,0,0], y:[0,1,0], z:[0,0,1] }
const identityPlacementFrame = (): PlacementFrame => ({ x:[1,0,0], y:[0,1,0], z:[0,0,1] })
function blockExtents(block: Block): Vec3 {
  const f = DIRECTIONS[block.forward] ?? DIRECTIONS.Forward, u = DIRECTIONS[block.up] ?? DIRECTIONS.Up
  const r: Vec3 = [f[1]*u[2]-f[2]*u[1], f[2]*u[0]-f[0]*u[2], f[0]*u[1]-f[1]*u[0]]
  const b = f.map((x) => -x) as Vec3
  const d = block.dimensions ?? [1,1,1]
  return [0,1,2].map((i) => Math.round(Math.abs(r[i])*d[0] + Math.abs(u[i])*d[1] + Math.abs(b[i])*d[2])) as Vec3
}
function jointPivot(grid: Grid, block: Block): Vec3 {
  const unit = grid.size === 'Large' ? 2.5 : 0.5
  // `min` is the rotated grid AABB origin. Use its rotated extents here too;
  // hard-coding the stator's local 1×2×1 dimensions shifts the dummy pivot
  // whenever the base is mounted sideways.
  const ext = blockExtents(block)
  const center = block.min.map((value, i) => (value + ext[i] / 2) * unit) as Vec3
  // The model dummy is expressed relative to the shifted MWM origin. Include
  // the vanilla ModelOffset before using it as the joint frame in grid space.
  const modelOffsetY = block.subtype === 'LargeStator' ? -1.25 : block.subtype === 'SmallStator' ? -0.25 : 0
  const dummyY = block.subtype === 'LargeStator' ? 0.4208642244 : block.subtype === 'SmallStator' ? 0.0360398926 : 0
  const up = DIRECTIONS[block.up] ?? DIRECTIONS.Up
  return center.map((value, i) => value + up[i] * (modelOffsetY + dummyY)) as Vec3
}
function rotorDisplacementRange(subtype: string): [number, number] {
  if (subtype === 'LargeStator') return [-0.4, 0.2]
  if (subtype === 'SmallStator') return [-0.11, 0.11]
  return [0, 0]
}
function blockCells(block: Block): string[] {
  const e = blockExtents(block), cells: string[] = []
  for (let x = block.min[0]; x < block.min[0] + e[0]; x++)
    for (let y = block.min[1]; y < block.min[1] + e[1]; y++)
      for (let z = block.min[2]; z < block.min[2] + e[2]; z++) cells.push(`${x},${y},${z}`)
  return cells
}
function overlappingBlocks(grid: Grid): Set<string> {
  const cells = new Map<string, string[]>(), overlap = new Set<string>()
  for (const block of grid.blocks) for (const key of blockCells(block)) {
    const previous = cells.get(key) ?? []
    if (previous.length) { overlap.add(block.id); previous.forEach((id) => overlap.add(id)) }
    previous.push(block.id); cells.set(key, previous)
  }
  return overlap
}
function vectorForBlockFace(block: Block, face: MountFace): Vec3 {
  const forward = DIRECTIONS[block.forward] ?? DIRECTIONS.Forward
  const up = DIRECTIONS[block.up] ?? DIRECTIONS.Up
  const right: Vec3 = [forward[1]*up[2]-forward[2]*up[1], forward[2]*up[0]-forward[0]*up[2], forward[0]*up[1]-forward[1]*up[0]]
  const vectors: Record<MountFace, Vec3> = { Forward:forward, Backward:forward.map((n) => -n) as Vec3, Up:up, Down:up.map((n) => -n) as Vec3, Right:right, Left:right.map((n) => -n) as Vec3 }
  return vectors[face]
}
function faceLabelForGridNormal(block: Block, normal: Vec3): MountFace {
  const faces: MountFace[] = ['Forward','Backward','Left','Right','Up','Down']
  return faces.reduce((best, face) => {
    const dot = vectorForBlockFace(block, face).reduce((sum, n, i) => sum + n * normal[i], 0)
    return dot > vectorForBlockFace(block, best).reduce((sum, n, i) => sum + n * normal[i], 0) ? face : best
  }, faces[0])
}
function mountFacesFor(block: Block): MountFace[] {
  const item = catalog.find((entry) => entry.type === block.type && entry.subtype === block.subtype)
  return [...new Set(mountPointsFor(item ?? block).filter((point) => point.enabled).map((point) => point.face))]
}
function mountFaceFacing(block: Block, normal: Vec3): MountFace | undefined {
  return mountFacesFor(block).find((face) => vectorForBlockFace(block,face).every((value,index) => value === normal[index]))
}
function fullMountPoint(face: MountFace, dimensions: Vec3, isDefault = false): MountPoint {
  const size = face === 'Up' || face === 'Down' ? [dimensions[0], dimensions[2]]
    : face === 'Forward' || face === 'Backward' ? [dimensions[0], dimensions[1]] : [dimensions[2], dimensions[1]]
  return { face, start:[0,0], end:[size[0],size[1]], enabled:true, isDefault, propertiesMask:0, exclusionMask:0 }
}
function mountPointsFor(value: CatalogItem | Block): MountPoint[] {
  const item = 'label' in value ? value : catalog.find((entry) => entry.type === value.type && entry.subtype === value.subtype)
  if (item?.mountPoints) return item.mountPoints.filter((point) => point.enabled)
  const faces = item?.mountFaces ?? ('type' in value && value.type === 'CubeBlock' ? ['Forward','Backward','Left','Right','Up','Down'] as MountFace[] : [])
  const dimensions = ('dimensions' in value && value.dimensions) ? value.dimensions : item?.dimensions ?? [1,1,1]
  return faces.map((face) => fullMountPoint(face, dimensions))
}
function defaultMountFace(item: CatalogItem): MountFace | undefined {
  // A plain cube has no meaningful preferred attachment face. Treat its
  // bottom as the default contact face so placing on top preserves the usual
  // Forward=-Z / Up=+Y block frame instead of arbitrarily turning it sideways.
  if (item.type === 'CubeBlock') return 'Down'
  const points = mountPointsFor(item)
  return points.find((point) => point.isDefault)?.face ?? points[0]?.face
}
function oppositeMountFace(face: MountFace): MountFace {
  return ({Forward:'Backward',Backward:'Forward',Left:'Right',Right:'Left',Up:'Down',Down:'Up'} as Record<MountFace,MountFace>)[face]
}
function cross(a: Vec3, b: Vec3): Vec3 { return [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]] }
function dot(a: Vec3, b: Vec3): number { return a.reduce((sum, value, i) => sum + value*b[i], 0) }
function faceForDirection(direction: Vec3): MountFace | undefined {
  return (Object.keys(DIRECTIONS) as MountFace[]).find((face) => DIRECTIONS[face].every((value,i) => value === direction[i]))
}
function spinDirection(direction: Vec3, axis: Vec3, steps: number): Vec3 {
  let result = [...direction] as Vec3
  for (let i = 0; i < ((steps % 4) + 4) % 4; i++) {
    const perpendicular = cross(axis,result)
    result = [0,1,2].map((n) => perpendicular[n] + axis[n]*dot(axis,result)) as Vec3
  }
  return result
}
function orientationsForMountFace(block: Block, face: MountFace, contactNormal: Vec3, spin: number): Pick<Block, 'forward'|'up'>[] {
  const choices: { forward:MountFace; up:MountFace; score:number }[] = []
  for (const forward of Object.keys(DIRECTIONS) as MountFace[]) for (const up of Object.keys(DIRECTIONS) as MountFace[]) {
    const f = DIRECTIONS[forward], u = DIRECTIONS[up]
    if (dot(f,u) !== 0) continue
    const candidate = { ...block, forward, up }
    if (!vectorForBlockFace(candidate,face).every((value,i) => value === contactNormal[i])) continue
    choices.push({ forward, up, score:dot(f,DIRECTIONS[block.forward] ?? DIRECTIONS.Forward)+dot(u,DIRECTIONS[block.up] ?? DIRECTIONS.Up) })
  }
  choices.sort((a,b) => b.score-a.score)
  const orientations: Pick<Block, 'forward'|'up'>[] = []
  for (const choice of choices) {
    const forward = faceForDirection(spinDirection(DIRECTIONS[choice.forward],contactNormal,spin))
    const up = faceForDirection(spinDirection(DIRECTIONS[choice.up],contactNormal,spin))
    if (forward && up) orientations.push({ forward,up })
  }
  return orientations
}
function mountPointCorners(block: Block, point: MountPoint): Vec3[] {
  const dimensions = block.dimensions ?? [1,1,1]
  const f = DIRECTIONS[block.forward] ?? DIRECTIONS.Forward, u = DIRECTIONS[block.up] ?? DIRECTIONS.Up
  const right = cross(f,u), back = f.map((value) => -value) as Vec3
  const ext = blockExtents(block), center = block.min.map((value,i) => value+ext[i]/2) as Vec3
  const uv = [[point.start[0],point.start[1]],[point.end[0],point.start[1]],[point.end[0],point.end[1]],[point.start[0],point.end[1]]]
  return uv.map(([x,y]) => {
    let local: Vec3
    switch (point.face) {
      // MountPoint Start/End coordinates follow the game's face-local axes.
      // Three faces are mirrored relative to the block's Right/Up/Backward
      // frame; omitting these flips accepts/rejects the wrong contacts when
      // two narrow MountPoints meet on rotated blocks.
      case 'Up': local = [x,dimensions[1],dimensions[2]-y]; break
      case 'Down': local = [x,0,y]; break
      case 'Forward': local = [dimensions[0]-x,y,0]; break
      case 'Backward': local = [x,y,dimensions[2]]; break
      case 'Left': local = [0,y,x]; break
      case 'Right': local = [dimensions[0],y,dimensions[2]-x]; break
    }
    return [0,1,2].map((i) => center[i]+right[i]*(local[0]-dimensions[0]/2)+u[i]*(local[1]-dimensions[1]/2)+back[i]*(local[2]-dimensions[2]/2)) as Vec3
  })
}
function mountAreaOverlapScore(a: Block, faceA: MountFace, b: Block, faceB: MountFace, normal: Vec3): number {
  const axis = normal.findIndex((value) => value !== 0), tangents = [0,1,2].filter((value) => value !== axis)
  if (axis < 0) return 0
  const aPoints = mountPointsFor(a).filter((point) => point.face === faceA), bPoints = mountPointsFor(b).filter((point) => point.face === faceB)
  let best = 0
  for (const pa of aPoints) for (const pb of bPoints) {
    if (a.type !== b.type && ((pa.exclusionMask & pb.propertiesMask) !== 0 || (pa.propertiesMask & pb.exclusionMask) !== 0)) continue
    const aCorners = mountPointCorners(a,pa), bCorners = mountPointCorners(b,pb)
    const overlapLengths = tangents.map((tangent) => {
      const amin=Math.min(...aCorners.map((corner)=>corner[tangent])), amax=Math.max(...aCorners.map((corner)=>corner[tangent]))
      const bmin=Math.min(...bCorners.map((corner)=>corner[tangent])), bmax=Math.max(...bCorners.map((corner)=>corner[tangent]))
      return Math.max(0,Math.min(amax,bmax)-Math.max(amin,bmin))
    })
    if (overlapLengths.every((length)=>length>1e-6)) best=Math.max(best,overlapLengths[0]*overlapLengths[1])
  }
  return best
}
function mountAreasOverlap(a: Block, faceA: MountFace, b: Block, faceB: MountFace, normal: Vec3): boolean {
  return mountAreaOverlapScore(a,faceA,b,faceB,normal)>1e-6
}
function hasMountContact(a: Block, b: Block, normal: Vec3): boolean {
  const faceA = faceLabelForGridNormal(a, normal)
  const faceB = faceLabelForGridNormal(b, normal.map((n) => -n) as Vec3)
  return mountAreasOverlap(a,faceA,b,faceB,normal)
}
function hasAdjacentMountContact(a: Block, b: Block): boolean {
  const ea=blockExtents(a), eb=blockExtents(b)
  for (let axis=0; axis<3; axis++) for (const sign of [-1,1]) {
    const other=[0,1,2].filter((n)=>n!==axis)
    const edgeA=a.min[axis]+(sign>0?ea[axis]:0), edgeB=b.min[axis]+(sign<0?eb[axis]:0)
    if (edgeA!==edgeB || !other.every((n)=>Math.max(a.min[n],b.min[n])<Math.min(a.min[n]+ea[n],b.min[n]+eb[n]))) continue
    const normal:Vec3=[0,0,0]; normal[axis]=sign
    if (hasMountContact(a,b,normal)) return true
  }
  return false
}
function mountpointAudit(): { disconnectedBlocks: Block[]; blockedContacts: { a:Block; b:Block; faceA:MountFace; faceB:MountFace }[] } {
  const disconnectedBlocks: Block[] = [], blockedContacts: { a:Block; b:Block; faceA:MountFace; faceB:MountFace }[] = []
  for (const grid of project.grids) {
    if (grid.blocks.length < 2) continue
    const neighbors = new Map<string, Set<string>>(grid.blocks.map((b) => [b.id, new Set<string>()]))
    const dims = (b: Block) => blockExtents(b)
    for (let i = 0; i < grid.blocks.length; i++) for (let j = i + 1; j < grid.blocks.length; j++) {
      const a = grid.blocks[i], b = grid.blocks[j], ea = dims(a), eb = dims(b)
      let touching = false, contactFaces: { a:MountFace; b:MountFace } | undefined
      for (let axis = 0; axis < 3; axis++) for (const sign of [-1, 1]) {
        const other = [0,1,2].filter((n) => n !== axis)
        const edgeA = a.min[axis] + (sign > 0 ? ea[axis] : 0)
        const edgeB = b.min[axis] + (sign < 0 ? eb[axis] : 0)
        if (edgeA !== edgeB) continue
        if (!other.every((n) => Math.max(a.min[n], b.min[n]) < Math.min(a.min[n] + ea[n], b.min[n] + eb[n]))) continue
        touching = true
        const normal: Vec3 = [0,0,0]; normal[axis] = sign
        contactFaces ??= { a:faceLabelForGridNormal(a,normal), b:faceLabelForGridNormal(b,normal.map((n) => -n) as Vec3) }
        if (hasMountContact(a, b, normal)) { neighbors.get(a.id)!.add(b.id); neighbors.get(b.id)!.add(a.id) }
      }
      if (touching && !neighbors.get(a.id)!.has(b.id) && contactFaces) blockedContacts.push({a,b,faceA:contactFaces.a,faceB:contactFaces.b})
    }
    const root = project.joints.find((j) => j.baseGridId === grid.id)?.baseBlockId
      ?? project.joints.find((j) => j.topGridId === grid.id)?.topBlockId
      ?? grid.blocks[0].id
    const seen = new Set<string>(), queue = [root]
    while (queue.length) { const id = queue.shift()!; if (seen.has(id)) continue; seen.add(id); queue.push(...(neighbors.get(id) ?? [])) }
    disconnectedBlocks.push(...grid.blocks.filter((block) => !seen.has(block.id)))
  }
  return { disconnectedBlocks, blockedContacts }
}
function kinematicWarningCount() {
  let count = 0
  const parents = new Map<string, number>(), links = new Map<string, string[]>()
  for (const joint of project.joints) {
    parents.set(joint.topGridId, (parents.get(joint.topGridId) ?? 0) + 1)
    links.set(joint.baseGridId, [...(links.get(joint.baseGridId) ?? []), joint.topGridId])
  }
  for (const n of parents.values()) if (n > 1) count++
  const done = new Set<string>(), active = new Set<string>()
  const visit = (id: string) => {
    if (active.has(id)) { count++; return }
    if (done.has(id)) return
    active.add(id)
    for (const next of links.get(id) ?? []) visit(next)
    active.delete(id); done.add(id)
  }
  for (const grid of project.grids) visit(grid.id)
  return count
}
function decodeProject(raw: unknown): Project {
  const fail = (message: string): never => { throw new Error(`SEDE 工程无效：${message}`) }
  const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
  const vec = (v: unknown, n: number, integer = false): number[] => {
    if (!Array.isArray(v) || v.length !== n || v.some((x) => typeof x !== 'number' || !Number.isFinite(x) || (integer && !Number.isInteger(x)))) fail(`需要 ${n} 个有限坐标值。`)
    return [...(v as unknown[])] as number[]
  }
  if (!object(raw) || raw.schemaVersion !== 1 || !Array.isArray(raw.grids) || raw.grids.length === 0) fail('版本必须为 1 且至少包含一个 Grid。')
  const data = raw as Record<string, unknown>
  const grids: Grid[] = (data.grids as unknown[]).map((entry: unknown) => {
    if (!object(entry) || typeof entry.id !== 'string' || typeof entry.entityId !== 'string' || typeof entry.name !== 'string' || !['Large','Small'].includes(String(entry.size)) || !Array.isArray(entry.blocks)) fail('Grid 字段不完整。')
    const gridData = entry as Record<string, unknown>
    const quaternion = vec(gridData.quaternion, 4) as [number,number,number,number]
    if (Math.hypot(...quaternion) < 1e-8) fail('Grid 四元数不能为零。')
    const blocks: Block[] = (gridData.blocks as unknown[]).map((value: unknown) => {
      if (!object(value) || typeof value.id !== 'string' || typeof value.type !== 'string' || typeof value.subtype !== 'string') fail('Block ID/Type/Subtype 必须为文本。')
      const blockData = value as Record<string, unknown>
      const min = vec(blockData.min, 3, true) as Vec3
      const dims = blockData.dimensions === undefined ? [1,1,1] as Vec3 : vec(blockData.dimensions, 3, true) as Vec3
      if (dims.some((x) => x < 1)) fail('Block 尺寸必须是正整数。')
      let forward = typeof blockData.forward === 'string' && DIRECTIONS[blockData.forward] ? blockData.forward : 'Forward'
      let up = typeof blockData.up === 'string' && DIRECTIONS[blockData.up] ? blockData.up : 'Up'
      const dot = DIRECTIONS[forward].reduce((sum, x, i) => sum + x * DIRECTIONS[up][i], 0)
      if (dot !== 0) up = forward === 'Up' ? 'Forward' : 'Up'
      const color = blockData.color === undefined ? undefined : vec(blockData.color, 3) as Vec3
      const colorHex = typeof blockData.colorHex === 'string' && /^#[0-9a-f]{6}$/i.test(blockData.colorHex) ? blockData.colorHex : undefined
      return { id:blockData.id as string, type:blockData.type as string, subtype:blockData.subtype as string, min, forward, up, name:typeof blockData.name === 'string' ? blockData.name : blockData.subtype as string,
        nativeXml:typeof blockData.nativeXml === 'string' ? blockData.nativeXml : undefined, color, colorHex,
        skin:typeof blockData.skin === 'string' ? blockData.skin : undefined, dimensions:dims }
    })
    const position = vec(gridData.position, 3) as Vec3
    return { id:gridData.id as string, entityId:gridData.entityId as string, name:gridData.name as string, size:gridData.size as Grid['size'], position, quaternion, blocks, nativeXml:typeof gridData.nativeXml === 'string' ? gridData.nativeXml : undefined }
  })
  if (new Set(grids.map((g) => g.id)).size !== grids.length) fail('Grid ID 重复。')
  const gridMap = new Map(grids.map((g) => [g.id, g]))
  let components: Component[]
  if (Array.isArray(data.components)) {
    components = data.components.map((entry: unknown) => {
      if (!object(entry) || typeof entry.id !== 'string' || typeof entry.name !== 'string' || !(entry.parentId === null || typeof entry.parentId === 'string') || !Array.isArray(entry.gridIds) || entry.gridIds.some((id) => typeof id !== 'string' || !gridMap.has(id))) fail('Component 字段或 Grid 引用无效。')
      const component = entry as Record<string, unknown>
      return { id:component.id as string, name:component.name as string, parentId:component.parentId as string | null, gridIds:[...(component.gridIds as unknown[])] as string[] }
    })
  } else {
    components = [{ id:crypto.randomUUID(), name:typeof data.name === 'string' ? data.name : '主装配体', parentId:null, gridIds:grids.map((g) => g.id) }]
  }
  if (!components.length) components.push({ id:crypto.randomUUID(), name:'主装配体', parentId:null, gridIds:[] })
  if (new Set(components.map((c) => c.id)).size !== components.length) fail('Component ID 重复。')
  const componentIds = new Set(components.map((c) => c.id))
  if (components.some((c) => c.parentId && (!componentIds.has(c.parentId) || c.parentId === c.id))) fail('Component 父级引用无效。')
  const assigned = new Set(components.flatMap((c) => c.gridIds))
  const root = components.find((c) => c.parentId === null) ?? components[0]
  for (const grid of grids) if (!assigned.has(grid.id)) root.gridIds.push(grid.id)
  const blockIds = new Set(grids.flatMap((g) => g.blocks.map((b) => b.id)))
  const joints: Joint[] = (Array.isArray(data.joints) ? data.joints : []).map((entry: unknown) => {
    if (!object(entry) || typeof entry.id !== 'string' || typeof entry.name !== 'string' || !['rotor','hinge','piston'].includes(String(entry.kind)) || typeof entry.baseGridId !== 'string' || typeof entry.topGridId !== 'string' || typeof entry.baseBlockId !== 'string') fail('Joint 字段不完整。')
    const jointData = entry as Record<string, unknown>
    if (!gridMap.has(jointData.baseGridId as string) || !gridMap.has(jointData.topGridId as string) || jointData.baseGridId === jointData.topGridId || !gridMap.get(jointData.baseGridId as string)!.blocks.some((b) => b.id === jointData.baseBlockId)) fail('Joint 的 Grid 或基座方块引用无效。')
    if (jointData.topBlockId !== undefined && (!blockIds.has(String(jointData.topBlockId)) || !gridMap.get(jointData.topGridId as string)!.blocks.some((b) => b.id === jointData.topBlockId))) fail('Joint 顶件不在指定子网格中。')
    const min=Number(jointData.min), max=Number(jointData.max), angle=Number(jointData.angle), referenceAngle=Number(jointData.referenceAngle)
    const displacement=Number(jointData.displacement ?? 0), referenceDisplacement=Number(jointData.referenceDisplacement ?? displacement)
    if (![min,max,angle,referenceAngle,displacement,referenceDisplacement].every(Number.isFinite) || min > max) fail('Joint 限位、角度或转子间距无效。')
    return { id:jointData.id as string,name:jointData.name as string,kind:jointData.kind as Joint['kind'],baseGridId:jointData.baseGridId as string,topGridId:jointData.topGridId as string,baseBlockId:jointData.baseBlockId as string,
      topBlockId:typeof jointData.topBlockId === 'string' ? jointData.topBlockId : undefined,axis:vec(jointData.axis,3) as Vec3,pivot:vec(jointData.pivot,3) as Vec3,
      min,max,angle:Math.max(min,Math.min(max,angle)),referenceAngle,displacement,referenceDisplacement,fixed:typeof jointData.fixed === 'boolean' ? jointData.fixed : Math.abs(max-min)<1e-7 }
  })
  const poses: Pose[] = (Array.isArray(data.poses) ? data.poses : []).map((entry: unknown) => {
    if (!object(entry) || typeof entry.name !== 'string' || typeof entry.frame !== 'number' || !Number.isFinite(entry.frame) || !object(entry.joints)) fail('姿态/关键帧字段无效。')
    const pose = entry as Record<string, unknown>
    const values: Record<string,number> = {}
    for (const [id,value] of Object.entries(pose.joints as Record<string,unknown>)) if (joints.some((j) => j.id === id) && typeof value === 'number' && Number.isFinite(value)) values[id] = value
    return { name:pose.name as string,frame:Math.max(0,Math.min(120,pose.frame as number)),joints:values }
  })
  return { schemaVersion:1, name:typeof data.name === 'string' ? data.name : '未命名设计', grids, components, joints, poses,
    sourceXml:typeof data.sourceXml === 'string' ? data.sourceXml : undefined, sourceName:typeof data.sourceName === 'string' ? data.sourceName : undefined }
}
let project = newProject()
let selectedBlockId: string | undefined
let activeGridId = project.grids[0].id
let activeComponentId = project.components[0].id
let activeCatalog = STARTER_CATALOG[0]
let catalog: CatalogItem[] = [...STARTER_CATALOG]
// Keep user-selected game files as local File references only. Do not copy or
// persist copyrighted model/texture bytes into the project or distribution.
let localGameAssets = new Map<string, NativeAssetReader>()
// Skin IDs are read from the selected local game/mod definition files. They
// remain plain IDs; the game textures themselves stay on the user's disk.
let localGameSkins: string[] = []
let query = ''
let placementMode = false
let placementMountFace: MountFace | undefined
let placementMountFaceAuto = true
let placementRotationSteps = 0
let placementAxisFrame = identityPlacementFrame()
let lastPlacementHover: PlacementHover | undefined
let undoStack: Project[] = []
let redoStack: Project[] = []
let frame = 0
let playing = false
let playOrigin = 0
let animationStart = 0
let playEnd = 120
let lastSafeFrame = 0
let playCollisionBaseline = new Set<string>()
let lastToast = 0
const viewport = new DesignViewport($('viewport') as HTMLCanvasElement)
viewport.setOnSelect((id) => {
  selectedBlockId = id ?? undefined
  const grid = selectedGridForBlock()
  if (grid) activeGridId = grid.id
  placementMode = false; placementMountFace = undefined; placementRotationSteps = 0; placementAxisFrame = identityPlacementFrame(); lastPlacementHover = undefined; viewport.setPlacementMode(false)
  renderAll(false)
})
viewport.setOnPlace((gridId, blockId, face, cell) => placeOnFace(gridId, blockId, face, cell))
viewport.setOnPlacementHover((gridId, blockId, face, cell) => {
  lastPlacementHover = { gridId, blockId, face:[...face] as Vec3, cell:cell ? [...cell] as Vec3 : undefined }
  refreshPlacementCandidate()
})
viewport.setOnCollision((pairs) => {
  const status = $('collision-status')
  const blockById = new Map(project.grids.flatMap((grid) => grid.blocks.map((block) => [block.id,block] as const)))
  const pairDetails = [...viewport.getCollisionPairIds()].slice(0,2).map((pair) => {
    const [aId,bId] = pair.split('|'), a = blockById.get(aId), b = blockById.get(bId)
    return a && b ? `${a.subtype} ↔ ${b.subtype}` : undefined
  }).filter((detail): detail is string => detail !== undefined)
  status.textContent = `占位盒体相交候选：${pairs} 对${pairs ? ` · ${pairDetails.join('；') || '请检查当前姿态'}` : ' · 未发现明显相交'}。此结果不是游戏碰撞校验。`
  status.title = pairDetails.join('\n')
  status.classList.toggle('collision-warning', pairs > 0)
})
const projectionToggle = document.getElementById('toggle-projection') as HTMLButtonElement | null
projectionToggle?.addEventListener('click', () => {
  const enabled = projectionToggle.getAttribute('aria-pressed') !== 'true'
  viewport.setParallelProjection(enabled)
  projectionToggle.setAttribute('aria-pressed', String(enabled)); projectionToggle.classList.toggle('active', enabled)
  projectionToggle.textContent = enabled ? '平行' : '透视'
})
const collisionToggle = document.getElementById('toggle-collision') as HTMLButtonElement | null
collisionToggle?.addEventListener('click', () => {
  const enabled = collisionToggle.getAttribute('aria-pressed') !== 'true'
  viewport.setCollisionEnvelopeVisible(enabled)
  collisionToggle.setAttribute('aria-pressed', String(enabled)); collisionToggle.classList.toggle('active', enabled)
  collisionToggle.textContent = enabled ? '隐藏包络' : '近似包络'
})

function toast(message: string, duration = 2600) {
  const node = $('toast')
  node.textContent = message; node.classList.add('show')
  window.clearTimeout(lastToast)
  lastToast = window.setTimeout(() => node.classList.remove('show'), duration)
}
function markChange() {
  undoStack.push(clone(project)); if (undoStack.length > 80) undoStack.shift()
  redoStack = []
  try {
    const payload = JSON.stringify(project)
    if (payload.length < 3_500_000) localStorage.setItem('sede.recovery', payload)
  } catch { /* Local recovery is best-effort; project files remain the durable save. */ }
}
function commit(fn: () => void, message?: string) {
  // Edits must not discard the user's current camera orientation or zoom.
  // The explicit Fit button remains the only routine action that reframes.
  markChange(); fn(); renderAll(false)
  if (message) toast(message)
}
function currentGrid() { return project.grids.find((g) => g.id === activeGridId) ?? project.grids[0] }
function selectedBlock(): Block | undefined {
  for (const grid of project.grids) { const block = grid.blocks.find((b) => b.id === selectedBlockId); if (block) return block }
  return undefined
}
function selectedGridForBlock(): Grid | undefined {
  return project.grids.find((g) => g.blocks.some((b) => b.id === selectedBlockId))
}
function saveDownload(filename: string, data: string, mime: string) {
  const url = URL.createObjectURL(new Blob([data], { type: mime }))
  const a = document.createElement('a'); a.href = url; a.download = filename; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function safeFilename(name: string) { return (name || 'SEDE-design').replace(/[\\/:*?"<>|]/g, '_').trim() || 'SEDE-design' }

type FormField = { name: string; label: string; value?: string; type?: 'text' | 'number' | 'select'; min?: string; max?: string; step?: string; options?: { value: string; label: string }[] }
function showForm(title: string, fields: FormField[], submitLabel = '确定', note?: string): Promise<Record<string, string> | null> {
  return new Promise((resolve) => {
    const backdrop = el('div', 'modal-backdrop')
    const panel = el('form', 'modal form-modal') as HTMLFormElement
    const heading = el('h2', undefined, title)
    panel.append(heading)
    if (note) panel.append(el('p', undefined, note))
    const controls = new Map<string, HTMLInputElement | HTMLSelectElement>()
    for (const field of fields) {
      const label = el('label', 'field')
      label.append(el('span', undefined, field.label))
      let control: HTMLInputElement | HTMLSelectElement
      if (field.type === 'select') {
        const select = document.createElement('select')
        for (const option of field.options ?? []) {
          const node = document.createElement('option'); node.value = option.value; node.textContent = option.label; select.append(node)
        }
        select.value = field.value ?? field.options?.[0]?.value ?? ''
        control = select
      } else {
        const input = document.createElement('input'); input.type = field.type ?? 'text'; input.value = field.value ?? ''
        if (field.type === 'number') { input.step = field.step ?? 'any'; if (field.min !== undefined) input.min = field.min; if (field.max !== undefined) input.max = field.max }
        control = input
      }
      control.name = field.name; control.required = true; label.append(control); panel.append(label); controls.set(field.name, control)
    }
    const actions = el('div', 'action-row')
    const cancel = el('button', 'btn quiet', '取消') as HTMLButtonElement; cancel.type = 'button'
    const submit = el('button', 'btn primary', submitLabel) as HTMLButtonElement; submit.type = 'submit'
    actions.append(cancel, submit); panel.append(actions); backdrop.append(panel); document.body.append(backdrop)
    let settled = false
    const finish = (result: Record<string, string> | null) => { if (settled) return; settled = true; backdrop.remove(); resolve(result) }
    cancel.addEventListener('click', () => finish(null))
    backdrop.addEventListener('click', (event) => { if (event.target === backdrop) finish(null) })
    panel.addEventListener('submit', (event) => {
      event.preventDefault()
      if (!panel.reportValidity()) return
      finish(Object.fromEntries([...controls].map(([name, control]) => [name, control.value.trim()])))
    })
    queueMicrotask(() => controls.values().next().value?.focus())
  })
}

function renderCatalog() {
  const list = $('catalog')
  const items = catalog.filter((it) => `${it.label} ${it.subtype} ${it.type}`.toLowerCase().includes(query.toLowerCase()))
  list.replaceChildren()
  for (const item of items) {
    const button = el('button', `catalog-item${activeCatalog.subtype === item.subtype ? ' active' : ''}`)
    const mountFaces = [...new Set(mountPointsFor(item).map((point) => point.face))]
    const defaultFace = item.mountPoints?.find((point) => point.isDefault)?.face
    const mountSummary = mountFaces.length ? ` · ${mountFaces.length} 安装面${defaultFace ? ` · 默认${MOUNT_FACE_LABEL[defaultFace]}` : ''}` : ''
    button.innerHTML = `<span class="block-swatch${item.type === 'MotorStator' || item.type === 'PistonBase' ? ' mechanical' : ''}"></span><span>${escapeHtml(item.label)}<small>${escapeHtml(item.subtype)} · ${item.size}${escapeHtml(mountSummary)}</small></span>`
    button.addEventListener('click', () => {
      activeCatalog = item; placementMode = true; placementMountFace = defaultMountFace(item); placementMountFaceAuto = true; placementRotationSteps = 0; placementAxisFrame = identityPlacementFrame(); lastPlacementHover = undefined; viewport.setPlacementMode(true)
      renderCatalog(); if (!selectedBlock()) renderInspector(); renderAll(false)
      toast(`已选择 ${item.label}；点击安装面放置，R 旋转 90°，Shift+R 更换对接面。`, 4200)
    })
    list.append(button)
  }
  if (!items.length) list.append(el('div', 'empty-joints', '当前内置库包含基础装甲与常用关节。其他方块可通过工程属性手动添加。'))
}

function renderTree() {
  const tree = $('tree'); tree.replaceChildren()
  const drawComponent = (component: Component, depth: number) => {
    const row = el('div', `tree-row component${component.id === activeComponentId ? ' selected' : ''}`)
    row.style.paddingLeft = `${5 + depth * 13}px`
    row.innerHTML = `<span class="tree-icon">▦</span><span>${escapeHtml(component.name)}</span><span class="tree-meta">${component.gridIds.length}</span>`
    row.addEventListener('click', () => { activeComponentId = component.id; const g = component.gridIds[0]; if (g) activeGridId = g; selectedBlockId = undefined; renderAll(false) })
    row.addEventListener('dblclick', () => renameComponent(component))
    row.addEventListener('contextmenu', (e) => { e.preventDefault(); renameComponent(component) })
    tree.append(row)
    for (const id of component.gridIds) {
      const grid = project.grids.find((g) => g.id === id); if (!grid) continue
      const gRow = el('div', `tree-row grid${grid.id === activeGridId ? ' selected' : ''}`)
      gRow.style.paddingLeft = `${24 + depth * 13}px`
      gRow.innerHTML = `<span class="tree-icon">⬡</span><span>${escapeHtml(grid.name)}</span><span class="tree-meta">${grid.blocks.length}</span>`
      gRow.addEventListener('click', () => { activeGridId = grid.id; activeComponentId = component.id; selectedBlockId = undefined; renderAll(false) })
      gRow.addEventListener('dblclick', () => renameGrid(grid))
      gRow.addEventListener('contextmenu', (e) => { e.preventDefault(); renameGrid(grid) })
      tree.append(gRow)
    }
    for (const child of project.components.filter((c) => c.parentId === component.id)) drawComponent(child, depth + 1)
  }
  for (const component of project.components.filter((c) => c.parentId === null || !project.components.some((p) => p.id === c.parentId))) drawComponent(component, 0)
  for (const grid of project.grids) if (!project.components.some((c) => c.gridIds.includes(grid.id))) {
    const row = el('div', 'tree-row grid'); row.innerHTML = `<span class="tree-icon">⬡</span><span>${escapeHtml(grid.name)}</span>`
    row.addEventListener('click', () => { activeGridId = grid.id; renderAll(false) }); tree.append(row)
  }
}

function renderInspector() {
  const box = $('inspector'); const title = $('inspector-title'); box.replaceChildren()
  const block = selectedBlock(), grid = selectedGridForBlock() ?? currentGrid()
  if (block) {
    title.textContent = '方块属性'
    const heading = el('div', 'empty-inspector', `${block.type} / ${block.subtype}`); box.append(heading)
    const cardinals = ['Forward','Backward','Left','Right','Up','Down']
    const vectorOf: Record<string, Vec3> = { Forward:[0,0,-1],Backward:[0,0,1],Left:[-1,0,0],Right:[1,0,0],Up:[0,1,0],Down:[0,-1,0] }
    const perpendicular = (a: string, b: string) => vectorOf[a].reduce((sum, n, i) => sum + n * vectorOf[b][i], 0) === 0
    const forwardOptions = cardinals.filter((v) => perpendicular(v, block.up))
    const upOptions = cardinals.filter((v) => perpendicular(block.forward, v))
    const directionLabel: Record<string, string> = {
      Forward:'Forward · −Z（前）', Backward:'Backward · +Z（后）',
      Left:'Left · −X（左）', Right:'Right · +X（右）',
      Up:'Up · +Y（上）', Down:'Down · −Y（下）',
    }
    const form = el('div')
    const displayColor = block.colorHex ?? (block.color?.some((n) => Math.abs(n) > 1e-8) ? colorMaskToHex(block.color) : '#82949a')
    const commonSkins = ['Clean_Armor','Battered_Armor','Hazard_Armor','Plastic','CarbonFibre_Armor','Wartorn','Dust_Armor']
    const skinOptions = [...new Set([...commonSkins, ...localGameSkins])].sort((a,b) => a.localeCompare(b))
    const skinOptionHint = localGameSkins.length ? `已从本机定义读取 ${localGameSkins.length} 个皮肤 ID；` : ''
    form.innerHTML = `<label class="field"><span>游戏自定义名称</span><input data-field="name" value="${escapeHtml(block.name)}"><small class="field-hint">用于工程识别；导出为游戏蓝图的 CustomName，不改变方块类型。</small></label><div class="field-grid">${(['X', 'Y', 'Z'] as const).map((axis, i) => `<label class="field"><span>Min ${axis}（格）</span><input data-pos="${i}" type="number" step="1" value="${block.min[i]}"></label>`).join('')}</div><small class="field-hint">Min 是方块占格范围的最小格坐标，相对所属网格原点；单位是格，不是米。</small><label class="field"><span>方块颜色</span><input class="color-picker" data-field="color" type="color" value="${displayColor}"><small class="field-hint">设置游戏 ColorMaskHSV（色相、饱和度偏移、明度偏移）；模型颜色为近似预览。</small></label><label class="field"><span>表面皮肤 · SkinSubtypeId</span><input data-field="skin" list="se-skin-options" value="${escapeHtml(block.skin ?? '')}" placeholder="默认皮肤"><datalist id="se-skin-options">${skinOptions.map((skin) => `<option value="${escapeHtml(skin)}">`).join('')}</datalist><small class="field-hint">${skinOptionHint}可直接输入模组皮肤 ID 并写入蓝图；皮肤外观与游戏着色器尚未复现。</small></label><label class="field"><span>方块方向 · 游戏 Forward / Up</span><div class="field-grid"><select data-field="forward">${forwardOptions.map((v) => `<option value="${v}" ${block.forward === v ? 'selected' : ''}>${directionLabel[v]}</option>`).join('')}</select><select data-field="up">${upOptions.map((v) => `<option value="${v}" ${block.up === v ? 'selected' : ''}>${directionLabel[v]}</option>`).join('')}</select><span></span></div><small class="field-hint">定义方块自身的前向与上向；两者垂直，组合起来确定朝向。</small></label><label class="field"><span>所属物理网格</span><select data-field="grid">${project.grids.map((g) => `<option value="${escapeHtml(g.id)}" ${grid.id === g.id ? 'selected' : ''}>${escapeHtml(g.name)}</option>`).join('')}</select><small class="field-hint">决定方块随哪个 Grid / Subgrid 运动；设计组件在左侧结构树管理。</small></label><button class="btn quiet" style="width:100%" data-action="copy">复制方块</button><button class="btn quiet" style="width:100%;color:#d9917e" data-action="delete">删除方块</button>`
    box.append(form)
    form.addEventListener('change', (event) => {
      const target = event.target as HTMLInputElement | HTMLSelectElement
      if (target.dataset.pos !== undefined || target.dataset.field === 'forward' || target.dataset.field === 'up') {
        const candidate: Block = { ...block, min:[...block.min] as Vec3 }
        if (target.dataset.pos !== undefined) candidate.min[Number(target.dataset.pos)] = Number(target.value)
        if (target.dataset.field === 'forward') candidate.forward = target.value
        if (target.dataset.field === 'up') candidate.up = target.value
        const collision = grid.blocks.some((other) => other.id !== block.id && blockCells(other).some((key) => blockCells(candidate).includes(key)))
        if (collision) { toast('此位置或朝向会与同一网格中的其他方块重叠。'); renderInspector(); return }
      }
      commit(() => {
        if (target.dataset.field === 'name') block.name = target.value
        else if (target.dataset.field === 'color') { block.colorHex = target.value; block.color = hexToColorMask(target.value) }
        else if (target.dataset.field === 'skin') block.skin = target.value.trim() || undefined
        else if (target.dataset.field === 'forward') block.forward = target.value
        else if (target.dataset.field === 'up') block.up = target.value
        else if (target.dataset.pos) block.min[Number(target.dataset.pos)] = Number(target.value)
        else if (target.dataset.field === 'grid') {
          const next = target.value
          if (project.joints.some((joint) => joint.baseBlockId === block.id || joint.topBlockId === block.id)) {
            toast('机械关节端点不能直接移到其他网格。')
            renderAll(false)
            return
          }
          const targetGrid = project.grids.find((g) => g.id === next)
          const definition = catalog.find((item) => item.type === block.type && item.subtype === block.subtype)
          if (!targetGrid || (definition && targetGrid.size !== definition.size)) {
            toast('方块库定义与目标网格尺寸不匹配。'); renderAll(false); return
          }
          const from = project.grids.find((g) => g.id === grid.id)!
          from.blocks = from.blocks.filter((b) => b.id !== block.id)
          project.grids.find((g) => g.id === next)?.blocks.push(block)
          activeGridId = next
        }
        if (target.dataset.pos !== undefined || target.dataset.field === 'forward' || target.dataset.field === 'up') syncRotorFrame(grid, block)
      })
    })
    form.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-action]')
      if (!button) return
      if (button.dataset.action === 'copy') copyBlock(block)
      if (button.dataset.action === 'delete') deleteBlock(block)
    })
  } else {
    title.textContent = '放置方块'
    const info = el('div', 'empty-inspector')
    const yaw = new Euler().setFromQuaternion(new Quaternion(...grid.quaternion), 'YXZ').y * 180 / Math.PI
    const nearestYaw = Math.round(((yaw % 360) + 360) % 360 / 90) * 90 % 360
    info.innerHTML = `${escapeHtml(grid.name)} · ${grid.size} 网格<br>网格 P&O 可手动平移/绕 Y 轴旋转；载入定义后用于方块占格。`
    box.append(info)
    const form = el('div')
    form.innerHTML = `<div class="field-grid">${(['X','Y','Z'] as const).map((axis) => `<label class="field"><span>坐标 ${axis}</span><input id="place-${axis.toLowerCase()}" type="number" step="1" value="${axis === 'X' ? grid.blocks.length : 0}"></label>`).join('')}</div><label class="field"><span>当前方块</span><input readonly value="${escapeHtml(activeCatalog.label)} · ${escapeHtml(activeCatalog.subtype)}"></label><button id="place-block" class="btn primary" style="width:100%">＋ 坐标放置到 ${escapeHtml(grid.name)}</button><div class="field"><span>网格</span><select id="active-grid">${project.grids.map((g) => `<option value="${escapeHtml(g.id)}" ${g.id === grid.id ? 'selected' : ''}>${escapeHtml(g.name)} · ${g.size}</option>`).join('')}</select></div><div class="field-grid">${(['X','Y','Z'] as const).map((axis,i) => `<label class="field"><span>网格位置 ${axis} m</span><input data-grid-pos="${i}" type="number" step="0.01" value="${grid.position[i]}"></label>`).join('')}</div><label class="field"><span>网格朝向 · 绕世界 Y</span><select data-grid-yaw>${[0,90,180,270].map((d) => `<option value="${d}" ${nearestYaw === d ? 'selected' : ''}>${d}°</option>`).join('')}</select></label>`
    box.append(form)
    form.querySelector('#active-grid')!.addEventListener('change', (e) => { activeGridId = (e.target as HTMLSelectElement).value; renderAll(false) })
    form.querySelector('#place-block')!.addEventListener('click', placeBlock)
    form.addEventListener('change', (event) => {
      const target = event.target as HTMLInputElement | HTMLSelectElement
      if (target.dataset.gridPos !== undefined) commit(() => { grid.position[Number(target.dataset.gridPos)] = Number(target.value) })
      if (target.dataset.gridYaw !== undefined) commit(() => { grid.quaternion = [...new Quaternion().setFromEuler(new Euler(0,Number(target.value)*Math.PI/180,0)).toArray()] as [number,number,number,number] })
    })
  }
}

function renderJoints() {
  const list = $('joint-list'); list.replaceChildren(); $('joint-count').textContent = String(project.joints.length)
  if (!project.joints.length) { list.append(el('div', 'empty-joints', '尚无关节。导入带有关节的蓝图，或创建多个网格后添加运动学连接。')); return }
  for (const joint of project.joints) {
    const base = project.grids.find((g) => g.id === joint.baseGridId)?.name ?? '网格?'
    const top = project.grids.find((g) => g.id === joint.topGridId)?.name ?? '网格?'
    const baseBlock = project.grids.find((g) => g.id === joint.baseGridId)?.blocks.find((b) => b.id === joint.baseBlockId)
    const [dispMin, dispMax] = joint.kind === 'rotor' ? rotorDisplacementRange(baseBlock?.subtype ?? '') : [0, 0]
    const card = el('div', 'joint-card')
    const unit = joint.kind === 'piston' ? ' mm' : '°'
    const step = joint.kind === 'piston' ? '1' : '0.1'
    card.innerHTML = `<div class="joint-card-head"><span>${escapeHtml(joint.name)}</span><small>${joint.kind}</small></div><div style="margin-top:4px;color:#748286;font-size:8px">${escapeHtml(base)} → ${escapeHtml(top)}</div><input class="joint-slider" type="range" data-joint="${escapeHtml(joint.id)}" min="${joint.min}" max="${joint.max}" step="${step}" value="${joint.angle}" ${joint.fixed ? 'disabled' : ''}><div class="joint-endpoints"><span>${joint.min.toFixed(1)}${unit}</span><b data-angle="${escapeHtml(joint.id)}" style="color:#d8a16b">${joint.angle.toFixed(1)}${unit}</b><span>${joint.max.toFixed(1)}${unit}</span></div><div class="joint-limits"><label>最小${unit}<input type="number" data-joint-limit="min" step="${step}" value="${joint.min}"></label><label>最大${unit}<input type="number" data-joint-limit="max" step="${step}" value="${joint.max}"></label></div>${joint.kind !== 'piston' ? `<label class="joint-displacement">${joint.kind === 'rotor' ? 'Rotor Displacement / 转子头间距（m）' : '关节偏移（m）'}<input type="number" data-joint-displacement step="0.001" min="${dispMin}" max="${dispMax}" value="${joint.displacement}"></label>` : ''}<button class="btn quiet joint-fix" data-joint-fix>${joint.fixed ? '解锁运动范围' : '固定在当前姿态'}</button>`
    const slider = card.querySelector<HTMLInputElement>('input')!
    const angleLabel = card.querySelector<HTMLElement>('.joint-endpoints b')!
    slider.addEventListener('pointerdown', () => markChange())
    slider.addEventListener('input', () => {
      joint.angle = Number(slider.value)
      angleLabel.textContent = `${joint.angle.toFixed(1)}${unit}`
      viewport.setAngles(Object.fromEntries(project.joints.map((j) => [j.id, j.angle])))
    })
    slider.addEventListener('change', () => { persistRecovery(); renderTimeline() })
    card.querySelectorAll<HTMLInputElement>('[data-joint-limit]').forEach((input) => input.addEventListener('change', () => {
      const low = Number(card.querySelector<HTMLInputElement>('[data-joint-limit="min"]')?.value)
      const high = Number(card.querySelector<HTMLInputElement>('[data-joint-limit="max"]')?.value)
      if (!Number.isFinite(low) || !Number.isFinite(high) || low > high) {
        toast('关节限位须为有效数值，且最小值不能大于最大值。'); renderJoints(); return
      }
      commit(() => {
        joint.min = low; joint.max = high
        joint.fixed = Math.abs(high - low) < 1e-7
        joint.angle = Math.max(low, Math.min(high, joint.angle))
      }, joint.fixed ? '已更新关节限位' : '已启用关节运动范围')
    }))
    card.querySelector<HTMLInputElement>('[data-joint-displacement]')?.addEventListener('change', (event) => {
      const displacement = Number((event.target as HTMLInputElement).value)
      if (!Number.isFinite(displacement) || displacement < dispMin || displacement > dispMax) {
        toast(`Rotor Displacement 超出原版 ${baseBlock?.subtype ?? '转子'} 范围（${dispMin} 至 ${dispMax} m）。`); renderJoints(); return
      }
      commit(() => { joint.displacement = displacement; viewport.setAngles(Object.fromEntries(project.joints.map((j) => [j.id, j.angle]))) }, '已更新 Rotor Displacement')
    })
    card.querySelector('[data-joint-fix]')!.addEventListener('click', () => commit(() => {
      if (joint.fixed) {
        const halfRange = joint.kind === 'piston' ? 500 : 90
        joint.min = joint.angle - halfRange; joint.max = joint.angle + halfRange; joint.fixed = false
      } else {
        joint.min = joint.angle; joint.max = joint.angle; joint.fixed = true
      }
    }, joint.fixed ? '已解锁关节运动范围' : '关节已固定在当前姿态'))
    list.append(card)
  }
}

function renderTimeline() {
  $('frame-slider').setAttribute('value', String(frame)); ($('frame-slider') as HTMLInputElement).value = String(frame)
  $('keyframes').replaceChildren(...project.poses.map((p) => {
    const mark = el('span', 'keyframe-mark'); mark.style.left = `${(p.frame / 120) * 100}%`; mark.title = `${p.name} · ${p.frame}f`; return mark
  }))
  const poses = $('poses'); poses.replaceChildren()
  for (const pose of project.poses) {
    const b = el('button', 'pose-chip')
    b.innerHTML = `${escapeHtml(pose.name)}<small>${pose.frame}f · ${Object.keys(pose.joints).length} DOF</small>`
    b.addEventListener('click', () => applyPose(pose))
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); commit(() => { project.poses = project.poses.filter((p) => p !== pose) }, '已删除姿态') })
    poses.append(b)
  }
}

function renderAll(refit: boolean) {
  ($('project-name') as HTMLInputElement).value = project.name
  renderTree(); renderCatalog(); renderInspector(); renderJoints(); renderTimeline()
  const b = selectedBlock(), g = selectedGridForBlock() ?? currentGrid()
  $('viewport-toolbar').classList.toggle('placing', placementMode)
  $('cancel-placement').hidden = !placementMode
  const faceButton = $('placement-face') as HTMLButtonElement
  faceButton.hidden = !placementMode || !mountFacesFor({type:activeCatalog.type,subtype:activeCatalog.subtype} as Block).length
  const defaultFace = activeCatalog.mountPoints?.find((point) => point.isDefault)?.face
  faceButton.textContent = `对接：${placementMountFace ? MOUNT_FACE_LABEL[placementMountFace] : '—'}${placementMountFace === defaultFace ? ' (默认)' : ''} · Shift+R`
  const rotateButton = $('rotate-block') as HTMLButtonElement
  rotateButton.hidden = !placementMode
  rotateButton.textContent = `⟳ 放置旋转 ${placementRotationSteps*90}° · R`
  $('view-status').textContent = placementMode ? `放置：${activeCatalog.label} · ${placementMountFace ? MOUNT_FACE_LABEL[placementMountFace] : '无接触面'} · ${placementRotationSteps*90}° · R 旋转 / Shift+R 换面` : b ? `${b.name} · ${g.size} 网格 · (${b.min.join(', ')})` : `选中网格：${g.name} · ${g.size} · ${g.blocks.length} 方块`
  const collisions = project.grids.reduce((n, grid) => n + overlappingBlocks(grid).size, 0)
  const graphWarnings = kinematicWarningCount()
  $('selection-status').textContent = b ? `${b.type} / ${b.subtype} · ${g.name}` : `${project.grids.length} 网格 · ${project.grids.reduce((n, x) => n + x.blocks.length, 0)} 方块 · ${project.joints.length} 关节${collisions ? ` · 占格重叠 ${collisions}` : ''}${graphWarnings ? ` · 运动学警告 ${graphWarnings}` : ''}`
  viewport.setCatalog(catalog)
  viewport.setNativeAssets(localGameAssets)
  viewport.setModel(project, selectedBlockId, activeGridId, refit)
  refreshPlacementCandidate()
  const audit = mountpointAudit()
  const mountStatus = $('mountpoint-status')
  if (mountStatus) {
    const issueDetails = [
      ...audit.blockedContacts.slice(0,2).map((issue) => `${issue.a.subtype} ${MOUNT_FACE_LABEL[issue.faceA]} ↔ ${issue.b.subtype} ${MOUNT_FACE_LABEL[issue.faceB]}`),
      ...audit.disconnectedBlocks.slice(0,2).map((block) => `${block.subtype} 未连入网格`),
    ]
    const issueSuffix = issueDetails.length ? ` ${issueDetails.join('；')}` : ''
    mountStatus.textContent = audit.disconnectedBlocks.length || audit.blockedContacts.length
      ? `安装面检查：${audit.disconnectedBlocks.length} 个方块未连入网格，${audit.blockedContacts.length} 处相邻面不兼容。${issueSuffix}`
      : '安装面检查：同一网格内的相邻方块通过已知安装区域检查；关节两侧仍需游戏复核。'
    mountStatus.title = issueDetails.join('\n')
    mountStatus.classList.toggle('collision-warning', audit.disconnectedBlocks.length + audit.blockedContacts.length > 0)
  }
}

function rotatePlacement() {
  if (!placementMode) return
  placementRotationSteps = (placementRotationSteps + 1) % 4
  renderAll(false)
  toast(`放置方向已旋转 ${placementRotationSteps*90}°`)
}
function rotatePlacementAxis(axis: PlacementAxis, steps: number) {
  if (!placementMode) return
  const vector = PLACEMENT_AXIS_VECTOR[axis]
  placementAxisFrame = {
    x:spinDirection(placementAxisFrame.x,vector,steps),
    y:spinDirection(placementAxisFrame.y,vector,steps),
    z:spinDirection(placementAxisFrame.z,vector,steps),
  }
  renderAll(false)
  toast(`放置朝向绕 ${axis.toUpperCase()} 轴旋转 ${steps > 0 ? '+' : '−'}90°`)
}
function cyclePlacementMountFace() {
  if (!placementMode) return
  const faces = mountFacesFor({type:activeCatalog.type,subtype:activeCatalog.subtype} as Block)
  if (!faces.length) return toast(`${activeCatalog.label} 没有可用安装面。`)
  const current = faces.indexOf(placementMountFace ?? faces[0])
  placementMountFace = faces[(current+1)%faces.length]
  placementMountFaceAuto = false
  placementRotationSteps = 0; placementAxisFrame = identityPlacementFrame()
  renderAll(false)
  toast(`对接面已切换为 ${placementMountFace ? MOUNT_FACE_LABEL[placementMountFace] : ''}；R 可绕该面转动。`)
}

function persistRecovery() {
  try { const data = JSON.stringify(project); if (data.length < 3_500_000) localStorage.setItem('sede.recovery', data) } catch { /* ignore quota */ }
}
function isRotorStator(block: Block) { return block.subtype === 'LargeStator' || block.subtype === 'SmallStator' }
function createRotorHeadForStator(grid: Grid, added: Block) {
  const unit = grid.size === 'Large' ? 2.5 : 0.5
  const displacement = 0.05
  const rotor = createBlock('MotorRotor', grid.size === 'Large' ? 'LargeRotor' : 'SmallRotor', [0,0,0], [1,1,1])
  rotor.forward = added.forward; rotor.up = added.up
  const headGridId = crypto.randomUUID()
  const headGrid: Grid = {
    id:headGridId, entityId:`${Date.now()}${Math.floor(Math.random()*1e6)}`, name:`${added.name} · 转子头`, size:grid.size,
    position:[...grid.position] as Vec3, quaternion:[...grid.quaternion] as [number,number,number,number], blocks:[rotor],
  }
  const axis = DIRECTIONS[added.up] ?? [0,1,0]
  const pivot = jointPivot(grid, added)
  const headExtents = blockExtents(rotor)
  const headCenter: Vec3 = [0,1,2].map((i) => (rotor.min[i] + headExtents[i] / 2) * unit) as Vec3
  const localOrigin = pivot.map((v, i) => v - headCenter[i] + axis[i] * displacement) as Vec3
  const worldOffset = new Vector3(...localOrigin).applyQuaternion(new Quaternion(...grid.quaternion).normalize())
  headGrid.position = grid.position.map((v, i) => v + [worldOffset.x,worldOffset.y,worldOffset.z][i]) as Vec3
  project.grids.push(headGrid)
  const component = project.components.find((c) => c.gridIds.includes(grid.id)) ?? project.components[0]
  if (component && !component.gridIds.includes(headGridId)) component.gridIds.push(headGridId)
  const id = crypto.randomUUID()
  project.joints.push({ id, name:`${added.name} 关节`, kind:'rotor', baseGridId:grid.id, topGridId:headGridId, baseBlockId:added.id, topBlockId:rotor.id,
    axis:[...axis] as Vec3, pivot, min:-180, max:180, angle:0, referenceAngle:0, displacement, referenceDisplacement:displacement, fixed:false })
}
function syncRotorFrame(grid: Grid, base: Block) {
  const joint = project.joints.find((entry) => entry.kind === 'rotor' && entry.baseBlockId === base.id)
  if (!joint) return
  const topGrid = project.grids.find((entry) => entry.id === joint.topGridId)
  if (!topGrid) return
  const unit = grid.size === 'Large' ? 2.5 : 0.5
  const axis = DIRECTIONS[base.up] ?? DIRECTIONS.Up
  const pivot = jointPivot(grid, base)
  const top = topGrid.blocks.find((entry) => entry.id === joint.topBlockId)
  if (!top) return
  const center = [0,1,2].map((i) => (top.min[i] + blockExtents(top)[i] / 2) * unit)
  const localOrigin = pivot.map((value, i) => value - center[i] + axis[i] * joint.displacement) as Vec3
  const worldOffset = new Vector3(...localOrigin).applyQuaternion(new Quaternion(...grid.quaternion).normalize())
  joint.axis = [...axis] as Vec3; joint.pivot = pivot
  topGrid.position = grid.position.map((value, i) => value + [worldOffset.x,worldOffset.y,worldOffset.z][i]) as Vec3
  topGrid.quaternion = [...grid.quaternion] as [number,number,number,number]
}
function placeBlock() {
  const grid = currentGrid()
  const min: Vec3 = [Number(($('place-x') as HTMLInputElement).value), Number(($('place-y') as HTMLInputElement).value), Number(($('place-z') as HTMLInputElement).value)]
  const candidateCells = blockCells({ id: 'candidate', type: activeCatalog.type, subtype: activeCatalog.subtype, name: activeCatalog.label, min, forward: 'Forward', up: 'Up', dimensions: activeCatalog.dimensions ?? [1,1,1] })
  const occupied = new Set(grid.blocks.flatMap(blockCells))
  if (candidateCells.some((key) => occupied.has(key))) return toast('该位置与已有方块占格重叠。')
  if (grid.size !== activeCatalog.size) return toast(`当前库条目适用于${activeCatalog.size === 'Large' ? '大型' : '小型'}网格；请切换网格或选择兼容方块。`)
  const added = createBlock(activeCatalog.type, activeCatalog.subtype, min, activeCatalog.dimensions)
  if (grid.blocks.length > 0 && !grid.blocks.some((block) => hasAdjacentMountContact(block,added))) {
    return toast('坐标放置需要接触到现有方块的可用安装区域；请在视口点击安装面，或新建网格。')
  }
  const autoRotor = isRotorStator(added)
  commit(() => {
    grid.blocks.push(added); selectedBlockId = added.id
    if (autoRotor) createRotorHeadForStator(grid, added)
    const input = $('place-x') as HTMLInputElement; input.value = String(min[0] + 1)
  }, autoRotor ? '已放置转子基座，并自动创建转子头网格与关节' : `已放置 ${activeCatalog.label}`)
}
function transformPlacementDirection(direction: Vec3): Vec3 {
  return [0,1,2].map((axis) => placementAxisFrame.x[axis]*direction[0] + placementAxisFrame.y[axis]*direction[1] + placementAxisFrame.z[axis]*direction[2]) as Vec3
}
function applyPlacementAxisFrame(block: Block): Block {
  const forward = faceForDirection(transformPlacementDirection(DIRECTIONS[block.forward] ?? DIRECTIONS.Forward))
  const up = faceForDirection(transformPlacementDirection(DIRECTIONS[block.up] ?? DIRECTIONS.Up))
  return forward && up ? { ...block, forward, up } : block
}
function candidateBesideTarget(base: Block, target: Block, normal: Vec3, orientation: Pick<Block,'forward'|'up'>, anchorCell?: Vec3): Block {
  const candidate = applyPlacementAxisFrame({ ...base, ...orientation, min:[...target.min] as Vec3 })
  const axis = normal.findIndex((n) => n !== 0)
  if (axis < 0) return candidate
  const sign = normal[axis], targetSize = blockExtents(target), candidateSize = blockExtents(candidate)
  for (let i = 0; i < 3; i++) {
    if (i === axis) candidate.min[i] = sign > 0 ? target.min[i] + targetSize[i] : target.min[i] - candidateSize[i]
    else {
      const low = target.min[i], high = Math.max(low, low + targetSize[i] - candidateSize[i])
      candidate.min[i] = Math.min(high, Math.max(low, Math.floor(anchorCell?.[i] ?? low)))
    }
  }
  return candidate
}
function candidatePlacementsBesideTarget(base: Block, target: Block, normal: Vec3, orientation: Pick<Block,'forward'|'up'>, anchorCell?: Vec3): Block[] {
  const preferred = candidateBesideTarget(base,target,normal,orientation,anchorCell)
  const targetSize = blockExtents(target), candidateSize = blockExtents(preferred)
  const normalAxis = normal.findIndex((value) => value !== 0)
  const options = [0,1,2].map((axis) => {
    if (axis === normalAxis) return [preferred.min[axis]]
    const faceLow = target.min[axis], faceHigh = faceLow + targetSize[axis]
    const anchor = Math.floor(anchorCell?.[axis] ?? faceLow)
    // Keep the cursor's target voxel inside the candidate footprint, while
    // testing all neighboring integer origins. The actual MountPoint region
    // chooses which offset makes physical contact.
    const low = Math.max(faceLow - candidateSize[axis] + 1, anchor - candidateSize[axis] + 1)
    const high = Math.min(faceHigh - 1, anchor)
    const values = Array.from({length:Math.max(0,high-low+1)},(_,index)=>low+index)
    return values.sort((a,b)=>Math.abs(a-preferred.min[axis])-Math.abs(b-preferred.min[axis]))
  })
  if (options.some((values) => !values.length)) return [preferred]
  const candidates: Block[] = []
  for (const x of options[0]) for (const y of options[1]) for (const z of options[2])
    candidates.push({...preferred,min:[x,y,z] as Vec3})
  return candidates.sort((a,b)=>
    a.min.reduce((sum,value,axis)=>sum+Math.abs(value-preferred.min[axis]),0)
    - b.min.reduce((sum,value,axis)=>sum+Math.abs(value-preferred.min[axis]),0))
}
function gridFaceContactNormals(candidate: Block, target: Block): Vec3[] {
  const candidateSize = blockExtents(candidate), targetSize = blockExtents(target), normals: Vec3[] = []
  for (let axis = 0; axis < 3; axis++) {
    const tangents = [0,1,2].filter((index) => index !== axis)
    if (!tangents.every((index) => Math.max(candidate.min[index],target.min[index]) < Math.min(candidate.min[index]+candidateSize[index],target.min[index]+targetSize[index]))) continue
    if (candidate.min[axis] === target.min[axis] + targetSize[axis]) {
      const normal: Vec3 = [0,0,0]; normal[axis] = 1; normals.push(normal)
    }
    if (candidate.min[axis] + candidateSize[axis] === target.min[axis]) {
      const normal: Vec3 = [0,0,0]; normal[axis] = -1; normals.push(normal)
    }
  }
  return normals
}
function resolvePlacementCandidate(gridId: string, targetBlockId: string | null, normal: Vec3, cell?: Vec3): PlacementResolution {
  const grid = project.grids.find((g) => g.id === gridId)
  if (!grid) return { candidate:null,valid:false,reason:'目标网格不存在。' }
  const target = grid.blocks.find((b) => b.id === targetBlockId)
  const blank: Block = { id:'placement-preview',type:activeCatalog.type,subtype:activeCatalog.subtype,name:activeCatalog.label,min:cell ? [...cell] as Vec3 : target ? [...target.min] as Vec3 : [0,0,0],forward:'Forward',up:'Up',dimensions:activeCatalog.dimensions ?? [1,1,1] }
  const occupied = new Set(grid.blocks.flatMap(blockCells))
  if (grid.size !== activeCatalog.size) return { candidate:null,grid,valid:false,reason:`所选方块适用于${activeCatalog.size === 'Large' ? '大型' : '小型'}网格；当前是${grid.size}网格。` }
  if (!target) {
    if (!cell) return { candidate:null,grid,valid:false,reason:'将鼠标移到方块安装面上查看预览。' }
    const candidate = applyPlacementAxisFrame({ ...blank,min:[...cell] as Vec3 })
    if (grid.blocks.length > 0) {
      const availableContacts = mountFacesFor(blank)
      const preferredContact = placementMountFace ?? defaultMountFace(activeCatalog)
      const contactOrder = [...new Set([preferredContact,...availableContacts].filter((face): face is MountFace => !!face && availableContacts.includes(face)))]
      if (!contactOrder.length) return { candidate,grid,valid:false,reason:`${activeCatalog.label}没有可用的对接面。` }
      let firstFailure: PlacementResolution | undefined
      let bestContact: PlacementResolution | undefined, bestContactScore = 0
      let sawAdjacent = false
      for (const contactFace of contactOrder) for (const adjacent of grid.blocks) for (const direction of Object.values(DIRECTIONS)) {
        const targetFace = faceLabelForGridNormal(adjacent,direction)
        const contactNormal = direction.map((value) => -value) as Vec3
        const orientations = orientationsForMountFace(blank,contactFace,contactNormal,placementRotationSteps)
        for (const orientation of orientations) {
          const oriented = applyPlacementAxisFrame({ ...blank,...orientation,min:[...cell] as Vec3 })
          if (!gridFaceContactNormals(oriented,adjacent).some((faceNormal) => faceNormal.every((value,index) => value === direction[index]))) continue
          sawAdjacent = true
          const actualContactFace = mountFaceFacing(oriented,contactNormal)
          if (!actualContactFace) { firstFailure ??= { candidate:oriented,grid,targetFace,contactFace,valid:false,reason:'旋转后没有可用 MountPoint 面朝向目标面。' }; continue }
          if (!mountFacesFor(adjacent).includes(targetFace)) { firstFailure ??= { candidate:oriented,grid,targetFace,contactFace,valid:false,reason:`目标方块的${MOUNT_FACE_LABEL[targetFace]}不是可用安装面。` }; continue }
          const contactScore=mountAreaOverlapScore(adjacent,targetFace,oriented,actualContactFace,direction)
          if (contactScore<=1e-6) { firstFailure ??= { candidate:oriented,grid,targetFace,contactFace:actualContactFace,valid:false,reason:'两个 MountPoint 安装区域没有重叠。' }; continue }
          if (blockCells(oriented).some((key) => occupied.has(key))) { firstFailure ??= { candidate:oriented,grid,targetFace,contactFace,valid:false,reason:'吸附位置已被占用。' }; continue }
          if (contactScore>bestContactScore) {
            bestContactScore=contactScore
            bestContact={candidate:oriented,grid,targetFace,contactFace:actualContactFace,valid:true,reason:'已选择接触面积最大的合法安装位置；占格未被占用。'}
          }
        }
      }
      if (bestContact) return bestContact
      if (firstFailure) return firstFailure
      return { candidate,grid,valid:false,reason:sawAdjacent ? '候选格与现有方块相邻，但没有可用的 MountPoint 接触。' : '候选格没有与现有方块格面相邻。' }
    }
    if (blockCells(candidate).some((key) => occupied.has(key))) return { candidate,grid,valid:false,reason:'首块位置与已有占格重叠。' }
    return { candidate,grid,valid:true,reason:'空网格首块可放置。' }
  }

  const targetFace = faceLabelForGridNormal(target,normal)
  let contactFace = placementMountFace ?? defaultMountFace(activeCatalog)
  // A stator's default underside contact turns its shaft sideways when the
  // stator is attached to a vertical face. Prefer the matching side mount so
  // its Up axis stays vertical; Shift+R can still select another mount face.
  if (activeCatalog.type === 'MotorStator' && ['Left','Right','Forward','Backward'].includes(targetFace)
      && placementMountFaceAuto) contactFace = faceForDirection(normal.map((value) => -value) as Vec3) ?? oppositeMountFace(targetFace)
  const fallbackOrientation = { forward:blank.forward,up:blank.up }
  const fallback = candidateBesideTarget(blank,target,normal,fallbackOrientation,cell)
  if (!mountFacesFor(target).includes(targetFace)) return { candidate:fallback,grid,targetFace,contactFace,valid:false,reason:`目标方块的${MOUNT_FACE_LABEL[targetFace]}不是可用安装面。` }
  if (!contactFace || !mountPointsFor(blank).some((point) => point.face === contactFace && point.enabled)) return { candidate:fallback,grid,targetFace,valid:false,reason:`${activeCatalog.label}没有可用的对接面。` }
  const contactNormal = normal.map((value) => -value) as Vec3
  const orientations = orientationsForMountFace(blank,contactFace,contactNormal,placementRotationSteps)
  if (!orientations.length) return { candidate:fallback,grid,targetFace,contactFace,valid:false,reason:'无法把所选安装面朝向目标面。' }
  let firstFailure: PlacementResolution | undefined
  let bestContact: PlacementResolution | undefined, bestContactScore = 0
  for (const orientation of orientations) {
    for (const candidate of candidatePlacementsBesideTarget(blank,target,normal,orientation,cell)) {
      const actualContactFace = mountFaceFacing(candidate,contactNormal)
      if (!actualContactFace) { firstFailure ??= { candidate,grid,targetFace,contactFace,valid:false,reason:'旋转后没有可用 MountPoint 面朝向目标面。' }; continue }
      const contactScore=mountAreaOverlapScore(target,targetFace,candidate,actualContactFace,normal)
      if (contactScore<=1e-6) { firstFailure ??= { candidate,grid,targetFace,contactFace:actualContactFace,valid:false,reason:'两个 MountPoint 安装区域没有重叠。' }; continue }
      if (blockCells(candidate).some((key) => occupied.has(key))) { firstFailure ??= { candidate,grid,targetFace,contactFace,valid:false,reason:'吸附位置已被占用。' }; continue }
      if (contactScore>bestContactScore) {
        bestContactScore=contactScore
        bestContact={candidate,grid,targetFace,contactFace:actualContactFace,valid:true,reason:'已选择接触面积最大的合法安装位置；占格未被占用。'}
      }
    }
  }
  if (bestContact) return bestContact
  return firstFailure ?? { candidate:fallback,grid,targetFace,contactFace,valid:false,reason:'没有找到可用的接触朝向。' }
}
function updatePlacementReadout(result?: PlacementResolution) {
  const node = document.getElementById('placement-readout') as HTMLElement | null
  if (!node) return
  node.classList.remove('valid','invalid')
  if (placementMode) {
    if (!result) { node.textContent = `放置 ${activeCatalog.label} · 移到安装面查看候选`; node.title = ''; return }
    const candidate = result.candidate
    const coordinate = candidate ? `Grid (${candidate.min.join(', ')})` : 'Grid (—)'
    const orientation = candidate ? `F ${candidate.forward} / U ${candidate.up}` : '朝向 —'
    const target = result.targetFace ? `${result.contactFace ? MOUNT_FACE_LABEL[result.contactFace] : '对接面'} → ${MOUNT_FACE_LABEL[result.targetFace]}` : '首块 / 无目标面'
    const status = result.valid ? '有效' : '无效'
    node.textContent = `${coordinate} · ${orientation} · ${target} · ${status}：${result.reason}`
    node.title = result.reason; node.classList.add(result.valid ? 'valid' : 'invalid')
    return
  }
  const block = selectedBlock(), grid = selectedGridForBlock()
  node.classList.add('valid')
  if (block && grid) node.textContent = `${grid.name} · Grid (${block.min.join(', ')}) · F ${block.forward} / U ${block.up} · 尺寸 ${blockExtents(block).join('×')}`
  else { const current = currentGrid(); node.textContent = `${current.name} · ${current.size} · ${current.blocks.length} 方块` }
  node.title = ''
}
function refreshPlacementCandidate() {
  if (!placementMode) { viewport.setPlacementPreview(null,false); updatePlacementReadout(); return }
  if (!lastPlacementHover) { viewport.setPlacementPreview(null,false); updatePlacementReadout(); return }
  const result = resolvePlacementCandidate(lastPlacementHover.gridId,lastPlacementHover.blockId,lastPlacementHover.face,lastPlacementHover.cell)
  viewport.setPlacementPreview(result.candidate,result.valid,result.grid?.id)
  updatePlacementReadout(result)
}
function placeOnFace(gridId: string, targetBlockId: string | null, normal: Vec3, cell?: Vec3) {
  if (!placementMode) return
  const result = resolvePlacementCandidate(gridId,targetBlockId,normal,cell)
  viewport.setPlacementPreview(result.candidate,result.valid,result.grid?.id)
  updatePlacementReadout(result)
  if (!result.valid || !result.candidate || !result.grid) {
    toast(result.reason)
    return
  }
  const { grid } = result, candidate = result.candidate
  const added = createBlock(activeCatalog.type,activeCatalog.subtype,candidate.min,activeCatalog.dimensions)
  added.forward = candidate.forward; added.up = candidate.up
  const autoRotor = isRotorStator(added)
  commit(() => {
    grid.blocks.push(added); selectedBlockId = added.id; activeGridId = grid.id
    if (autoRotor) createRotorHeadForStator(grid,added)
    // The cursor still points at the cell that just became occupied. Clear
    // that stale hover so the successful drop does not immediately turn its
    // ghost red and look like the placement failed.
    lastPlacementHover = undefined
  }, autoRotor ? '已放置转子基座，并自动创建转子头网格与关节' : `已吸附放置 ${activeCatalog.label}`)
}
function deleteBlock(block = selectedBlock()) {
  if (!block) return
  commit(() => {
    for (const grid of project.grids) grid.blocks = grid.blocks.filter((b) => b.id !== block.id)
    project.joints = project.joints.filter((j) => j.baseBlockId !== block.id && j.topBlockId !== block.id)
    selectedBlockId = undefined
  }, '方块已删除')
}
function copyBlock(block = selectedBlock()) {
  const grid = selectedGridForBlock(); if (!block || !grid) return
  const next = [...block.min] as Vec3; next[0] += 1
  const candidate = { ...clone(block), min: next }
  const occupied = new Set(grid.blocks.filter((b) => b.id !== block.id).flatMap(blockCells))
  if (blockCells(candidate).some((key) => occupied.has(key))) return toast('复制位置已被占用。')
  commit(() => { const duplicate = { ...clone(block), id: `${Date.now()}${Math.floor(Math.random() * 1e5)}`, name: `${block.name} 副本`, min: next, nativeXml: undefined }; grid.blocks.push(duplicate); selectedBlockId = duplicate.id }, '已复制方块')
}
async function addGrid() {
  const result = await showForm('新建物理网格', [
    { name:'name', label:'网格名称', value:`网格 ${project.grids.length + 1}` },
    { name:'size', label:'网格尺寸', type:'select', value:'Large', options:[{value:'Large',label:'大型网格'},{value:'Small',label:'小型网格'}] },
  ], '创建网格')
  if (!result) return
  const name = result.name
  const size = result.size as Grid['size']
  commit(() => {
    const parentGrid = currentGrid()
    const grid: Grid = { id: crypto.randomUUID(), entityId: String(Date.now() + Math.floor(Math.random() * 10000)), name, size, position: [...parentGrid.position], quaternion: [...parentGrid.quaternion], blocks: [] }
    project.grids.push(grid)
    const component = project.components.find((c) => c.id === activeComponentId) ?? project.components[0]
    component.gridIds.push(grid.id); activeGridId = grid.id; selectedBlockId = undefined
  }, '已创建新网格')
}
async function addComponent() {
  const result = await showForm('新建组件', [{name:'name',label:'组件名称',value:`组件 ${project.components.length + 1}`}], '创建组件')
  if (!result) return
  const name = result.name
  commit(() => {
    const component: Component = { id: crypto.randomUUID(), name, parentId: activeComponentId, gridIds: [] }
    project.components.push(component); activeComponentId = component.id
  }, '已创建组件')
}
async function renameComponent(component: Component) {
  const result = await showForm('重命名组件', [{name:'name',label:'组件名称',value:component.name}])
  if (!result || result.name === component.name) return
  const name = result.name
  commit(() => { component.name = name }, '已重命名组件')
}
async function renameGrid(grid: Grid) {
  const result = await showForm('重命名网格', [{name:'name',label:'网格名称',value:grid.name}])
  if (!result || result.name === grid.name) return
  const name = result.name
  commit(() => { grid.name = name }, '已重命名网格')
}

async function addJoint() {
  const kind = await showForm('添加机械关节', [{name:'kind',label:'关节类型',type:'select',value:'rotor',options:[{value:'rotor',label:'转子'},{value:'hinge',label:'铰链'},{value:'piston',label:'活塞'}]}], '下一步')
  if (!kind) return
  const jointKind = kind.kind as Joint['kind']
  const availableBases = project.grids.flatMap((grid) => grid.blocks.filter((block) => {
    const matches = jointKind === 'piston' ? /pistonbase/i.test(block.type) : jointKind === 'hinge' ? /stator/i.test(block.type) && /hinge/i.test(block.subtype) : /stator/i.test(block.type) && !/hinge/i.test(block.subtype)
    return matches && !project.joints.some((joint) => joint.baseBlockId === block.id)
  }).map((block) => ({grid,block})))
  const availableTops = project.grids.flatMap((grid) => grid.blocks.filter((block) => {
    const matches = jointKind === 'piston' ? /pistontop/i.test(block.type) : jointKind === 'hinge' ? /hingehead/i.test(block.subtype) : /rotor/i.test(block.subtype) && !/hinge/i.test(block.subtype)
    return matches && !project.joints.some((joint) => joint.topBlockId === block.id)
  }).map((block) => ({grid,block})))
  if (!availableBases.length || !availableTops.length) return toast('工程里没有未连接且类型匹配的关节基座和顶件方块。')
  const baseOptions = availableBases.map(({grid,block}) => ({value:block.id,label:`${grid.name} / ${block.name} · ${block.subtype}`}))
  const topOptions = availableTops.map(({grid,block}) => ({value:block.id,label:`${grid.name} / ${block.name} · ${block.subtype}`}))
  const preferredBase = availableBases.find((x) => x.grid.id === activeGridId) ?? availableBases[0]
  const limits = jointKind === 'piston' ? ['0','1000'] : ['-90','90']
  const result = await showForm('设置关节连接', [
    {name:'baseBlockId',label:'基座方块',type:'select',value:preferredBase.block.id,options:baseOptions},
    {name:'topBlockId',label:'顶件方块（所在子网格）',type:'select',options:topOptions},
    {name:'name',label:'关节名称',value:jointKind === 'hinge' ? '铰链' : jointKind === 'piston' ? '活塞' : '转子'},
    {name:'min',label:jointKind === 'piston' ? '最小行程（mm）' : '最小角度（度）',type:'number',value:limits[0]},
    {name:'max',label:jointKind === 'piston' ? '最大行程（mm）' : '最大角度（度）',type:'number',value:limits[1]},
    ...(jointKind !== 'piston' ? [{name:'displacement',label:'转子头间距 / Rotor Displacement（m）',type:'number' as const,value:'0',step:'0.001'}] : []),
  ], '创建关节')
  if (!result) return
  const base = availableBases.find((x) => x.block.id === result.baseBlockId)!
  const target = availableTops.find((x) => x.block.id === result.topBlockId)!
  if (base.grid.id === target.grid.id) return toast('基座与顶件必须属于不同的物理网格。')
  const min = Number(result.min), max = Number(result.max)
  if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) return toast('关节限位无效：请确认最小值不大于最大值。')
  const displacement = jointKind === 'piston' ? 0 : Number(result.displacement)
  if (!Number.isFinite(displacement)) return toast('Rotor Displacement 需要是有限的米制数值。')
  const {grid:baseGrid,block:baseBlock} = base
  const {grid:top,block:topBlock} = target
  if (jointKind === 'rotor') {
    const [minDisplacement, maxDisplacement] = rotorDisplacementRange(baseBlock.subtype)
    if (displacement < minDisplacement || displacement > maxDisplacement) return toast(`原版 ${baseBlock.subtype} 的 Rotor Displacement 范围为 ${minDisplacement} 至 ${maxDisplacement} m。`)
  }
  commit(() => {
    const joint: Joint = {
      id: crypto.randomUUID(), name: result.name || (jointKind === 'hinge' ? '铰链' : jointKind === 'piston' ? '活塞' : '转子'), kind:jointKind,
      baseGridId: baseGrid.id, topGridId: top.id, baseBlockId: baseBlock.id, topBlockId: topBlock.id,
      axis: DIRECTIONS[baseBlock.up] ?? [0, 1, 0], pivot: jointPivot(baseGrid, baseBlock),
      min, max, angle: Math.max(min, Math.min(max, 0)), referenceAngle: 0, displacement, referenceDisplacement:displacement, fixed: Math.abs(max - min) < 1e-7,
    }
    project.joints.push(joint)
  }, '已添加运动学连接（原生物理连接未校验）')
}

async function capturePose(keyframe: boolean) {
  const name = keyframe ? `关键帧 ${project.poses.filter((pose) => pose.frame === frame).length + 1}` : `姿态 ${project.poses.length + 1}`
  const result = await showForm(keyframe ? '保存动画关键帧' : '保存当前姿态', [
    {name:'name',label:keyframe ? '关键帧名称' : '姿态名称',value:name},
    ...(keyframe ? [{name:'frame',label:'时间帧（0–120）',type:'number' as const,value:String(Math.round(frame)),min:'0',max:'120',step:'1'}] : []),
  ], keyframe ? '保存关键帧' : '保存姿态')
  if (!result) return
  const targetFrame = keyframe ? Number(result.frame) : frame
  if (keyframe && (!Number.isInteger(targetFrame) || targetFrame < 0 || targetFrame > 120)) return toast('关键帧需要位于 0 到 120 帧之间。')
  commit(() => {
    if (keyframe) project.poses = project.poses.filter((pose) => pose.frame !== targetFrame)
    project.poses.push({ name:result.name, frame:targetFrame, joints: Object.fromEntries(project.joints.map((j) => [j.id, j.angle])) })
    project.poses.sort((a, b) => a.frame - b.frame)
  }, keyframe ? '已保存动画关键帧' : '已保存姿态')
}
function applyPose(pose: Pose) {
  commit(() => {
    for (const joint of project.joints) if (pose.joints[joint.id] !== undefined) joint.angle = pose.joints[joint.id]
    frame = pose.frame
  }, `已应用姿态：${pose.name}`)
}
function anglesAtFrame(f: number) {
  const keys = [...project.poses].sort((a, b) => a.frame - b.frame)
  if (!keys.length) return Object.fromEntries(project.joints.map((j) => [j.id, j.angle]))
  if (f <= keys[0].frame) return { ...keys[0].joints }
  if (f >= keys[keys.length - 1].frame) return { ...keys[keys.length - 1].joints }
  let left = keys[0], right = keys[keys.length - 1]
  for (let i = 0; i < keys.length - 1; i++) if (f >= keys[i].frame && f <= keys[i + 1].frame) { left = keys[i]; right = keys[i + 1]; break }
  const t = left === right ? 0 : Math.max(0, Math.min(1, (f - left.frame) / (right.frame - left.frame)))
  return Object.fromEntries(project.joints.map((j) => {
    const a = left.joints[j.id] ?? j.angle, b = right.joints[j.id] ?? a
    return [j.id, a + (b - a) * t]
  }))
}
function setFrame(f: number) {
  frame = f
  const angles = anglesAtFrame(frame)
  for (const joint of project.joints) if (angles[joint.id] !== undefined) joint.angle = angles[joint.id]
  viewport.setAngles(angles); updateJointReadouts()
}
function updateJointReadouts() {
  for (const joint of project.joints) {
    const slider = Array.from(document.querySelectorAll<HTMLInputElement>('[data-joint]')).find((x) => x.dataset.joint === joint.id)
    const label = Array.from(document.querySelectorAll<HTMLElement>('[data-angle]')).find((x) => x.dataset.angle === joint.id)
    if (slider) slider.value = String(joint.angle)
    if (label) label.textContent = `${joint.angle.toFixed(1)}${joint.kind === 'piston' ? ' mm' : '°'}`
  }
}
function animate(now: number) {
  if (!playing) return
  const slider = $('frame-slider') as HTMLInputElement
  const f = Math.min(playEnd, playOrigin + (now - animationStart) / 1000 * 24)
  slider.value = String(f); setFrame(f)
  const newOverlaps = [...viewport.getCollisionPairIds()].filter((pair) => !playCollisionBaseline.has(pair))
  if (newOverlaps.length) {
    setFrame(lastSafeFrame); slider.value = String(lastSafeFrame)
    playing = false; $('play-animation').textContent = '▶ 预览'
    toast(`动画已在第 ${Math.floor(f)} 帧停下：占位模型出现新的相交候选。游戏实际碰撞仍需用真实模型确认。`, 5000)
    return
  }
  lastSafeFrame = f
  if (f >= playEnd) {
    playing = false; $('play-animation').textContent = '▶ 预览'; return
  }
  requestAnimationFrame(animate)
}
function stopAnimation() {
  if (!playing) return
  playing = false; $('play-animation').textContent = '▶ 预览'
}

function undo() {
  const prev = undoStack.pop(); if (!prev) return
  redoStack.push(clone(project)); project = prev; selectedBlockId = undefined; persistRecovery(); renderAll(false)
}
function redo() {
  const next = redoStack.pop(); if (!next) return
  undoStack.push(clone(project)); project = next; selectedBlockId = undefined; persistRecovery(); renderAll(false)
}

async function startNewProject() {
  const result = await showForm('新建设计工程', [{name:'name',label:'工程名称',value:'未命名设计'}], '开始设计', '开始后会替换当前编辑会话。请先使用“保存工程”保留需要的修改。')
  if (!result) return
  project = newProject(); project.name = result.name || '未命名设计'
  selectedBlockId = undefined; activeGridId = project.grids[0].id; activeComponentId = project.components[0].id
  undoStack = []; redoStack = []; frame = 0; playing = false
  persistRecovery(); renderAll(true); toast('已创建空白工程')
}

$('new-project').addEventListener('click', startNewProject)
$('catalog-search').addEventListener('input', (e) => { query = (e.target as HTMLInputElement).value; renderCatalog() })
async function applyLocalCatalog(files: LocalDefinition[], assets: Map<string, NativeAssetReader>, selectedRoot: string) {
  localGameAssets = assets
  const discovered = new Map<string, CatalogItem>()
  const discoveredSkins = new Set<string>()
  const direct = (parent: Element, tag: string) => Array.from(parent.children).find((node) => node.localName === tag) ?? null
  try {
    for (const file of files) {
      const doc = new DOMParser().parseFromString(await file.text(), 'application/xml')
      for (const assetModifier of Array.from(doc.getElementsByTagName('AssetModifier'))) {
        const id = direct(assetModifier, 'Id')
        const subtype = id?.getAttribute('Subtype') ?? direct(id ?? assetModifier, 'SubtypeId')?.textContent?.trim() ?? ''
        if (subtype) discoveredSkins.add(subtype)
      }
      for (const definition of Array.from(doc.getElementsByTagName('Definition'))) {
        const id = direct(definition, 'Id')
        if (!id) continue
        const type = (id.getAttribute('Type') ?? direct(id, 'TypeId')?.textContent?.trim() ?? '').replace(/^MyObjectBuilder_/, '')
        const subtype = id.getAttribute('Subtype') ?? direct(id, 'SubtypeId')?.textContent?.trim() ?? direct(definition, 'SubtypeName')?.textContent?.trim() ?? ''
        if (!type || !subtype) continue
        const sizeValue = direct(definition, 'CubeSize')?.textContent?.trim().toLowerCase()
          ?? direct(definition, 'GridSize')?.textContent?.trim().toLowerCase()
          ?? ''
        if (sizeValue !== 'small' && sizeValue !== 'large') continue
        const size = sizeValue === 'small' ? 'Small' : 'Large'
        const display = direct(definition, 'DisplayName')?.textContent?.trim() ?? ''
        const sizeNode = direct(definition, 'Size')
        const dimensions = sizeNode ? ['x','y','z'].map((axis) => Number(sizeNode.getAttribute(axis) ?? '1')) as Vec3 : undefined
        if (dimensions?.some((n) => !Number.isInteger(n) || n < 1)) continue
        const modelPath = direct(definition,'Model')?.textContent?.trim().replaceAll('\\','/') || undefined
        const modelOffsetNode = direct(definition,'ModelOffset')
        const modelOffset = modelOffsetNode ? ['x','y','z'].map((axis) => Number(modelOffsetNode.getAttribute(axis) ?? '0')) as Vec3 : undefined
        if (modelOffset?.some((n) => !Number.isFinite(n))) continue
        const cubeDefinition = direct(definition,'CubeDefinition')
        const sides = cubeDefinition ? direct(cubeDefinition,'Sides') : null
        const sideModels = sides ? Array.from(sides.children).filter((node) => node.localName === 'Side').map((node) => node.getAttribute('Model')?.replaceAll('\\','/').trim() ?? '') : undefined
        // SBC uses the grid rotation-hint convention: Front is -Z (Forward),
        // Back is +Z (Backward), matching the block orientation fields above.
        const faceNames: Record<string, MountFace> = { Top:'Up', Bottom:'Down', Front:'Forward', Back:'Backward', Left:'Left', Right:'Right' }
        const mountNode = direct(definition, 'MountPoints')
        const listedPoints = mountNode ? Array.from(mountNode.children).filter((node) => node.localName === 'MountPoint')
          .map((node): MountPoint | undefined => {
            const face = faceNames[node.getAttribute('Side') ?? '']
            if (!face) return undefined
            const number = (name: string, fallback: number) => Number(node.getAttribute(name) ?? fallback)
            return { face, start:[number('StartX',0),number('StartY',0)] as [number,number], end:[number('EndX',1),number('EndY',1)] as [number,number], enabled:node.getAttribute('Enabled')?.toLowerCase() !== 'false', isDefault:node.getAttribute('Default')?.toLowerCase() === 'true', propertiesMask:number('PropertiesMask',0), exclusionMask:number('ExclusionMask',0) }
          }).filter((point): point is MountPoint => Boolean(point)) : undefined
        const listedFaces = listedPoints?.map((point) => point.face)
        const topology = direct(definition, 'BlockTopology')?.textContent?.trim()
        const mountFaces = listedFaces?.length ? [...new Set(listedFaces)] : topology === 'Cube' ? ['Forward','Backward','Left','Right','Up','Down'] as MountFace[] : undefined
        const key = `${type}/${subtype}/${size}`
        discovered.set(key, { label: display && !display.startsWith('DisplayName_') ? display : subtype, type, subtype, size, dimensions, mountFaces, mountPoints:listedPoints?.length ? listedPoints : undefined, modelPath, modelOffset, sideModels:sideModels?.length ? sideModels : undefined })
      }
    }
    const merged = new Map<string, CatalogItem>()
    for (const item of [...STARTER_CATALOG, ...discovered.values()]) merged.set(`${item.type}/${item.subtype}/${item.size}`, item)
    catalog = [...merged.values()].sort((a, b) => a.label.localeCompare(b.label))
    localGameSkins = [...discoveredSkins].sort((a,b) => a.localeCompare(b))
    const definitions = new Map<string, CatalogItem>([...discovered.values()].map((item) => [`${item.type}/${item.subtype}/${item.size}`, item]))
    let sized = 0
    for (const grid of project.grids) for (const block of grid.blocks) {
      const definition = definitions.get(`${block.type}/${block.subtype}/${grid.size}`)
      if (definition?.dimensions) { block.dimensions = [...definition.dimensions]; sized++ }
    }
    for (const joint of project.joints) {
      const baseGrid = project.grids.find((g) => g.id === joint.baseGridId)
      const baseBlock = baseGrid?.blocks.find((b) => b.id === joint.baseBlockId)
      if (!baseGrid || !baseBlock) continue
      joint.axis = DIRECTIONS[baseBlock.up] ?? [0,1,0]
      joint.pivot = jointPivot(baseGrid, baseBlock)
    }
    $('asset-library-title').textContent = files.length ? '已选择本机游戏文件' : '本机资源未识别'
    $('asset-library-status').textContent = files.length
      ? `${selectedRoot} · ${files.length} 个定义、${localGameAssets.size} 个 MWM/DDS；原版模型和贴图按需加载 · ${viewport.getNativeTextureStatus()}`
      : '未在所选目录找到 SBC/XML 定义文件；请选择 Space Engineers 的 Content 目录'
    renderAll(false)
    toast(`载入 ${discovered.size} 个方块定义、${localGameSkins.length} 个皮肤 ID，并在当前会话引用 ${localGameAssets.size} 个本机 MWM/DDS 文件；${sized} 个现有方块已匹配尺寸。`, 5000)
  } catch (error) { throw error instanceof Error ? error : new Error('本机方块目录读取失败') }
}

let connectingContent = false
async function connectLocalContent(root?: string) {
  if (connectingContent) return
  connectingContent = true
  const button = $('load-game-catalog') as HTMLButtonElement
  button.disabled = true
  $('asset-library-title').textContent = '正在读取本机资源'
  try {
    const content = await openLocalContent(root)
    ;($('content-path') as HTMLInputElement).value = content.root
    await applyLocalCatalog(content.documents,content.assets,content.root)
  } catch (error) {
    $('asset-library-title').textContent = '本机资源连接失败'
    $('asset-library-status').textContent = error instanceof Error ? error.message : '本机资源读取失败。'
    if (root !== undefined) toast($('asset-library-status').textContent ?? '连接失败')
  } finally { connectingContent = false; button.disabled = false }
}
$('load-game-catalog').addEventListener('click', () => {
  const root = ($('content-path') as HTMLInputElement).value.trim()
  if (root) void connectLocalContent(root)
  else toast('请输入 Space Engineers Content 的绝对路径。')
})
$('add-grid').addEventListener('click', addGrid)
$('add-component').addEventListener('click', addComponent)
$('undo').addEventListener('click', undo); $('redo').addEventListener('click', redo)
$('copy-block').addEventListener('click', () => copyBlock()); $('rotate-block').addEventListener('click', () => rotatePlacement()); $('placement-face').addEventListener('click', () => cyclePlacementMountFace()); $('delete-block').addEventListener('click', () => deleteBlock())
for (const [id,axis] of [['rotate-x','x'],['rotate-y','y'],['rotate-z','z']] as const) {
  const button = document.getElementById(id)
  button?.addEventListener('click', () => rotatePlacementAxis(axis,1))
}
$('fit-view').addEventListener('click', () => viewport.fit())
const cancelPlacement = document.getElementById('cancel-placement')
cancelPlacement?.addEventListener('click', () => { placementMode = false; placementMountFace = undefined; placementRotationSteps = 0; placementAxisFrame = identityPlacementFrame(); lastPlacementHover = undefined; viewport.setPlacementMode(false); viewport.setPlacementPreview(null,false); renderAll(false) })
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && placementMode) { placementMode = false; placementMountFace = undefined; placementRotationSteps = 0; placementAxisFrame = identityPlacementFrame(); lastPlacementHover = undefined; viewport.setPlacementMode(false); viewport.setPlacementPreview(null,false); renderAll(false) }
})
document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('[data-view]').forEach((x) => x.classList.remove('active')); b.classList.add('active')
  viewport.setView(b.dataset.view as 'iso' | 'front' | 'side' | 'top')
}))
$('add-joint').addEventListener('click', addJoint)
$('capture-pose').addEventListener('click', () => capturePose(false)); $('capture-key').addEventListener('click', () => capturePose(true))
$('frame-slider').addEventListener('pointerdown', stopAnimation)
$('frame-slider').addEventListener('input', (e) => { stopAnimation(); setFrame(Number((e.target as HTMLInputElement).value)) })
$('play-animation').addEventListener('click', () => {
  if (playing) return stopAnimation()
  const keys = [...project.poses].sort((a, b) => a.frame - b.frame)
  if (keys.length < 2) return toast('至少保存两个关键帧才能预览动画。')
  playing = true; $('play-animation').textContent = 'Ⅱ 暂停'
  const last = keys[keys.length - 1]
  playOrigin = frame < keys[0].frame || frame >= last.frame ? keys[0].frame : frame
  playEnd = last.frame; lastSafeFrame = playOrigin; playCollisionBaseline = viewport.getCollisionPairIds()
  animationStart = performance.now(); requestAnimationFrame(animate)
})
$('project-name').addEventListener('change', () => commit(() => { project.name = ($('project-name') as HTMLInputElement).value.trim() || '未命名设计' }))
$('save-project').addEventListener('click', () => saveDownload(`${safeFilename(project.name)}.sede.json`, JSON.stringify(project, null, 2), 'application/json'))
$('open-project').addEventListener('click', () => $('file-project').click())
$('import-blueprint').addEventListener('click', () => $('file-blueprint').click())
$('file-project').addEventListener('change', async (e) => {
  const file = (e.target as HTMLInputElement).files?.[0]; if (!file) return
  try {
    const data = decodeProject(JSON.parse(await file.text()))
    project = data; selectedBlockId = undefined; activeGridId = data.grids[0]?.id; activeComponentId = data.components[0]?.id
    undoStack = []; redoStack = []; frame = 0; renderAll(true); toast('工程已打开')
  } catch (error) { toast(error instanceof Error ? error.message : '工程文件读取失败') }
  ;(e.target as HTMLInputElement).value = ''
})
$('file-blueprint').addEventListener('change', async (e) => {
  const file = (e.target as HTMLInputElement).files?.[0]; if (!file) return
  try {
    project = importBlueprint(await file.text(), file.name); selectedBlockId = undefined
    activeGridId = project.grids[0]?.id; activeComponentId = project.components[0]?.id
    undoStack = []; redoStack = []; frame = 0; renderAll(true); toast(`蓝图已导入：${project.grids.length} 网格 / ${project.joints.length} 关节`)
  } catch (error) { toast(error instanceof Error ? error.message : '蓝图导入失败') }
  ;(e.target as HTMLInputElement).value = ''
})
$('export-blueprint').addEventListener('click', () => {
  try {
    const xml = exportBlueprint(project)
    saveDownload(`${safeFilename(project.name)}.sbc`, xml, 'application/xml')
    toast('已导出 .sbc。请先核对安装面与关节连接，再用于游戏。', 5000)
  } catch (error) { toast(error instanceof Error ? error.message : '蓝图导出失败') }
})
$('show-validation').addEventListener('click', () => {
  const modal = el('div', 'modal-backdrop'); const panel = el('div', 'modal')
  panel.innerHTML = `<button class="btn quiet close">关闭</button><span class="eyebrow">VALIDATION SCOPE</span><h2>当前工程的校验范围</h2><p><b>已实现：</b>本地 XML 解析、已知网格和方块编辑、原 XML 未知字段保留、同网格 MountPoint 安装区域重叠与基本掩码检查、多网格关节树运动学、姿态与关键帧插值。</p><p><b>未实现：</b>游戏 MWM 模型材质、所有方块定义的精确体积/碰撞网格、自动关节 dummy frame 解析、碰撞窄相位和游戏保存重载验证。关节两侧的原生连接结果仍需游戏确认。</p><p>固定转子或铰链姿态应设置相等限位、目标速度为零，RotorLock 保持关闭。SEDE 当前不会启动游戏。</p>`
  modal.append(panel); document.body.append(modal); panel.querySelector('button')!.addEventListener('click', () => modal.remove()); modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove() })
})
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLElement && e.target.closest('input,textarea,select,[contenteditable="true"]')) return
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo() }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo() }
  else if (placementMode && e.key === 'Home') { e.preventDefault(); rotatePlacementAxis('x',1) }
  else if (placementMode && e.key === 'End') { e.preventDefault(); rotatePlacementAxis('x',-1) }
  else if (placementMode && e.key === 'PageUp') { e.preventDefault(); rotatePlacementAxis('y',1) }
  else if (placementMode && e.key === 'PageDown') { e.preventDefault(); rotatePlacementAxis('y',-1) }
  else if (placementMode && e.key === 'Insert') { e.preventDefault(); rotatePlacementAxis('z',1) }
  else if (placementMode && e.key === 'Delete') { e.preventDefault(); rotatePlacementAxis('z',-1) }
  else if (e.key === 'Delete' && selectedBlock()) deleteBlock()
  else if (e.key.toLowerCase() === 'r' && placementMode) { e.preventDefault(); e.shiftKey ? cyclePlacementMountFace() : rotatePlacement() }
})

try {
  const recovery = localStorage.getItem('sede.recovery')
  if (recovery) {
    project = decodeProject(JSON.parse(recovery))
  }
} catch { /* start with an empty project */ }
activeGridId = project.grids[0]?.id ?? ''
activeComponentId = project.components[0]?.id ?? ''
renderAll(true)
void connectLocalContent()
