import {registerLabels} from './ui/i18n.ts'
import {indexGridPairs} from './grid-pairs.ts'
import {sectionPanel} from './section-panel.ts'
import {detachInstances,publishShape,arrayParts,syncLinks,weld,fitKit} from './core/kits.ts'
import {library,saveKit} from './kit-library.ts'
import {extractPart,insertPart} from './core/module-file.ts'
import {installPerf,timed} from './perf'
import {readSpecs,finishSpecs,spaceReport} from './flight.ts'
import {openTransform,cancelTransform} from './transformDock.ts'
import { defined, travelControl, captureChannels, applyChannels } from './kinematics/channels.ts'
import { solvePose, workspaceFromWorld } from './kinematics/pose.ts'
import { decodeProject, DIRECTIONS } from './core/document.ts'
import { parseNativeDummies, normalizeNativeMwmPath } from './native-mwm.ts'
import './dock.ts'
import {updateCollisionNotice} from './ui/collisionNotice.ts'
import {installTreeFilter} from './ui/treeFilter.ts'
import { thumbnail } from './thumb.ts'
import { blockLabel } from './catalog-search.ts'
import './style.css'
import {paintPanel} from './paint-panel.ts'
import {dragProjection,dragCells,planFill,cellIndex} from './core/drag-grid.ts'
import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import { rotorBias, createBlock, exportBlueprint, importBlueprint } from './blueprint.ts'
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
function jointPivot(grid: Grid, block: Block, wheel?:Block): Vec3 {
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
  if(block.type==='MotorSuspension'){
    const def=catalogById.get([block.type,block.subtype,grid.size].join('/'))
    // Mate electric_motor to the wheel dummy, including both model origins.
    const hub=wheel&&catalogById.get([wheel.type,wheel.subtype,grid.size].join('/'))
    const standard=/^SmallSuspension3x3(mirrored)?$/i.test(block.subtype)
    const hubY=hub?.motorAnchor?.[1]??(standard?-.34791252:0)
    const motorY=def?.motorAnchor?.[1]??(standard ? .52695078:undefined)
    if(motorY!==undefined && (hub?.motorAnchor || standard)){
      const distance=motorY+(def?.modelOffset?.[1]??0)-hubY-(hub?.modelOffset?.[1]??0)
      return center.map((v,i)=>v+up[i]*distance) as Vec3
    }
    const anchor=def?.motorAnchor??[0,(block.dimensions?.[1]??1)*unit/2,0]
    const f=DIRECTIONS[block.forward],r=cross(f,up)
    const [x,y,z]=anchor.map((v,i)=>v+(def?.modelOffset?.[i]??0))
    return center.map((v,i)=>v+r[i]*x+up[i]*y-f[i]*z) as Vec3
  }
  return center.map((value, i) => value + up[i] * (modelOffsetY + dummyY)) as Vec3
}
function rotorDisplacementRange(subtype: string): [number, number] {
  if (subtype === 'SmallAdvancedStator') return [-0.02,0.11]
  if (subtype === 'LargeStator' || subtype==='LargeAdvancedStator') return [-0.4, 0.2]
  if (subtype === 'SmallStator' || subtype==='SmallAdvancedStatorSmall') return [-0.11, 0.11]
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
  return [...new Set(mountPointsFor(block).filter((point) => point.enabled).map((point) => point.face))]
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
  const item = 'label' in value ? value : mountIndex.get(value.type+'/'+value.subtype)
  if (item?.mountPoints) return item.mountPoints.filter((point) => point.enabled)
  const faces = item?.mountFaces ?? ('type' in value && value.type === 'CubeBlock' ? ['Forward','Backward','Left','Right','Up','Down'] as MountFace[] : [])
  const dimensions = ('dimensions' in value && value.dimensions) ? value.dimensions : item?.dimensions ?? [1,1,1]
  return faces.map((face) => fullMountPoint(face, dimensions))
}
function defaultMountFace(item: CatalogItem): MountFace | undefined {
  // A plain cube has no meaningful preferred attachment face. Treat its
  // bottom as the default contact face so placing on top preserves the usual
  // Forward=-Z / Up=+Y block frame instead of arbitrarily turning it sideways.
  if (item.type === 'CubeBlock' && mountPointsFor(item).some(p=>p.face==='Down')) return 'Down'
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
    const sizes = grid.blocks.map(blockExtents)
    // Include the upper boundary so touching boxes always share a bucket.
    const buckets = new Map<string, number[]>(), large: number[] = []
    const keys = grid.blocks.map((block,i) => {
      const keys: string[] = []
      const [x,y,z] = block.min
      const [dx,dy,dz] = sizes[i]
      if ((dx+1)*(dy+1)*(dz+1)>1024) { large.push(i); return keys }
      for(let u=x;u<=x+dx;u++) for(let v=y;v<=y+dy;v++) for(let w=z;w<=z+dz;w++){
        const key = u+','+v+','+w
        keys.push(key)
        const list = buckets.get(key)
        if(list) list.push(i)
        else buckets.set(key,[i])
      }
      return keys
    })
    for (let i=0;i<grid.blocks.length;i++) {
      const candidates = new Set(large)
      if (!keys[i].length) for(let j=i+1;j<grid.blocks.length;j++) candidates.add(j)
      for(const key of keys[i]) for(const j of buckets.get(key)!) if(j>i) candidates.add(j)
      for(const j of [...candidates].sort((a,b)=>a-b)){
      if(j<=i)continue
      const a = grid.blocks[i], b = grid.blocks[j], ea = sizes[i], eb = sizes[j]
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
    }
    const root = project.joints.find((j) => j.baseGridId === grid.id)?.baseBlockId
      ?? project.joints.find((j) => j.topGridId === grid.id)?.topBlockId
      ?? grid.blocks[0].id
    const seen = new Set<string>(), queue = [root]
    for(let k=0;k<queue.length;k++) { const id = queue[k]; if (seen.has(id)) continue; seen.add(id); queue.push(...(neighbors.get(id) ?? [])) }
    disconnectedBlocks.push(...grid.blocks.filter((block) => !seen.has(block.id)))
  }
  return { disconnectedBlocks, blockedContacts }
}
function kinematicWarningCount() { return solvePose(project).issues.length }
const sessionStore = new URLSearchParams(location.search).has('sandbox') ? sessionStorage : localStorage
let project = newProject()
let selectedBlockId: string | undefined
let highlightGrid = false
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
viewport.onPoseIssue = message => {
  const warning = $('pose-warning')
  warning.textContent = message
  warning.hidden = !message
  warning.title = message
}
viewport.setOnSelect((id) => {
  clearParts()
  const selectionOnly = !placementMode
  selectedBlockId = id ?? undefined
  const grid = selectedGridForBlock()
  highlightGrid = !!grid
  if (grid) {activeGridId = grid.id;activeComponentId=project.components.find(c=>c.blockIds?.includes(id!))?.id??owner(grid.id).id}
  placementMode = false; placementMountFace = undefined; placementRotationSteps = 0; placementAxisFrame = identityPlacementFrame(); lastPlacementHover = undefined; viewport.setPlacementMode(false)
  renderAll(false, selectionOnly)
  if(selectionOnly)syncTerminal()
})
viewport.setOnPlace((gridId, blockId, face, cell) => timed('place',()=>placeOnFace(gridId, blockId, face, cell)))
viewport.setOnPlacementHover((gridId, blockId, face, cell) => {
  if(dragBuild)return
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
  status.textContent = `干涉候选：${pairs} 对${pairs ? ` · ${pairDetails.join('；') || '请检查当前姿态'}` : ' · 未发现明显相交'}。原版形状 ${viewport.nativeCount} 块，估算 ${blockById.size-viewport.nativeCount} 块。`
  status.title = pairDetails.join('\n')
  status.classList.toggle('collision-warning', pairs > 0)
  updateCollisionNotice(pairs,status.textContent)
})
const projectionToggle = document.getElementById('toggle-projection') as HTMLButtonElement | null
projectionToggle?.addEventListener('click', () => {
  const enabled = projectionToggle.getAttribute('aria-checked') !== 'true'
  viewport.setParallelProjection(enabled)
  projectionToggle.setAttribute('aria-checked', String(enabled))
})
const displayPanel=$('display-panel')
const displayButton=$('display-button')
displayPanel.addEventListener('beforetoggle',event=>{
  if((event as ToggleEvent).newState!=='open')return
  const r=displayButton.getBoundingClientRect()
  displayPanel.style.left=Math.max(6,Math.min(r.left,innerWidth-224))+'px'
  displayPanel.style.top=(r.bottom+6)+'px'
})
function displaySwitch(id:string,key:string,label:string,initial:boolean,apply:(on:boolean)=>void){
  const b=el('button','projection-switch')
  b.id=id
  b.setAttribute('role','switch')
  b.append(el('span','',label),el('i'))
  function update(on:boolean){
    b.setAttribute('aria-checked',String(on))
    apply(on)
  }
  let on=initial
  try{const saved=sessionStore.getItem('sede.'+key);if(saved!==null)on=saved==='on'}catch{}
  update(on)
  b.onclick=()=>{
    on=!on;update(on)
    try{sessionStore.setItem('sede.'+key,on?'on':'off')}catch{}
  }
  displayPanel.append(b)
  return b
}
const noModels=new Map<string,NativeAssetReader>()
let lowDetail=false,displayReady=false
const quality=el('div','quality-options model-levels')
quality.setAttribute('role','group')
quality.setAttribute('aria-label','模型精度')
const section=sectionPanel(displayPanel,currentGrid,()=>workspaceGrid(project),blockExtents,()=>{
  stopAnimation()
  clearParts()
  lastPlacementHover=undefined
  viewport.setPlacementPreview(null,false)
  viewport.showMirrorGhosts()
  renderAll(false)
},finish=>viewport.setSectionFinish(finish))
displayPanel.append(el('div','display-heading','模型精度'),quality)
const qualityHint=el('div','quality-hint')
displayPanel.append(qualityHint)
const modes=[
  ['low','低模','离线简化形体 · 装甲保留优化轮廓'],
  ['lod3','LOD 3','最简原版模型 · 缺档时优先使用 LOD 2'],
  ['balanced','LOD 2','原版中等细节 · 简化材质'],
  ['lod1','LOD 1','原版精细模型 · 简化材质'],
  ['full','LOD 0','原版完整模型与高清材质'],
  ['auto','自动','远景合批 · 拉近或选中提升细节']
] as const
function changeQuality(mode:string){
  if(!modes.some(m=>m[0]===mode))mode='auto'
  viewport.fixedLod=mode==='lod3'?3:mode==='balanced'?2:mode==='lod1'?1:undefined
  qualityHint.textContent=modes.find(m=>m[0]===mode)?.[2]??''
  lowDetail=mode==='low'
  viewport.lowDetail=lowDetail
  viewport.adaptive=mode==='auto'
  viewport.balanced=viewport.fixedLod!==undefined||viewport.adaptive
  for(const b of quality.children)b.setAttribute('aria-pressed',String(b.id===mode+'-detail'))
  if(!displayReady)return
  try{sessionStore.setItem('sede.modelQuality',mode)}catch{}
  renderAll(false)
  if(!lowDetail&&!localGameAssets.size&&!connectingContent)void connectLocalContent()
}
for(const [mode,name,description] of modes){
  const b=el('button','',name)
  b.id=mode+'-detail';b.title=description
  b.onclick=()=>{if(b.getAttribute('aria-pressed')!=='true')changeQuality(mode)}
  quality.append(b)
}
changeQuality(sessionStore.getItem('sede.modelQuality')??(sessionStore.getItem('sede.lowDetail')==='on'?'low':'auto'))
displayPanel.append(el('div','display-heading','显示风格'))
const looks=el('div','quality-options')
displayPanel.append(looks)
function look(mode:string){
  viewport.surfaceStyle=mode
  for(const b of looks.children)b.setAttribute('aria-pressed',String(b.id==='look-'+mode))
  if(displayReady)renderAll(false)
}
for(const [mode,name] of [['textured','原色'],['shaded','着色'],['clay','白模'],['line','线稿']]){
  const b=el('button','',name)
  b.id='look-'+mode
  b.onclick=()=>{look(mode);sessionStore.setItem('sede.look',mode)}
  looks.append(b)
}
look(sessionStore.getItem('sede.look')??'textured')
displaySwitch('show-seams','seams','方块接缝',false,on=>{viewport.seams=on;if(displayReady)renderAll(false)})
displaySwitch('show-wire','wire','三角线框',false,on=>{viewport.wire=on;if(displayReady)renderAll(false)})
displaySwitch('use-occlusion','occlusion','动态遮挡剔除',true,on=>{viewport.occlusion=on;if(displayReady)renderAll(false)})
displayPanel.append(el('div','display-heading','建模辅助'))
const groundToggle=displaySwitch('ground-toggle','ground','背景网格',true,v=>viewport.showGround(v))
displaySwitch('world-axes','worldAxes','世界坐标轴与原点',true,v=>viewport.showWorldAxes(v))
displaySwitch('local-axes','localAxes','方块与虚影坐标轴',true,v=>viewport.showLocalAxes(v))
displayPanel.append(el('div','display-heading','干涉检查'))
displaySwitch('collision-warnings','warnings','碰撞警告',true,v=>viewport.setCollisionWarningsVisible(v))
displaySwitch('toggle-collision','envelope','碰撞包络',false,v=>viewport.setCollisionEnvelopeVisible(v))
displayPanel.addEventListener('keydown',e=>e.stopPropagation())
function toast(message: string, duration = 2600) {
  const node = $('toast')
  node.textContent = message; node.classList.add('show')
  window.clearTimeout(lastToast)
  lastToast = window.setTimeout(() => node.classList.remove('show'), duration)
}
function markChange(saveBefore=true) {
  undoStack.push(clone(project)); if (undoStack.length > 80) undoStack.shift()
  redoStack = []
  if(!saveBefore)return
  try {
    const payload = JSON.stringify(project)
    if (payload.length < 3_500_000) sessionStore.setItem('sede.recovery', payload)
  } catch { /* Local recovery is best-effort; project files remain the durable save. */ }
}
function commit(fn: () => void, message?: string, append=false) {
  // Edits must not discard the user's current camera orientation or zoom.
  // The explicit Fit button remains the only routine action that reframes.
  timed('edit',()=>{
    timed('history',()=>markChange(false))
    timed('mutation',fn)
    syncLinks(project,undoStack.at(-1)!)
    timed('parts',()=>reconcileParts(project))
    timed('recovery',persistRecovery)
    timed('refresh',()=>renderAll(false,false,append))
  })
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
function saveDownload(filename: string, data: string | Blob, mime: string) {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: mime }))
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
    panel.onkeydown=e=>{
      if(!e.isComposing&&e.key==='Escape'){
        e.preventDefault();e.stopPropagation();finish(null)
      }
    }
    backdrop.addEventListener('click', (event) => { if (event.target === backdrop) finish(null) })
    panel.addEventListener('submit', (event) => {
      event.preventDefault()
      if (!panel.reportValidity()) return
      finish(Object.fromEntries([...controls].map(([name, control]) => [name, control.value.trim()])))
    })
    queueMicrotask(() => controls.values().next().value?.focus())
  })
}

const libraryKey = (it: CatalogItem) => [it.type,it.subtype,it.size].join('/')
function savedKeys(key:string):string[] {
  try {
    const values:unknown = JSON.parse(sessionStore.getItem(key) || '[]')
    return Array.isArray(values) ? values.filter(x=>typeof x==='string') : []
  } catch { return [] }
}
function saveKeys(key:string, values:string[]) {
  try { sessionStore.setItem(key,JSON.stringify(values)) } catch { toast('浏览器未能保存方块偏好') }
}
const favorites = new Set(savedKeys('sede.favorites'))
let recent = savedKeys('sede.recent')
const dlcDialog=$('dlc-dialog') as HTMLDialogElement
const enabledPacks=new Set(savedKeys('sede.packs'))
let packs:string[]=[]
let mountIndex=new Map<string,CatalogItem>()
let forGrid=indexGridPairs([])
let catalogById=new Map<string,CatalogItem>()
const allowedItem=(item:CatalogItem)=>!item.dlcs?.some(id=>!enabledPacks.has(id))
const packName=(id:string)=>gameLabels['DisplayName_DLC_'+id]||id
function badge(id:string){
  const folder=id.replace(/^DecorativeBlocks/,'Decorative').toLowerCase()
  const reader=localGameAssets.get('textures/gui/dlcs/'+folder+'/badge.dds')
  const holder=el('span','pack-icon','DLC')
  holder.title=packName(id)
  if(reader){
    const icon=document.createElement('img')
    icon.alt=''
    icon.onload=()=>holder.replaceChildren(icon)
    thumbnail(reader,icon)
  }
  return holder
}
function syncPacks(){
  packs=[...new Set(catalog.flatMap(it=>it.dlcs??[]))].sort((a,b)=>packName(a).localeCompare(packName(b),'zh'))
  $('dlc-open').textContent='DLC '+packs.filter(id=>enabledPacks.has(id)).length+'/'+packs.length
  if(!allowedItem(activeCatalog)){
    activeCatalog=catalog.find(i=>i.size===activeCatalog.size && /BlockArmorBlock$/.test(i.subtype) && allowedItem(i))??STARTER_CATALOG[0]
    placementMode=false
    lastPlacementHover=undefined
    viewport.setPlacementMode(false)
    viewport.setPlacementPreview(null,false)
  }
}
$('dlc-open').onclick=()=>{
  if(!packs.length)return toast('尚未读取到 DLC，请先连接本机 Content 目录。')
  const list=$('dlc-list')
  list.replaceChildren()
  const controls=packs.map(id=>{
    const row=el('label','pack-row')
    const input=document.createElement('input')
    input.type='checkbox'
    input.value=id
    input.checked=enabledPacks.has(id)
    const text=el('span','',packName(id))
    if(text.textContent!==id)text.append(el('small','',id))
    row.append(input,badge(id),text)
    list.append(row)
    return input
  })
  const count=()=>{$('dlc-total').textContent='已选 '+controls.filter(c=>c.checked).length+' / '+controls.length}
  list.onchange=count
  count()
  $('dlc-all').onclick=()=>{controls.forEach(c=>c.checked=true);count()}
  $('dlc-none').onclick=()=>{controls.forEach(c=>c.checked=false);count()}
  $('dlc-cancel').onclick=()=>dlcDialog.close()
  $('dlc-apply').onclick=()=>{
    for(const c of controls) if(c.checked)enabledPacks.add(c.value);else enabledPacks.delete(c.value)
    saveKeys('sede.packs',[...enabledPacks])
    dlcDialog.close()
    syncPacks()
    buildGroups()
    renderAll(false)
  }
  dlcDialog.showModal()
}
let variants=new Map<string,string[]>()
function cycleBuildItem(item:CatalogItem){
  if(!placementMode)return chooseBuildItem(item)
  activeCatalog=item
  if(placementMountFaceAuto || !placementMountFace || !item.mountFaces?.includes(placementMountFace)){
    placementMountFace=defaultMountFace(item)
    placementMountFaceAuto=true
  }
  renderAll(false,true)
  refreshPlacementCandidate()
}
let categories: Array<{name:string;ids:string[]}> = []
let gameLabels:Record<string,string> = {}
let groups = new Map<string,CatalogItem[]>()
function buildGroups() {
  const byKey = new Map(catalog.map(it=>[libraryKey(it),it]))
  catalogById=byKey
  forGrid=indexGridPairs(catalog)
  mountIndex=new Map(catalog.map(b=>[b.type+'/'+b.subtype,b]))
  const common = STARTER_CATALOG.map(it=>byKey.get(libraryKey(it)) ?? it)
  const prioritized = [...new Set([...common, ...catalog])]
  groups = new Map([
    ['全部方块',catalog], ['常用',common],
    ['装甲',prioritized.filter(it=>/armor/i.test(it.subtype))],
    ['机械',prioritized.filter(it=>/Motor|Piston|Suspension|Wheel|LandingGear|MergeBlock|ShipConnector/i.test(it.type))],
  ])
  const matched = new Set<CatalogItem>()
  for (const cat of categories) {
    const ids = new Set(cat.ids)
    const items = prioritized.filter(it=>ids.has(it.type+'/'+it.subtype))
    if (items.length) {
      const title='原版 · '+cat.name
      groups.set(title,[...new Set([...(groups.get(title)??[]),...items])])
      items.forEach(it=>matched.add(it))
    }
  }
  if (matched.size) groups.set('其他方块',catalog.filter(it=>!matched.has(it)))
}
buildGroups()
function chooseBuildItem(item:CatalogItem){
  if(!paint.pane.hidden)paintMode(false)
  const key=libraryKey(item),name=item.icon?item.label:blockLabel(item)
      recent=[key,...recent.filter(k=>k!==key)].slice(0,24)
      saveKeys('sede.recent',recent)
      clearParts();selectedBlockId=undefined;activeCatalog = item; placementMode = true; placementMountFace = defaultMountFace(item); placementMountFaceAuto = true; placementRotationSteps = 0; placementAxisFrame = identityPlacementFrame(); lastPlacementHover = undefined; viewport.setPlacementMode(true)
      renderAll(false,true); refreshPlacementCandidate()
      toast('已选择 '+name+' · 点击安装面放置，R 旋转，Shift+R 换面',3000)
    }
function renderCatalog() {
  document.dispatchEvent(new Event("sede:library"))
}

import {branch,mechanicalRows,organize} from './core/assembly.ts'
import {assignParts,cloneBranch,members,reconcileParts} from './core/parts.ts'
import {transformBlocks,transformFrame,type TransformOptions} from './core/transform.ts'
const picked=new Set<string>(), hiddenParts=new Set<string>()
let selectedPart='',guideGrid=''
function clearParts(){picked.clear();selectedPart=''}
function selectionIds(){return selectedPart?members(project,selectedPart):picked.size?[...picked]:selectedBlockId?[selectedBlockId]:[]}
function selectPart(c:Component){
  clearParts();selectedPart=activeComponentId=c.id
  selectedBlockId=undefined;highlightGrid=false;placementMode=false
  viewport.setPlacementMode(false);viewport.setPlacementPreview(null,false)
}
viewport.onMultiSelect=(ids,additive,toggle=false)=>{
  if(!additive)clearParts()
  else if(selectedBlockId)picked.add(selectedBlockId)
  selectedPart=''
  for(const id of ids)if(toggle&&picked.has(id))picked.delete(id);else picked.add(id)
  selectedBlockId=undefined;highlightGrid=false;placementMode=false
  viewport.setPlacementMode(false);viewport.setPlacementPreview(null,false)
  renderAll(false,true)
}
function resetAssemblyView(){section.reset();treeFilter.reset();planeStep=-1;symmetricBuild=false;updateSymmetryUI();guideGrid='';clearParts();hiddenParts.clear();hidden.clear();closed.clear();isolate=null;mechanical=false;highlightGrid=false}
const hidden=new Set<string>(),closed=new Set<string>()
let mechanical=false,isolate:{id:string;component:boolean}|null=null
function owner(id:string){return project.components.find(c=>c.gridIds.includes(id))??project.components[0]}
function hiddenIds(){
  if(!isolate)return new Set(hidden)
  if(isolate.component)return new Set<string>()
  const show=new Set([isolate.id])
  if(!project.grids.some(g=>show.has(g.id))){isolate=null;return new Set(hidden)}
  return new Set(project.grids.filter(g=>!show.has(g.id)).map(g=>g.id))
}
async function manageNode(node:Grid|Component){
  const component='gridIds' in node
  const excluded=new Set(component?branch(project,node.id).map(c=>c.id):[])
  const parent=component?node.parentId:owner(node.id).id
  const fields:FormField[]=[{name:'name',label:'名称',value:node.name}]
  if(parent)fields.push({name:'parent',type:'select',label:component?'所属装配体':'网格快捷方式位置（不改变成员）',value:parent,options:project.components.filter(c=>!excluded.has(c.id)).map(c=>({value:c.id,label:c.name}))})
  if(component&&parent)fields.push({name:'mode',type:'select',label:'操作',value:'edit',options:[{value:'edit',label:'修改名称和归属'},{value:'dissolve',label:'解散组件，内容移回原父级'}]})
  const r=await showForm(component?'管理装配体':'管理网格',fields,'应用','更改归属不会移动方块或改变机械连接。')
  if(!r||!r.name.trim())return
  commit(()=>{
    if(component&&parent&&r.mode==='dissolve'){
      const dest=project.components.find(c=>c.id===parent)!
      dest.gridIds.push(...node.gridIds)
      dest.blockIds=[...(dest.blockIds??[]),...(node.blockIds??[])]
      clearParts();hiddenParts.delete(node.id);isolate=null
      for(const c of project.components)if(c.parentId===node.id)c.parentId=parent
      project.components=project.components.filter(c=>c.id!==node.id)
      activeComponentId=parent;closed.delete(parent)
      return
    }
    organize(project,component?'component':'grid',node.id,r.parent||node.id,r.name)
    closed.delete(r.parent)
    activeComponentId=component?node.id:r.parent
  })
  persistRecovery()
}
const treeFilter=installTreeFilter(renderTree)
function renderTree() {
  const filter=treeFilter.start()
  const scroll=$('tree').scrollTop
  const tree = $('tree'); tree.replaceChildren()
  const frame = project.workFrame
  const base = project.grids.find(g => g.id === frame?.gridId)
  const childIds = new Set(project.joints.map(j => j.topGridId))
  const reference = base ?? project.grids.find(g => !childIds.has(g.id)) ?? project.grids[0]
  if(viewport.hasOriginPick())viewport.pickOrigin()
  const controls = el('div','work-frame')
  const label = el('div','')
  label.textContent = (base ? '主网格 · ' : '自动基准 · ') + (reference?.name ?? '无')
  label.title = label.textContent
  controls.append(label)
  const action = (name:string, hint:string, change:()=>void) => {
    const button = el('button','view-btn')
    button.textContent = name
    button.title = hint
    button.addEventListener('click', () => { markChange(); change(); persistRecovery(); renderAll(true) })
    controls.append(button)
  }
  if (reference) {
    action('设为主网格','以当前选中网格的原点和轴向为基准',()=>{
      project.workFrame = {gridId:currentGrid().id,rotation:[0,0,0,1]}
    })
    function setOrigin(point:Vector3,front?:Vector3,up?:Vector3){
      const next=viewport.workFrameAt(reference.id,point)
      if(front&&up){
        if(frame?.gridId===reference.id&&frame.origin)next.origin=[...frame.origin]
        const z=front.clone().negate()
        const turn=new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(up.clone().cross(z),up,z)).invert()
        next.rotation=turn.multiply(new Quaternion(...next.rotation)).normalize().toArray()
      }
      markChange();project.workFrame=next;persistRecovery();renderAll(true)
      toast(front?'已更新前方 −Z 和上方 +Y，原点不变 · 可撤销':'工作原点已更新 · 可撤销')
    }
    const center=el('button','view-btn','整机居中')
    center.title='把所有网格的占格包围盒中心移到工作原点，保留朝向'
    center.onclick=()=>{
      const p=viewport.assemblyCenter()
      if(p)setOrigin(p);else toast('当前工程没有方块')
    }
    const snap=document.createElement('select')
    snap.setAttribute('aria-label','原点吸附方式')
    snap.title='角点、面心和块心按占格盒计算。'
    for(const name of ['角点','面心','块心'])snap.add(new Option(name,name))
    snap.value=sessionStore.getItem('sede.snap')??'角点'
    if(snap.selectedIndex<0)snap.selectedIndex=0
    snap.onchange=()=>{sessionStore.setItem('sede.snap',snap.value);cancel()}
    const pick=el('button','view-btn','拾取原点')
    pick.id='pick-origin'
    pick.title='点选模型上的原点，保持方向不变'
    const direction=el('button','view-btn','指定方向')
    direction.id='pick-direction'
    direction.title='保持原点不变，依次指向前方、上方。可点船体或空白处'
    const originalLabel=label.textContent
    function guide(step:number){
      label.textContent=['选原点 · '+snap.value,'① 指向前方 · 蓝色 −Z','② 指向上方 · 绿色 +Y'][step]
      toast(label.textContent+' · 中键旋转 · Esc 取消')
    }
    function cancel(){
      if(viewport.hasOriginPick())toast('已取消拾取',800)
      viewport.pickOrigin()
      label.textContent=originalLabel
      pick.classList.remove('active')
      direction.classList.remove('active')
      pick.textContent='拾取原点'
      direction.textContent='指定方向'
    }
    function begin(button:HTMLElement){
      if(button.classList.contains('active'))return cancel()
      stopAnimation()
      if(placementMode){$('cancel-placement').click();$(button.id).click();return}
      lastPlacementHover=undefined
      viewport.setPlacementMode(false);viewport.setPlacementPreview(null,false)
      button.classList.add('active')
      button.textContent='取消 · Esc'
      if(button===direction)viewport.pickDirection(reference.id,setOrigin,guide)
      else{
        viewport.pickOrigin(setOrigin,snap.value as import('./workspace-helpers.ts').Snap)
        guide(0)
      }
    }
    pick.onclick=()=>begin(pick)
    direction.onclick=()=>begin(direction)
    label.after(pick,snap,center,direction)
    const bake=el('button','view-btn','规范化导出')
    bake.id='export-workspace'
    bake.onclick=async()=>{
      cancel()
      stopAnimation()
      if(!await showForm('按工作坐标导出副本',[],'导出 .sbc','将当前工作原点和轴向写入各网格世界位姿，清除速度、目标与旧局部位姿。保留格坐标、方块参数和机械连接。游戏粘贴时仍可重新定位。'))return
      try{
        saveDownload(safeFilename(project.name)+'-规范化.sbc',exportBlueprint(project,'workspace'),'application/xml')
        toast('已导出规范化副本，原工程坐标未修改')
      }catch(e){toast(e instanceof Error?e.message:'导出失败')}
    }
    const locate=el('button','view-btn','定位原点')
    locate.title='仅将相机对准工作原点，双击中键回到模型'
    locate.onclick=()=>viewport.focusOrigin()
    controls.append(bake)
    locate.id='locate-origin'
    controls.append(locate)
    if(frame?.origin)label.title+=' · 原点（主网格局部米） '+frame.origin.map(n=>n.toFixed(3)).join(', ')
    action('恢复默认','恢复自动基准和默认方向',()=>{ delete project.workFrame })
  }
  tree.append(controls)
  const bar=el('div','assembly-tabs')
  function button(host:HTMLElement,text:string,title:string,fn:()=>void,active=false){
    const btn=el('button','view-btn'+(active?' active':''),text)
    btn.title=title;btn.setAttribute('aria-label',title)
    btn.onclick=e=>{e.stopPropagation();fn()}
    host.append(btn)
  }
  button(bar,'装配体','按设计组件分组',()=>{mechanical=false;renderTree()},!mechanical)
  button(bar,'机械连接','按基座和子网格分组',()=>{mechanical=true;renderTree()},mechanical)
  button(bar,'全部显示','取消隔离并显示所有网格',()=>{hidden.clear();hiddenParts.clear();isolate=null;visibility()},!!isolate||hidden.size>0||hiddenParts.size>0)
  tree.append(bar)
  if(!mechanical)partTools(tree,button)
  function visibility(){
    lastPlacementHover=undefined
    viewport.setPlacementPreview(null,false)
    renderAll(false)
  }
  const invisible=hiddenIds()
  function draw(node:Component|Grid,depth:number,fold:boolean){
    const component='gridIds' in node
    const ids=component?members(project,node.id):[node.id]
    const off=component?hiddenParts.has(node.id):ids.length>0&&ids.every(id=>invisible.has(id))
    const active=component?node.id===activeComponentId:highlightGrid&&node.id===activeGridId
    const row=el('div','tree-row '+(component?'component':'grid')+(active?' selected':'')+(off?' muted-row':''))
    row.draggable=!component||!!node.parentId
    row.ondragstart=e=>e.dataTransfer?.setData('application/x-sede-node',JSON.stringify([component,node.id]))
    if(component){
      row.ondragover=e=>{if(e.dataTransfer?.types.includes('application/x-sede-node')){e.preventDefault();row.classList.add('drop-target')}}
      row.ondragleave=()=>row.classList.remove('drop-target')
      row.ondrop=e=>{
        e.preventDefault();row.classList.remove('drop-target')
        const raw=e.dataTransfer?.getData('application/x-sede-node')
        if(!raw)return
        const [part,id]=JSON.parse(raw)
        const from=(part?project.components:project.grids).find(v=>v.id===id)
        if(!from)return
        if(part&&branch(project,id).includes(node))return toast('不能拖到自身或下级组件')
        commit(()=>{organize(project,part?'component':'grid',id,node.id,from.name);closed.delete(node.id)},part?'已移动组件':'已移动网格快捷方式，方块归属不变')
      }
    }
    row.style.paddingLeft=4+depth*12+'px'
    const links=component?[]:project.joints.filter(j=>j.topGridId===node.id)
    const desc=links.map(j=>(project.grids.find(g=>g.id===j.baseGridId)?.name??'?')+' → '+j.name).join('、')
    if(fold&&!filter.active)button(row,closed.has(node.id)?'▸':'▾','折叠或展开 '+node.name,()=>{
      if(closed.has(node.id))closed.delete(node.id);else closed.add(node.id)
      renderTree()
    })
    const label=el('span','assembly-name',(component?(node.definitionId?'⛓ ':'▦ '):links.length?'↳ ':'⬡ ')+node.name)
    label.title=(component?'含下级共 '+ids.length+' 个方块 · ':'物理网格快捷方式 · ')+node.name+(desc?' · '+desc:'')
    if(component&&node.definitionId)label.title+=' · 关联定义 v'+(project.definitions?.find(d=>d.id===node.definitionId)?.revision??1)
    row.append(label,el('span','tree-meta',component?String(ids.length):(node.size==='Small'?'小':'大')+' '+node.blocks.length))
    if(!component&&node.blocks.length)button(row,'选','全选网格方块 · '+node.name,()=>{
      mechanical=false;activeGridId=node.id
      viewport.onMultiSelect?.(node.blocks.map(b=>b.id),false)
    })
    if(ids.length){
      button(row,off?'显':'隐',(off?'显示 ':'隐藏 ')+node.name,()=>{
        if(isolate)isolate=null
        if(component){if(off)hiddenParts.delete(node.id);else hiddenParts.add(node.id)}
        else for(const id of ids)if(off)hidden.delete(id);else hidden.add(id)
        visibility()
      })
      button(row,isolate?.id===node.id?'还原':'隔离','切换隔离 '+node.name,()=>{
        isolate=isolate?.id===node.id?null:{id:node.id,component}
        visibility()
      },isolate?.id===node.id)
    }
    button(row,'⋯','名称与所属装配体 · '+node.name,()=>manageNode(node))
    row.ondblclick=()=>manageNode(node);row.oncontextmenu=e=>{e.preventDefault();void manageNode(node)}
    row.onclick=()=>{
      clearParts()
      if(component){selectPart(node);renderAll(false,true);return}
      activeComponentId=owner(node.id).id
      const g=ids.find(id=>!invisible.has(id))
      highlightGrid=!!g&&!(highlightGrid&&activeGridId===g)
      if(g)activeGridId=g
      selectedBlockId=undefined;renderAll(false)
    }
    tree.append(row)
    const caption=mechanical&&desc?el('div','link-caption',desc):undefined
    if(caption)tree.append(caption)
    filter.add(row,depth,node.name+' '+desc,caption)
  }
  if(mechanical){
    for(const {grid,depth,hasChildren} of mechanicalRows(project,filter.active?new Set():closed))draw(grid,depth,hasChildren)
  }else{
    function visit(c:Component,depth:number){
      const kids=project.components.filter(x=>x.parentId===c.id)
      draw(c,depth,!!(kids.length||c.gridIds.length))
      if(!filter.active&&closed.has(c.id))return
      for(const id of c.gridIds){
        const g=project.grids.find(g=>g.id===id)
        if(g)draw(g,depth+1,false)
      }
      for(const child of kids)visit(child,depth+1)
    }
    for(const c of project.components)if(c.parentId===null)visit(c,0)
  }
  filter.finish()
  tree.scrollTop=scroll
}
function renderInspector() {
  const box = $('inspector'); const title = $('inspector-title'); box.replaceChildren()
  const block = selectedBlock(), grid = selectedGridForBlock() ?? currentGrid()
  if (block) {
    title.textContent = '方块属性'
    const heading = el('div', 'empty-inspector', `${block.type} / ${block.subtype}`); box.append(heading)
    const link=project.joints.find(j=>j.baseBlockId===block.id || j.topBlockId===block.id)
    if(link) box.append(jointCard(link,true))
    else if (/stator/i.test(block.type)) {
      const connect=el('button','btn quiet','连接顶件后设置运动参数')
      connect.onclick=addJoint
      box.append(connect)
    }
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
    const displayColor = colorMaskToHex(block.color ?? [0,-0.8,0])
    const commonSkins = ['Clean_Armor','Battered_Armor','Hazard_Armor','Plastic','CarbonFibre_Armor','Wartorn','Dust_Armor']
    const skinOptions = [...new Set([...commonSkins, ...localGameSkins])].sort((a,b) => a.localeCompare(b))
    const skinOptionHint = localGameSkins.length ? `已从本机定义读取 ${localGameSkins.length} 个皮肤 ID；` : ''
    form.innerHTML = `<div class="block-actions">${hasTerminal(block)?'<button class="btn quiet" data-open-terminal>K 终端</button>':''}<button class="btn quiet" data-open-paint>P 涂装</button></div><div class="field-grid">${(['X', 'Y', 'Z'] as const).map((axis, i) => `<label class="field"><span>Min ${axis}（格）</span><input data-pos="${i}" type="number" step="1" value="${block.min[i]}"></label>`).join('')}</div><small class="field-hint">Min 是方块占格范围的最小格坐标，相对所属网格原点；单位是格，不是米。</small><label class="field"><span>方块方向 · 游戏 Forward / Up</span><div class="field-grid"><select data-field="forward">${forwardOptions.map((v) => `<option value="${v}" ${block.forward === v ? 'selected' : ''}>${directionLabel[v]}</option>`).join('')}</select><select data-field="up">${upOptions.map((v) => `<option value="${v}" ${block.up === v ? 'selected' : ''}>${directionLabel[v]}</option>`).join('')}</select><span></span></div><small class="field-hint">定义方块自身的前向与上向；两者垂直，组合起来确定朝向。</small></label><label class="field"><span>所属物理网格</span><select data-field="grid">${project.grids.map((g) => `<option value="${escapeHtml(g.id)}" ${grid.id === g.id ? 'selected' : ''}>${escapeHtml(g.name)}</option>`).join('')}</select><small class="field-hint">决定方块随哪个 Grid / Subgrid 运动；设计组件在左侧结构树管理。</small></label><details><summary>蓝图字段 · 名称、颜色与皮肤</summary><label class="field"><span>游戏自定义名称</span><input data-field="name" value="${escapeHtml(block.name)}"><small class="field-hint">用于工程识别；导出为游戏蓝图的 CustomName，不改变方块类型。</small></label><label class="field"><span>方块颜色</span><input class="color-picker" data-field="color" type="color" value="${displayColor}"><small class="field-hint">设置游戏 ColorMaskHSV（色相、饱和度偏移、明度偏移）；模型颜色为近似预览。</small></label><label class="field"><span>表面皮肤 · SkinSubtypeId</span><input data-field="skin" list="se-skin-options" value="${escapeHtml(block.skin ?? '')}" placeholder="默认皮肤"><datalist id="se-skin-options">${skinOptions.map((skin) => `<option value="${escapeHtml(skin)}">`).join('')}</datalist><small class="field-hint">${skinOptionHint}可直接输入模组皮肤 ID 并写入蓝图；高清原色可预览匹配的本机材质。</small></label></details><button class="btn quiet" style="width:100%" data-action="copy">复制方块</button><button class="btn quiet" style="width:100%;color:#d9917e" data-action="delete">删除方块</button>`
    box.append(form)
    form.querySelector('[data-open-terminal]')?.addEventListener('click',openTerminal)
    form.querySelector('[data-open-paint]')?.addEventListener('click',()=>paintMode(true))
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
        if (target.dataset.field === 'name') renameBlock(block,target.value)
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
      if (button.dataset.action === 'copy') activateTransform('copy')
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
    form.innerHTML = `<div class="field-grid">${(['X','Y','Z'] as const).map((axis) => `<label class="field"><span>坐标 ${axis}</span><input id="place-${axis.toLowerCase()}" type="number" step="1" value="${axis === 'X' ? grid.blocks.length : 0}"></label>`).join('')}</div><label class="field"><span>当前方块</span><input data-block-label readonly value="${escapeHtml(activeCatalog.label)} · ${escapeHtml(activeCatalog.subtype)}"></label><button id="place-block" class="btn primary" style="width:100%">＋ 坐标放置到 ${escapeHtml(grid.name)}</button><div class="field"><span>网格</span><select id="active-grid">${project.grids.map((g) => `<option value="${escapeHtml(g.id)}" ${g.id === grid.id ? 'selected' : ''}>${escapeHtml(g.name)} · ${g.size}</option>`).join('')}</select></div><div class="field-grid">${(['X','Y','Z'] as const).map((axis,i) => `<label class="field"><span>网格位置 ${axis} m</span><input data-grid-pos="${i}" type="number" step="0.01" value="${grid.position[i]}"></label>`).join('')}</div><label class="field"><span>网格朝向 · 绕世界 Y</span><select data-grid-yaw>${[0,90,180,270].map((d) => `<option value="${d}" ${nearestYaw === d ? 'selected' : ''}>${d}°</option>`).join('')}</select></label>`
    box.append(form)
    form.querySelector('#active-grid')!.addEventListener('change', (e) => { activeGridId = (e.target as HTMLSelectElement).value; activeComponentId=owner(activeGridId).id;renderAll(false) })
    form.querySelector('#place-block')!.addEventListener('click', placeBlock)
    form.addEventListener('change', (event) => {
      const target = event.target as HTMLInputElement | HTMLSelectElement
      if (target.dataset.gridPos !== undefined) commit(() => { grid.position[Number(target.dataset.gridPos)] = Number(target.value) })
      if (target.dataset.gridYaw !== undefined) commit(() => { grid.quaternion = [...new Quaternion().setFromEuler(new Euler(0,Number(target.value)*Math.PI/180,0)).toArray()] as [number,number,number,number] })
    })
  }
}

function linkRange(j:Joint): [number,number] {
  const grid=project.grids.find(g=>g.id===j.baseGridId)
  const b=grid?.blocks.find(b=>b.id===j.baseBlockId)
  if(!grid || !b) return [0,0]
  const item=catalogById.get(`${b.type}/${b.subtype}/${grid.size}`)
  const small=project.grids.find(g=>g.id===j.topGridId)?.size==='Small'
  return (small && item?.smallTravelRange) || item?.travelRange || rotorDisplacementRange(b.subtype)
}

function suspensionRange(grid:Grid,b:Block):[number,number]{
  return catalogById.get([b.type,b.subtype,grid.size].join('/'))?.heightRange ??
    (grid.size==='Large'?[-1.5,1.3]:/5x5/i.test(b.subtype)?[-.5,.35]:[-.32,.26])
}
function jointCard(j:Joint,inspect:boolean) {
  const card=el('div','joint-card drive-card')
  card.dataset.link=j.id
  const piston=j.kind==='piston', unit=piston?'mm':'°'
  const travel=travelControl(project,j,linkRange)
  const parallel=travel.group.some(({joint:b})=>{
    const d=new Vector3(...b.pivot).sub(new Vector3(...j.pivot))
    return d.cross(new Vector3(...j.axis)).length()>1e-6
  })
  const title=el('div','joint-card-head')
  title.append(el('span','',j.name),el('small','',inspect?'连接参数':'运动关节'))
  card.append(title)
  const names=[j.baseGridId,j.topGridId].map(id=>project.grids.find(g=>g.id===id)?.name)
  card.append(el('small','drive-path',names.join(' → ')))
  function toggle(key:'drive'|'travel',text:string) {
    const label=el('label','drive-toggle'), check=document.createElement('input')
    check.type='checkbox';check.checked=!!j[key]
    check.onchange=()=>{
      stopAnimation();markChange()
      if(key==='travel') for(const {joint} of travel.group) joint.travel=check.checked
      else j.drive=check.checked
      persistRecovery();renderAll(false,true);renderJoints();drawDetails();filterRows()
    }
    label.append(check,text)
    card.append(label)
  }
  function control(key:'angle'|'displacement',name:string,min:number,max:number,step:number,locked=false) {
    const row=el('div','drive-row')
    const num=document.createElement('input'), slider=document.createElement('input')
    num.type='number';slider.type='range';slider.className='joint-slider'
    for(const input of [num,slider]){
      input.dataset.value=key
      input.setAttribute('aria-label',name+(input===num?'数值':'滑块'))
      input.min=String(min);input.max=String(max);input.step=String(step)
      input.value=String(+j[key].toFixed(6));input.disabled=locked || max<=min
    }
    const set=(v:number)=>{
      if(key==='angle') j.angle=v
      else if(j.kind==='wheel') j.displacement=v
      else travel.set(v)
      updateJointReadouts()
    }
    let dragging=false
    slider.oninput=()=>{if(!dragging){stopAnimation();markChange();dragging=true} set(slider.valueAsNumber)}
    slider.onchange=()=>{dragging=false;persistRecovery()}
    num.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();num.blur()}}
    num.onchange=()=>{
      const v=num.valueAsNumber
      if(!Number.isFinite(v)||v<min||v>max){num.value=String(j[key]);return toast('数值超出范围 '+min+' 至 '+max)}
      stopAnimation();markChange();set(v);persistRecovery()
    }
    row.append(el('span','',name),num,slider)
    card.append(row)
  }
  if(inspect && j.kind==='wheel'){
    const grid=project.grids.find(g=>g.id===j.baseGridId)
    const base=grid?.blocks.find(b=>b.id===j.baseBlockId)
    if(grid&&base)control('displacement','悬架高度 m',...suspensionRange(grid,base),.0001)
  }
  if(inspect || j.drive) {
    if(parallel) card.append(el('small','drive-path','多轴并联限制旋转，可同步调节间距。'))
    control('angle',piston?'行程 mm':'当前角度 °',j.min,j.max,.0001,!!j.fixed || parallel)
    if(!parallel || j.drive) toggle('drive',piston?'定义为行程关节':'定义为旋转关节')
    const limits=el('div','joint-limits')
    limits.innerHTML=`<label>最小 ${unit}<input type="number" step="any" value="${j.min}"></label><label>最大 ${unit}<input type="number" step="any" value="${j.max}"></label>`
    const [lo,hi]=limits.querySelectorAll('input')
    limits.onchange=()=>{
      const a=lo.valueAsNumber,b=hi.valueAsNumber
      if(!Number.isFinite(a+b)||a>b){lo.value=String(j.min);hi.value=String(j.max);return toast('请检查限位范围')}
      commit(()=>{j.preserveLimits=false;j.min=a;j.max=b;j.fixed=a===b;j.angle=Math.max(a,Math.min(b,j.angle))})
    }
    const fix=el('button','btn quiet joint-fix',j.fixed?'解除固定':piston?'固定行程':'固定角度')
    fix.onclick=()=>commit(()=>{
      j.preserveLimits=false
      if(j.fixed){const d=piston?500:90;j.min=j.angle-d;j.max=j.angle+d;j.fixed=false}
      else {j.min=j.max=j.angle;j.fixed=true}
    })
    if(j.preserveLimits && !j.fixed) card.append(el('small','drive-path','当前为预览范围，编辑限位后才写入蓝图。'))
    card.append(limits,fix)
  }
  if(j.kind==='rotor' && (inspect || j.travel)) {
    if(travel.group.length>1) card.append(el('small','drive-path',`${travel.group.length} 个并联转子 · 同步轴向移动`))
    control('displacement','间距 m',+travel.low.toFixed(9),+travel.high.toFixed(9),.0001)
    toggle('travel','定义为位移关节')
  }
  return card
}
function renderJoints() {
  const list=$('joint-list')
  const links=project.joints.filter(defined)
  list.replaceChildren()
  $('joint-count').textContent=String(links.length)
  if(!links.length) list.append(el('div','empty-joints','选中基座或顶件，在方块属性中勾选参与姿态和动画的关节。'))
  for(const link of links) list.append(jointCard(link,false))
}

function renderTimeline() {
  $('frame-slider').setAttribute('value', String(frame)); ($('frame-slider') as HTMLInputElement).value = String(frame)
  $('keyframes').replaceChildren(...project.poses.map((p) => {
    const mark = el('span', 'keyframe-mark'); mark.style.left = `${(p.frame / 120) * 100}%`; mark.title = `${p.name} · ${p.frame}f`; return mark
  }))
  const poses = $('poses'); poses.replaceChildren()
  for (const pose of project.poses) {
    const b = el('button', 'pose-chip')
    b.innerHTML = `${escapeHtml(pose.name)}<small>${pose.frame}f · ${Object.keys(pose.joints).length + Object.keys(pose.offsets??{}).length} DOF</small>`
    b.addEventListener('click', () => applyPose(pose))
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); commit(() => { project.poses = project.poses.filter((p) => p !== pose) }, '已删除姿态') })
    poses.append(b)
  }
}

function omittedBlockIds(){
  const omitted=new Set<string>(section.current?.hidden)
  if(isolate?.component){
    const keep=new Set(members(project,isolate.id))
    for(const g of project.grids)for(const b of g.blocks)if(!keep.has(b.id))omitted.add(b.id)
  }else if(!isolate)for(const id of hiddenParts)for(const b of members(project,id))omitted.add(b)
  return omitted
}
function renderAll(refit: boolean, selectionOnly = false, append=false) {
  viewport.resetGesture()
  cancelTransform()
  if(!project.grids.some(g=>g.id===activeGridId))activeGridId=project.grids[0]?.id
  if(!project.components.some(c=>c.id===activeComponentId))activeComponentId=owner(activeGridId).id
  const targetSize=currentGrid()?.size
  if(placementMode&&targetSize&&activeCatalog.size!==targetSize){
    const next=forGrid(catalogById.get(libraryKey(activeCatalog))??activeCatalog,targetSize)
    lastPlacementHover=undefined
    viewport.setPlacementPreview(null,false)
    viewport.showMirrorGhosts()
    if(next&&allowedItem(next)){
      activeCatalog=next
      if(placementMountFaceAuto||!placementMountFace||!next.mountFaces?.includes(placementMountFace)){
        placementMountFace=defaultMountFace(next)
        placementMountFaceAuto=true
      }
    }else{
      placementMode=false
      viewport.setPlacementMode(false)
      toast(next?'对应方块的 DLC 未启用':'当前网格没有对应尺寸，已退出放置')
    }
  }
  if(!selectionOnly)reconcileParts(project)
  if(selectedPart&&!project.components.some(c=>c.id===selectedPart))clearParts()
  if(isolate?.component&&!project.components.some(c=>c.id===isolate?.id))isolate=null
  const masked=hiddenIds()
  if(!selectionOnly)section.update(project)
  viewport.cut=section.current
  if(viewport.cut)append=false
  const omitted=omittedBlockIds()
  if(selectedBlockId&&omitted.has(selectedBlockId))selectedBlockId=undefined
  viewport.setAssemblyState(selectedPart?new Set(members(project,selectedPart)):picked,omitted)
  const axes=project.components.find(c=>c.id===selectedPart)?.frame
  const showFrame=axes&&members(project,selectedPart).some(id=>!omitted.has(id))
  if(selectionOnly)viewport.setComponentAxes(showFrame?axes.gridId:undefined,axes?.origin,axes?.forward,axes?.up)
  if(masked.has(activeGridId)){
    const next=project.grids.find(g=>!masked.has(g.id))
    if(next){activeGridId=next.id;activeComponentId=owner(next.id).id}
    selectedBlockId=undefined;highlightGrid=false
  }
  viewport.setHiddenGrids(masked);
  ($('project-name') as HTMLInputElement).value = project.name
  timed('ui',()=>{renderTree(); renderCatalog(); renderInspector()})
  if (!selectionOnly) { renderJoints(); renderTimeline();queueMicrotask(syncTerminal) }
  const b = selectedBlock(), g = selectedGridForBlock() ?? currentGrid()
  viewport.buildGrid=masked.has(activeGridId)?undefined:activeGridId
  $('viewport-toolbar').classList.toggle('placing', placementMode)
  $('cancel-placement').hidden = !placementMode
  const faceButton = $('placement-face') as HTMLButtonElement
  faceButton.hidden = !placementMode || !mountFacesFor({type:activeCatalog.type,subtype:activeCatalog.subtype} as Block).length
  const defaultFace = activeCatalog.mountPoints?.find((point) => point.isDefault)?.face
  faceButton.textContent = `对接：${placementMountFace ? MOUNT_FACE_LABEL[placementMountFace] : '—'}${placementMountFace === defaultFace ? ' (默认)' : ''} · Shift+R`
  $('turn-part').hidden=placementMode
  $('move-part').hidden=placementMode
  mouseHelp()
  const rotateButton = $('rotate-block') as HTMLButtonElement
  rotateButton.hidden = !placementMode
  rotateButton.textContent = `⟳ 放置旋转 ${placementRotationSteps*90}° · R`
  $('view-status').textContent = placementMode ? `放置：${activeCatalog.label} · ${placementMountFace ? MOUNT_FACE_LABEL[placementMountFace] : '无接触面'} · ${placementRotationSteps*90}° · R 旋转 / Shift+R 换面` : b ? `${b.name} · ${g.size} 网格 · (${b.min.join(', ')})` : !highlightGrid ? '未选中网格' : `选中网格：${g.name} · ${g.size} · ${g.blocks.length} 方块`
  if (selectionOnly && b) {
    $('selection-status').textContent = `${b.type} / ${b.subtype} · ${g.name}`
    viewport.selectExisting(selectedBlockId, highlightGrid ? activeGridId : undefined)
    return
  }
  const collisions = project.grids.reduce((n, grid) => n + overlappingBlocks(grid).size, 0)
  const graphWarnings = kinematicWarningCount()
  $('selection-status').textContent = b ? `${b.type} / ${b.subtype} · ${g.name}` : `${project.grids.length} 网格 · ${project.grids.reduce((n, x) => n + x.blocks.length, 0)} 方块 · ${project.joints.length} 连接 · ${project.joints.filter(defined).length} 关节${collisions ? ` · 占格重叠 ${collisions}` : ''}${graphWarnings ? ` · 运动学警告 ${graphWarnings}` : ''}`
  if (selectionOnly) { viewport.selectExisting(selectedBlockId, highlightGrid ? activeGridId : undefined); return }
  const missing=new Set<string>()
  let affected=0
  for(const grid of project.grids)for(const block of grid.blocks){
    const item=catalogById.get([block.type,block.subtype,grid.size].join('/'))
    if(!item || allowedItem(item))continue
    affected++
    for(const pack of item.dlcs??[])if(!enabledPacks.has(pack))missing.add(packName(pack))
  }
  $('pack-warning').textContent=affected ? '工程中有 '+affected+' 个方块需要未勾选的 DLC · '+[...missing].join('、') : ''
  $('pack-warning').hidden=!affected
  const spin=$('spin-drills')
  spin.hidden=!project.grids.some(g=>g.blocks.some(b=>b.type==='Drill'))
  if(spin.hidden)viewport.spinDrills=false
  spin.setAttribute('aria-pressed',String(viewport.spinDrills))
  spin.onclick=()=>{
    viewport.spinDrills=!viewport.spinDrills
    spin.setAttribute('aria-pressed',String(viewport.spinDrills))
    spin.textContent=viewport.spinDrills?'停止钻头':'钻头旋转'
  }
  spin.textContent=viewport.spinDrills?'停止钻头':'钻头旋转'

  viewport.setCatalog(catalog)
  viewport.setNativeAssets(lowDetail?noModels:localGameAssets)
  viewport.showPlanes()
  const highlightedGrid=highlightGrid?activeGridId:undefined
  if(!append||!timed('append',()=>viewport.appendPlaced(project,selectedBlockId,highlightedGrid)))timed('rebuild',()=>viewport.setModel(project,selectedBlockId,highlightedGrid,refit))
  if(guideGrid)viewport.showPlanes(project.grids.find(g=>g.id===guideGrid))
  if(showFrame)viewport.setComponentAxes(axes.gridId,axes.origin,axes.forward,axes.up)
  else viewport.setComponentAxes()
  refreshPlacementCandidate()
  window.clearTimeout(auditTimer)
  if(append){
    $('mountpoint-status').textContent='安装面检查中…'
    auditTimer=window.setTimeout(updateMountAudit,320)
  }else updateMountAudit()
}
let auditTimer:number|undefined
function updateMountAudit(){timed('audit',runMountAudit)}
function runMountAudit(){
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
  renderAll(false,true); refreshPlacementCandidate()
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
  renderAll(false,true); refreshPlacementCandidate()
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
  renderAll(false,true); refreshPlacementCandidate()
  toast(`对接面已切换为 ${placementMountFace ? MOUNT_FACE_LABEL[placementMountFace] : ''}；R 可绕该面转动。`)
}

function persistRecovery() {
  try { const data = JSON.stringify(project); if (data.length < 3_500_000) sessionStore.setItem('sede.recovery', data) } catch { /* ignore quota */ }
}
function attachment(base:Block,grid:Grid){
  const def=catalogById.get([base.type,base.subtype,grid.size].join('/'))
  const kind=base.type==='MotorSuspension'?'wheel':/Hinge$/i.test(base.subtype)?'hinge':
    ['LargeStator','SmallStator'].includes(base.subtype)?'rotor':null
  if(!kind)return
  const type=kind==='wheel'?'Wheel':kind==='hinge'?'MotorAdvancedRotor':'MotorRotor'
  const fallback=kind==='hinge'?base.subtype+'Head':grid.size+'Rotor'
  const top=catalog.find(i=>i.size===grid.size&&i.type===type&&
    (def?.rotorPart?i.pair?.toLowerCase()===def.rotorPart.toLowerCase():i.subtype===fallback))
  if(!top || !allowedItem(top))return
  return {kind,top,label:kind==='wheel'?'车轮':kind==='hinge'?'铰链头':'转子头'} as const
}
function attachmentOffset(base:Block,axis:Vec3,i:number,d:number) {
  return base.type==='MotorSuspension' ? DIRECTIONS[base.forward][i]*d : axis[i]*(d-rotorBias(base.subtype))
}
function createAttachment(grid: Grid, added: Block,part:NonNullable<ReturnType<typeof attachment>>) {
  const {kind,top,label}=part
  const unit = grid.size === 'Large' ? 2.5 : 0.5
  const displacement = kind==='rotor'?0.05:kind==='wheel'?suspensionRange(grid,added)[0]:0
  const rotor = createBlock(top.type,top.subtype,[0,0,0],top.dimensions)
  rotor.name=top.label
  rotor.forward = added.forward; rotor.up = added.up
  const headGridId = crypto.randomUUID()
  const headGrid: Grid = {
    id:headGridId, entityId:`${Date.now()}${Math.floor(Math.random()*1e6)}`, name:`${added.name} · ${label}`, size:grid.size,
    position:[...grid.position] as Vec3, quaternion:[...grid.quaternion] as [number,number,number,number], blocks:[rotor],
  }
  const axis = DIRECTIONS[added.up] ?? [0,1,0]
  const pivot = jointPivot(grid, added, rotor)
  const headExtents = blockExtents(rotor)
  const headCenter: Vec3 = [0,1,2].map((i) => (rotor.min[i] + headExtents[i] / 2) * unit) as Vec3
  const localOrigin = pivot.map((v, i) => v - headCenter[i] + attachmentOffset(added,axis,i,displacement)) as Vec3
  const worldOffset = new Vector3(...localOrigin).applyQuaternion(new Quaternion(...grid.quaternion).normalize())
  headGrid.position = grid.position.map((v, i) => v + [worldOffset.x,worldOffset.y,worldOffset.z][i]) as Vec3
  project.grids.push(headGrid)
  project.components.find(c=>c.blockIds?.includes(added.id))?.blockIds?.push(rotor.id)
  const component = project.components.find((c) => c.gridIds.includes(grid.id)) ?? project.components[0]
  if (component && !component.gridIds.includes(headGridId)) component.gridIds.push(headGridId)
  const id = crypto.randomUUID()
  project.joints.push({ id, autoPart:true, name:`${added.name} · ${label}`, kind, baseGridId:grid.id, topGridId:headGridId, baseBlockId:added.id, topBlockId:rotor.id,
    axis:[...axis] as Vec3, pivot, min:kind==='hinge'?-90:-180, max:kind==='hinge'?90:180, angle:0, referenceAngle:0, displacement, referenceDisplacement:displacement, fixed:false })
}
function syncRotorFrame(grid: Grid, base: Block) {
  const joint = project.joints.find((entry) => entry.kind !== 'piston' && entry.baseBlockId === base.id)
  if (!joint) return
  const topGrid = project.grids.find((entry) => entry.id === joint.topGridId)
  if (!topGrid) return
  const unit = grid.size === 'Large' ? 2.5 : 0.5
  const axis = DIRECTIONS[base.up] ?? DIRECTIONS.Up
  const top = topGrid.blocks.find((entry) => entry.id === joint.topBlockId)
  if (!top) return
  const pivot=jointPivot(grid,base,top)
  const center = [0,1,2].map((i) => (top.min[i] + blockExtents(top)[i] / 2) * unit)
  const localOrigin = pivot.map((value, i) => value - center[i] + attachmentOffset(base,axis,i,joint.referenceDisplacement)) as Vec3
  const worldOffset = new Vector3(...localOrigin).applyQuaternion(new Quaternion(...grid.quaternion).normalize())
  joint.axis = [...axis] as Vec3; joint.pivot = pivot
  topGrid.position = grid.position.map((value, i) => value + [worldOffset.x,worldOffset.y,worldOffset.z][i]) as Vec3
  topGrid.quaternion = [...grid.quaternion] as [number,number,number,number]
}
function canBuildInPart(){
  const suppressed=isolate?.component
    ? !branch(project,isolate.id).some(c=>c.id===activeComponentId)
    : !isolate&&[...hiddenParts].some(id=>branch(project,id).some(c=>c.id===activeComponentId))
  if(suppressed)toast('当前组件不可见，请先点「全部显示」或选择可见组件')
  return !suppressed
}
function placeBlock() {
  if(!canBuildInPart())return
  if(!allowedItem(activeCatalog))return toast('请先勾选此方块需要的 DLC')
  const grid = currentGrid()
  if(hiddenIds().has(grid.id))return toast('请先显示目标网格')
  const min: Vec3 = [Number(($('place-x') as HTMLInputElement).value), Number(($('place-y') as HTMLInputElement).value), Number(($('place-z') as HTMLInputElement).value)]
  const candidateCells = blockCells({ id: 'candidate', type: activeCatalog.type, subtype: activeCatalog.subtype, name: activeCatalog.label, min, forward: 'Forward', up: 'Up', dimensions: activeCatalog.dimensions ?? [1,1,1] })
  const occupied = new Set(grid.blocks.flatMap(blockCells))
  if (candidateCells.some((key) => occupied.has(key))) return toast('该位置与已有方块占格重叠。')
  if (grid.size !== activeCatalog.size) return toast(`当前库条目适用于${activeCatalog.size === 'Large' ? '大型' : '小型'}网格；请切换网格或选择兼容方块。`)
  const added = createBlock(activeCatalog.type, activeCatalog.subtype, min, activeCatalog.dimensions)
  if (grid.blocks.length > 0 && !grid.blocks.some((block) => hasAdjacentMountContact(block,added))) {
    return toast('坐标放置需要接触到现有方块的可用安装区域；请在视口点击安装面，或新建网格。')
  }
  let mirrors:Block[]
  try{mirrors=reflected(grid,added)}catch(e){return toast((e as Error).message)}
  const part = attachment(added,grid)
  commit(() => {
    clearParts()
    grid.blocks.push(added)
    project.components.find(c=>c.id===activeComponentId)?.blockIds?.push(added.id)
    selectedBlockId = added.id
    if (part) createAttachment(grid,added,part)
    insertMirrors(grid,mirrors)
    const input = $('place-x') as HTMLInputElement; input.value = String(min[0] + 1)
  }, part ? '已自动创建子网格与关节 · '+part.label : `已放置 ${activeCatalog.label}`,true)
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
  if(document.querySelector('#paint-panel:not([hidden])')){
    node.textContent='涂装 · 左键应用 · Alt + 左键吸色'
    node.title='Ctrl 涂 3×3×3 · Shift 涂 5×5×5 · Ctrl + Shift 涂整个网格'
    return
  }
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
import {reflectBuild} from './core/reflect-build.ts'
let planeStep=-1,symmetricBuild=false
const symCanvas=$('viewport')
const planeBtn=document.getElementById('cycle-symmetry')
const symBtn=document.getElementById('toggle-symmetry')
const hint=el('div','symmetry-hint')
hint.style.cssText='position:fixed;pointer-events:none;background:#12232bf2;color:#e0f8ff;padding:7px 10px;border:1px solid #69919c;border-radius:5px;z-index:20;font-size:12px;transform:translateX(-50%);max-width:50vw'
document.body.append(hint)
let planePointer:MouseEvent|undefined
for(const btn of document.querySelectorAll<HTMLButtonElement>('.key-strip button')){
  btn.onclick=()=>{
    if(btn.dataset.command==='clear-selection'){
      if(terminal.open)return terminal.close()
    if(planeStep>=0)return exitPlane()
      if(document.querySelector('.transform-dock'))return cancelTransform()
    }
    $(btn.dataset.command!).click()
  }
}
function updateSymmetryUI(){
  mouseHelp()
  const toggle=document.querySelector<HTMLButtonElement>('.key-strip [data-command="toggle-symmetry"]')!
  toggle.setAttribute('aria-pressed',String(symmetricBuild))
  toggle.querySelector('span')!.textContent=symmetricBuild?'对称开':'对称关'
  document.querySelector('.key-strip [data-command="cycle-symmetry"]')!.setAttribute('aria-pressed',String(planeStep>=0))
  const editing=planeStep>=0
  const axis=xyz[Math.floor(planeStep/2)]
  if(planeBtn){
    planeBtn.textContent=editing?'M '+axis+(planeStep%2?' 格缝':' 格心'):'M 对称面'
    planeBtn.classList.toggle('active',editing)
    planeBtn.title='M 循环 X、Y、Z 格心与格缝 · 左键设置，右键清除，Esc 退出'
  }
  if(symBtn){
    symBtn.textContent='N 对称'+(symmetricBuild?'开':'关')
    symBtn.classList.toggle('active',symmetricBuild)
    $('delete-block').textContent=symmetricBuild?'⌫ 对称删除':'⌫ 删除'
    $('delete-block').title=symmetricBuild?'会同时删除匹配的镜像块，含隐藏成员。N 关闭对称':'删除选中方块'
    symBtn.setAttribute('aria-pressed',String(symmetricBuild))
    symBtn.title='N 开关对称放置和删除，保留各网格已设置的平面'
  }
  hint.hidden=!editing
  if(editing){
    const rect=symCanvas.getBoundingClientRect()
    hint.style.top=rect.top+34+'px'
    hint.style.left=rect.left+rect.width/2+'px'
    hint.textContent=axis+(planeStep%2?' 格缝':' 格心')+' · M 换面 · 左键设定 · 右键清除 · Esc 退出'
  }
}
function planeTarget(e:MouseEvent){
  const hit=viewport.symmetryHit(e)
  if(!hit)return
  const i=Math.floor(planeStep/2),axis=xyz[i]
  const value=hit.cell[i]+(planeStep%2?(i===2?.5:-.5):0)
  return {grid:hit.grid,axis,value}
}
function previewPlane(e?:MouseEvent){
  const target=e&&planeTarget(e)
  if(!target){viewport.showPlanes(project.grids.find(g=>g.id===guideGrid));return}
  const {grid,axis,value}=target
  viewport.showPlanes({...grid,symmetry:{...grid.symmetry,[axis]:value}})
}
function exitPlane(){
  planeStep=-1
  updateSymmetryUI()
  viewport.showPlanes(project.grids.find(g=>g.id===guideGrid))
  viewport.setPlacementMode(placementMode)
  lastPlacementHover=undefined
  refreshPlacementCandidate()
}
function cyclePlane(){
  if(document.querySelector('.transform-dock'))return toast('请先结束组件变换')
  if(++planeStep>=6)return exitPlane()
  viewport.setPlacementMode(false)
  viewport.setPlacementPreview(null,false)
  updateSymmetryUI()
  previewPlane(planePointer)
}
function toggleSymmetry(){
  if(document.querySelector('.transform-dock'))return toast('请先结束组件变换')
  if(planeStep>=0)exitPlane()
  symmetricBuild=!symmetricBuild
  const grid=(planePointer&&viewport.symmetryHit(planePointer)?.grid)||currentGrid()
  guideGrid=symmetricBuild?grid.id:''
  viewport.showPlanes(symmetricBuild?grid:undefined)
  updateSymmetryUI();renderTree();refreshPlacementCandidate()
  toast(symmetricBuild?(Object.keys(grid.symmetry??{}).length?'已开启对称建造':'已开启对称建造 · 按 M 设置对称面'):'已关闭对称建造，保留平面')
}
planeBtn?.addEventListener('click',cyclePlane)
symBtn?.addEventListener('click',toggleSymmetry)
viewport.toolMode=()=>planeStep>=0?'plane':document.querySelector('.transform-dock')?'transform':undefined
viewport.onTool=(e,mode)=>{
  if(mode==='plane')return setPlane(e)
  if(mode==='origin')return document.querySelector<HTMLButtonElement>('.work-frame .active')?.click()
  if(e.button===2)cancelTransform()
  else document.querySelector<HTMLFormElement>('.transform-dock')?.requestSubmit()
}
const mouseBlock=(id:string)=>project.grids.flatMap(g=>g.blocks).find(b=>b.id===id)
viewport.onRemove=id=>{const b=mouseBlock(id);if(b)deleteBlock(b)}
viewport.onWarn=id=>{
  const b=id&&mouseBlock(id)
  const ids=b?removalIds(b):undefined
  viewport.previewRemoval(ids??new Set())
  if(ids){
    const links=project.joints.filter(j=>ids.has(j.baseBlockId)||j.topBlockId&&ids.has(j.topBlockId)).length
    $('mouse-help').textContent='松开删除 '+ids.size+' 块 · '+links+' 个连接 · 拖动取消'
  }else mouseHelp()
}
function mouseHelp(){
  $('mouse-help').textContent=planeStep>=0?'左键设面 · 右键清面':document.querySelector('#paint-panel:not([hidden])')?'左键涂装 · Shift+P 吸色':placementMode?'Ctrl 拖线 · +Shift 拖面 · 左建右删':'左选 / 框选 · 右删 · Ctrl 右拖线删'
}
function focusSelection(){
  const hover=planePointer&&viewport.hitId(planePointer)
  const ids=hover?[hover]:selectionIds()
  if(ids.length)viewport.fit(new Set(ids))
  else if(highlightGrid)viewport.fit(new Set(currentGrid().blocks.map(b=>b.id)))
  else viewport.fit()
}
$('focus-selection').onclick=focusSelection
symCanvas.addEventListener('pointermove',e=>{
  planePointer=e
  if(planeStep>=0&&!e.buttons)previewPlane(e)
},true)
symCanvas.addEventListener('pointerleave',()=>{planePointer=undefined;if(planeStep>=0)previewPlane()})
document.addEventListener('pointerdown',e=>{
  if(planeStep>=0&&e.target!==symCanvas&&!(e.target as HTMLElement).closest('#cycle-symmetry,#toggle-symmetry,.key-strip'))exitPlane()
},true)
function setPlane(e:MouseEvent){
  if(planeStep<0||document.querySelector('.transform-dock'))return
  e.preventDefault();e.stopImmediatePropagation()

  const hit=planeTarget(e)
  if(!hit)return toast('请对准网格上的方块')
  const {grid,axis,value}=hit
  const remove=e.button===2
  guideGrid=grid.id
  activeGridId=grid.id
  planeStep=-1
  if(!remove)symmetricBuild=true
  updateSymmetryUI()
  viewport.setPlacementMode(placementMode);lastPlacementHover=undefined
  commit(()=>{
    grid.symmetry??={}
    if(remove)delete grid.symmetry[axis]
    else grid.symmetry[axis]=value
  },remove?'已清除 '+axis+' 面':axis+' = '+value+' · 对称建造已开启 · N 关闭')
}


function reflected(grid:Grid,b:Block,chain:Block[]=[]){
  if(!symmetricBuild||!grid.symmetry)return []
  const lookup=(block:Block)=>catalogById.get([block.type,block.subtype,grid.size].join('/'))
  const mirrors=reflectBuild(grid,b,lookup,blockExtents)
  if(!mirrors.length)return []
  const used=new Set([...grid.blocks,b].flatMap(blockCells))
  for(const next of mirrors){
    if(!allowedItem(lookup(next)!))throw Error('配对方块需要未启用的 DLC')
    for(const key of blockCells(next)){
      if(used.has(key))throw Error('镜像位置已占用 '+key+' · N 可关闭对称')
      used.add(key)
    }
  }
  const attached=[...grid.blocks,...chain,b],pending=[...mirrors]
  while(pending.length){
    const index=pending.findIndex(next=>attached.some(a=>hasAdjacentMountContact(a,next)))
    if(index<0)throw Error('镜像位置没有可用安装面 · N 可关闭对称')
    attached.push(...pending.splice(index,1))
  }
  return mirrors
}
function insertMirrors(grid:Grid,blocks:Block[]){
  for(const b of blocks){
    const next=createBlock(b.type,b.subtype,b.min,b.dimensions)
    next.forward=b.forward;next.up=b.up
    grid.blocks.push(next)
    project.components.find(c=>c.id===activeComponentId)?.blockIds?.push(next.id)
    const part=attachment(next,grid)
    if(part)createAttachment(grid,next,part)
  }
}
function previewSymmetry(result:PlacementResolution){
  let mirrors:Block[]=[]
  if(result.valid&&result.grid&&result.candidate){
    try{mirrors=reflected(result.grid,result.candidate)}
    catch(e){result.valid=false;result.reason=(e as Error).message}
  }
  if(section.current&&result.grid&&result.candidate){
    const target=result.grid.id
    if(result.valid&&section.current.hides(target,result.candidate))result.reason+=' · 放置后在剖面隐藏侧'
    if(!result.valid&&section.current.hides(target,result.candidate))result.reason+=' · 隐藏侧仍占格'
  }
  if(mirrors.length)result.reason+=' · 镜像 +'+mirrors.length
  viewport.setPlacementPreview(result.candidate,result.valid,result.grid?.id)
  viewport.showMirrorGhosts(result.grid,mirrors)
  updatePlacementReadout(result)
  return mirrors
}
function refreshPlacementCandidate() {
  if(planeStep>=0)return
  if (!placementMode) { viewport.setPlacementPreview(null,false); updatePlacementReadout(); return }
  if (!lastPlacementHover) { viewport.setPlacementPreview(null,false); updatePlacementReadout(); return }
  const result = resolvePlacementCandidate(lastPlacementHover.gridId,lastPlacementHover.blockId,lastPlacementHover.face,lastPlacementHover.cell)
  previewSymmetry(result)
}
function placeOnFace(gridId: string, targetBlockId: string | null, normal: Vec3, cell?: Vec3) {
  if (!placementMode || !allowedItem(activeCatalog)||!canBuildInPart()) return
  const result = timed('resolve',()=>resolvePlacementCandidate(gridId,targetBlockId,normal,cell))
  const mirrors=previewSymmetry(result)
  if (!result.valid || !result.candidate || !result.grid) {
    toast(result.reason)
    return
  }
  const { grid } = result, candidate = result.candidate
  const added = createBlock(activeCatalog.type,activeCatalog.subtype,candidate.min,activeCatalog.dimensions)
  added.forward = candidate.forward; added.up = candidate.up
  const part = attachment(added,grid)
  commit(() => {
    clearParts()
    grid.blocks.push(added)
    project.components.find(c=>c.id===activeComponentId)?.blockIds?.push(added.id)
    selectedBlockId = added.id; activeGridId = grid.id
    if (part) createAttachment(grid,added,part)
    insertMirrors(grid,mirrors)
    // The cursor still points at the cell that just became occupied. Clear
    // that stale hover so the successful drop does not immediately turn its
    // ghost red and look like the placement failed.
    lastPlacementHover = undefined
  }, section.current?.hides(grid.id,added)?'已放在隐藏侧，移动剖面可查看':part ? '已自动创建子网格与关节 · '+part.label : `已吸附放置 ${activeCatalog.label}`,true)
}
function removalIds(block:Block,ownerGrid?:Grid,index?:Map<string,Block>):Set<string>|undefined {
  if (!block) return
  const grid=ownerGrid??project.grids.find(g=>g.blocks.includes(block))
  if(!grid)return
  const ids=new Set([block.id])
  if(symmetricBuild&&grid.symmetry){
    try{
      const lookup=(b:Block)=>catalogById.get([b.type,b.subtype,grid.size].join('/'))
      for(const mirror of reflectBuild(grid,block,lookup,blockExtents)){
        const b=index?.get(mirror.min.join(','))
        const match=(index?(b?[b]:[]):grid.blocks).find(b=>b.type===mirror.type&&b.subtype===mirror.subtype&&
          b.min.every((v,i)=>v===mirror.min[i])&&blockExtents(b).join()===blockExtents(mirror).join())
        if(match&&!section.current?.hidden.has(match.id))ids.add(match.id)
      }
    }catch(e){toast(String(e)+' · N 可关闭对称');return}
  }
  return ids
}
function deleteBlock(block=selectedBlock()){
  if(!block)return
  const ids=removalIds(block)
  if(ids)removeBlocks(ids)
}
function deleteSelection(){
  const ids=new Set<string>()
  const blocks=new Map(project.grids.flatMap(g=>g.blocks.map(b=>[b.id,b] as const)))
  for(const id of selectionIds()){
    const block=blocks.get(id)
    const targets=block&&removalIds(block)
    if(!targets)return
    for(const target of targets)ids.add(target)
  }
  if(ids.size)removeBlocks(ids)
}
function removeBlocks(ids:Set<string>){
  if(section.current&&[...ids].some(id=>section.current!.hidden.has(id))){
    toast('选区包含剖视隐藏的方块，请先退出剖视或仅选择可见方块')
    return
  }
  const linked=(j:Joint)=>ids.has(j.baseBlockId)||!!j.topBlockId&&ids.has(j.topBlockId)
  commit(() => {
    clearParts()
    // Remove only untouched single-part child grids generated by this editor.
    const orphanIds=new Set(project.joints.filter(j=>j.autoPart && linked(j)
      && project.grids.some(g=>g.id===j.topGridId && g.blocks.length===1 && g.blocks[0].id===j.topBlockId)
      && !project.joints.some(other=>other!==j && (other.baseGridId===j.topGridId||other.topGridId===j.topGridId))).map(j=>j.topGridId))
    if(orphanIds.size){
      project.grids=project.grids.filter(g=>!orphanIds.has(g.id))
      for(const c of project.components)c.gridIds=c.gridIds.filter(id=>!orphanIds.has(id))
      if(orphanIds.has(activeGridId))activeGridId=project.joints.find(j=>j.topGridId===activeGridId)!.baseGridId
    }
    for (const grid of project.grids) grid.blocks = grid.blocks.filter((b) => !ids.has(b.id))
    project.joints = project.joints.filter((j) => !linked(j))
    selectedBlockId = undefined
    lastPlacementHover=undefined
    viewport.setPlacementPreview(null,false)
  }, '已删除 '+ids.size+' 个方块 · Ctrl+Z 撤销',viewport.lowDetail&&project.grids.length===1)
}
function activateTransform(kind:'move'|'rotate'|'copy'){
  const ids=selectionIds()
  if(!ids.length)return toast('先点选方块或组件，Ctrl 多选，Shift 拖框')
  void partTransform(kind,ids,project.components.find(c=>c.id===selectedPart))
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
    clearParts();closed.delete(component.id);isolate=null;component.gridIds.push(grid.id); activeGridId = grid.id; selectedBlockId = undefined; prepareGridTools(size)
  }, '已创建新网格')
}
const xyz=['X','Y','Z'] as const
updateSymmetryUI()
function choices(name:string,label:string,values:string[],value=values[0]):FormField{
  return {name,label,type:'select',value,options:values.map(v=>({value:v,label:v}))}
}
function workspaceGrid(p:Project){
  const children=new Set(p.joints.map(j=>j.topGridId))
  return p.grids.find(g=>g.id===p.workFrame?.gridId)??p.grids.find(g=>!children.has(g.id))??p.grids[0]
}

function frameFor(ids:string[],component?:Component):NonNullable<Component['frame']>{
  const wanted=new Set(ids)
  const reference=workspaceGrid(project)
  const g=project.grids.find(g=>g.id===component?.frame?.gridId&&g.blocks.some(b=>wanted.has(b.id)))??
    (reference?.blocks.some(b=>wanted.has(b.id))?reference:undefined)??
    project.grids.find(g=>g.blocks.some(b=>wanted.has(b.id)))??currentGrid()
  const b=g.blocks.find(b=>wanted.has(b.id))
  if(component?.frame?.gridId===g.id)return component.frame
  return {gridId:g.id,origin:b?[...b.min]:[0,0,0],forward:'Forward',up:'Up'}
}
async function editFrame(c:Component,ids:string[]){
  const f=frameFor(ids,c), wanted=new Set(ids)
  const grids=project.grids.filter(g=>g.blocks.some(b=>wanted.has(b.id)))
  const r=await showForm('组件坐标系 · '+c.name,[
    {name:'grid',label:'参考网格',type:'select',value:f.gridId,options:grids.map(g=>({value:g.id,label:g.name}))},
    ...xyz.map((a,i):FormField=>({name:a,label:'原点 '+a,type:'number',step:'0.5',value:String(f.origin[i])})),
    choices('forward','前向 −Z',Object.keys(DIRECTIONS),f.forward),
    choices('up','上向 +Y',Object.keys(DIRECTIONS),f.up)
  ],'应用','单位为格，整数指格心。坐标系随参考网格运动，不改变实体位置。')
  if(!r)return
  if(dot(DIRECTIONS[r.forward],DIRECTIONS[r.up]))return toast('前向与上向必须垂直')
  commit(()=>{c.frame={gridId:r.grid,origin:xyz.map(a=>+r[a]) as Vec3,forward:r.forward,up:r.up}})
}
async function planes(g:Grid){
  const r=await showForm('原生对称面 · '+g.name,xyz.map(a=>({name:a,label:a+' 坐标',value:String(g.symmetry?.[a]??'关')})),'保存','填整数穿过格心，半整数穿过格缝，填「关」删除。写入蓝图，执行镜像时使用。')
  if(!r)return
  const next:NonNullable<Grid['symmetry']>={}
  for(const a of xyz)if(r[a]!=='关'){
    if(!Number.isInteger(+r[a]*2)||Math.abs(+r[a])>2147483646)return toast('请填整数、半整数或「关」')
    next[a]=+r[a]
  }
  guideGrid=Object.keys(next).length?g.id:''
  commit(()=>{g.symmetry=next},'已更新对称面')
}
async function partTransform(kind:TransformOptions['kind'],ids:string[],c?:Component){
  const f=frameFor(ids,c),g=project.grids.find(g=>g.id===f.gridId)!
  const o:TransformOptions={kind,gridId:g.id,origin:f.origin}
  const right=cross(DIRECTIONS[f.forward],DIRECTIONS[f.up])
  const basis=[right,DIRECTIONS[f.up],DIRECTIONS[f.forward].map(x=>-x) as Vec3]
  cancelTransform()
  if(planeStep>=0)exitPlane()
  if(kind==='copy'||kind==='mirror'){
    const wanted=new Set(ids)
    for(const grid of project.grids)for(const b of grid.blocks)if(wanted.has(b.id)){
      const item=catalogById.get([b.type,b.subtype,grid.size].join('/'))
      if(item&&!allowedItem(item))return toast('请先勾选所需 DLC · '+item.label)
    }
  }
  stopAnimation()
  if(placementMode){
    placementMode=false;lastPlacementHover=undefined
    viewport.setPlacementMode(false);viewport.setPlacementPreview(null,false)
    renderAll(false,true)
  }
  const note=g.name+' · '+ids.length+' 块 · 原点 ('+f.origin.join(', ')+')'
  if(kind==='mirror'){
    const r=await showForm('镜像方块',[
      {name:'axis',label:'参考网格对称面',type:'select',options:xyz.map(a=>({value:a,label:a+' = '+(g.symmetry?.[a]??'未设置')})) ,value:xyz.find(a=>g.symmetry?.[a]!=null)??'X'},
      choices('mode','操作',['保留原件','翻转原件'])
    ],'镜像',note+' · 请先用「对称面」设置网格平面')
    if(!r)return
    o.axis=r.axis as typeof xyz[number];o.plane=g.symmetry?.[o.axis];o.duplicate=r.mode==='保留原件'
    if(o.plane==null)return toast('该轴未设置对称面')
    try{apply()}catch(e){toast(e instanceof Error?e.message:String(e),5500)}
    return
  }
  openTransform(viewport,ids,f,kind,(offset,axis,turn)=>{
    if(kind==='rotate'){
      const d=basis[xyz.indexOf(axis)],i=d.findIndex(v=>v!==0)
      o.axis=xyz[i];o.turns=d[i]*turn
    }else o.offset=xyz.map((_,i)=>basis.reduce((n,d,k)=>n+d[i]*offset[k],0)) as Vec3
    apply()
  })
  function apply(){
    const draft=clone(project)
    o.gridMap=new Map()
    const result=transformBlocks(draft,ids,catalog,o)
    // A saved component pivot can be on a different grid from the workspace.
    // Keep the pre-drag projection fixed if the edit carries that grid along.
    const ref=workspaceGrid(project)
    if((kind==='move'||kind==='rotate')&&ref&&ref.id!==g.id){
      const before=solvePose(project)
      const after=solvePose(draft).world.get(ref.id)
      if(after&&!after.equals(before.world.get(ref.id)!)){
        const localToView=workspaceFromWorld(project,before).multiply(after)
        draft.workFrame={gridId:ref.id,
          origin:new Vector3().setFromMatrixPosition(localToView.clone().invert()).toArray(),
          rotation:new Quaternion().setFromRotationMatrix(localToView).normalize().toArray()}
      }
    }
    let target=draft.components.find(n=>n.id===c?.id)
    if(kind==='copy'||o.duplicate){
      if(target)target=cloneBranch(draft,target,new Map(ids.map((id,i)=>[id,result[i]])))
      else{
        target={id:crypto.randomUUID(),name:'选区副本',parentId:activeComponentId,gridIds:[],blockIds:result,frame:f}
        draft.components.push(target)
      }
    }
    if(target)for(const n of branch(draft,target.id)){
      if(n===target&&!n.frame)n.frame=structuredClone(f)
      if(n.frame?.gridId===g.id)Object.assign(n.frame,transformFrame(n.frame.origin,n.frame.forward,n.frame.up,o))
      else if(n.frame){
        if(kind==='mirror')Object.assign(n.frame,transformFrame(n.frame.origin,n.frame.forward,n.frame.up,{kind:'mirror',axis:'X',plane:-.5}))
        if(o.gridMap.has(n.frame.gridId))n.frame.gridId=o.gridMap.get(n.frame.gridId)!
      }
    }
    cancelTransform()
    commit(()=>{
      project=draft
      if(target){
        if(kind==='copy'||o.duplicate)isolate=null
        selectPart(target);if(target.parentId)closed.delete(target.parentId)
      }
      else{clearParts();selectedBlockId=undefined;highlightGrid=false;for(const id of result)picked.add(id)}
    },'已变换 '+ids.length+' 块 · 请检查连接和干涉')
  }
}
async function kitArray(c:Component,ids:string[]){
  const num=(name:string,label:string,value:string):FormField=>({name,label,type:'number',step:'1',value})
  const result=await showForm('组件阵列',[
    choices('mode','形式',['线性','矩形','环形']),choices('axis','局部轴',['X','Y','Z']),
    num('n','数量（含原件）','3'),num('dx','间距（格，可负）','1'),
    choices('second','矩形第二轴',['Z','X','Y']),num('m','矩形行数','2'),num('dy','行距（格）','1'),
    choices('link','副本',['独立','关联涂装与终端参数'])
  ],'生成阵列','环形以局部原点为中心，支持 2 或 4 份。关联不改变各实例的位置、名称和结构。')
  if(!result)return
  const p=structuredClone(project),node=p.components.find(v=>v.id===c.id)!
  node.frame=frameFor(ids,c)
  arrayParts(p,node,catalog,result.mode,+result.n,+result.m,result.axis as 'X'|'Y'|'Z',result.second as 'X'|'Y'|'Z',+result.dx,+result.dy,result.link!=='独立')
  decodeProject(structuredClone(p))
  commit(()=>{project=p;if(node.parentId)closed.delete(node.parentId)},'已生成阵列')
}
function adoptKit(p:Project,target:Component){
  decodeProject(structuredClone(p))
  commit(()=>{project=p;isolate=null;selectPart(target);closed.delete(target.parentId!)},'已添加 '+target.name)
}
async function useKit(data:Project,merge:boolean,pick=false){
  const source=decodeProject(structuredClone(data))
  const parent=project.components.find(c=>c.id===activeComponentId)??project.components.find(c=>!c.parentId)!
  for(const g of source.grids)for(const b of g.blocks){
    const item=catalogById.get([b.type,b.subtype,g.size].join('/'))
    if(item&&!allowedItem(item))throw Error('需要启用 DLC · '+item.label)
  }
  if(!merge){
    const p=structuredClone(project)
    adoptKit(p,insertPart(p,source,parent.id))
    viewport.fit(new Set(members(project,activeComponentId)))
    return
  }
  const g=source.grids[0]
  if(source.grids.length!==1||source.joints.length||!g.blocks.length)throw Error('请选择单网格固定组件')
  let anchor:Vec3|undefined,face:Vec3=[0,-1,0],turn=0
  if(!pick){
    const names=['下 −Y','上 +Y','左 −X','右 +X','前 −Z','后 +Z']
    const r=await showForm('选择零件安装面',[choices('side','朝向',names)],'开始吸附','默认以该侧最外层的第一个格为锚点。按 R 旋转，点机身表面确认。')
    if(!r)return
    face=DIRECTIONS[['Down','Up','Left','Right','Forward','Backward'][names.indexOf(r.side)]]
    const k=face.findIndex(Boolean)
    for(const b of g.blocks){
      const v=[...b.min] as Vec3
      if(face[k]>0)v[k]+=blockExtents(b)[k]-1
      if(!anchor||face[k]*(v[k]-anchor[k])>0)anchor=v
    }
  }
  stopAnimation();cancelTransform();paintMode(false);terminal.close()
  if(planeStep>=0)exitPlane()
  if(placementMode)$('cancel-placement').click()
  const canvas=$('viewport'),ctrl=new AbortController(),opts={capture:true,signal:ctrl.signal}
  const hint=el('div','kit-hint')
  canvas.parentElement!.append(hint)
  const update=()=>hint.textContent=anchor?'点目标面安装 · R 旋转 '+turn*90+'° · Esc 取消':'先点选中组件的安装面 · Esc 取消'
  update()
  function close(){ctrl.abort();hint.remove();viewport.showMirrorGhosts()}
  const occupancy=new Map<string,Set<string>>()
  let previous=''
  let last:PointerEvent|undefined
  function preview(e:PointerEvent,place=false){
    last=e
    const hit=viewport.symmetryHit(e)
    const signature=hit?[hit.grid.id,hit.cell,hit.normal,turn,!!anchor].join('/'):''
    if(!place&&signature===previous)return
    previous=signature
    viewport.showMirrorGhosts();update()
    if(!hit)return
    if(!anchor){
      if(place){
        if(hit.grid.id!==g.id||!g.blocks.some(b=>b.id===hit.b.id))return toast('请点击所选组件上的安装面')
        anchor=hit.cell;face=hit.normal;update()
      }
      return
    }
    try{
      if(hit.grid.size!==g.size)throw Error('大小网格不能合并')
      const part=fitKit(source,anchor,face,hit.cell,hit.normal,turn)
      const blocks=part.grids[0].blocks
      if(!occupancy.has(hit.grid.id))occupancy.set(hit.grid.id,new Set(hit.grid.blocks.flatMap(blockCells)))
      const occupied=occupancy.get(hit.grid.id)!
      const used=new Set<string>()
      for(const b of blocks)for(const k of blockCells(b)){
        if(occupied.has(k)||used.has(k))throw Error('目标位置已占用')
        used.add(k)
      }
      const key=hit.cell.map((v,i)=>v+hit.normal[i]).join(',')
      if(!blocks.some(b=>blockCells(b).includes(key)&&hasAdjacentMountContact(hit.b,b)))throw Error('安装面不兼容')
      if(!place)return viewport.showMirrorGhosts(hit.grid,blocks,true)
      const p=structuredClone(project)
      const node=weld(p,part,hit.grid.id,pick?parent.parentId??parent.id:parent.id)
      close();adoptKit(p,node)
    }catch(err){hint.textContent=String(err)+' · R 旋转 · Esc 取消'}
  }
  window.addEventListener('pointermove',e=>{if(e.target===canvas&&!e.buttons)preview(e)},opts)
  window.addEventListener('pointerdown',e=>{
    if(e.target!==canvas){close();return}
    if(e.button===1)return
    e.stopImmediatePropagation();e.preventDefault()
    if(e.button===2)close();else preview(e,true)
  },opts)
  window.addEventListener('keydown',e=>{
    if(ctrl.signal.aborted)return
    e.preventDefault();e.stopImmediatePropagation()
    if(e.code==='Escape')close()
    if(e.code==='KeyR'){turn=(turn+1)%4;update();if(last)preview(last)}
  },opts)
  window.addEventListener('blur',close,opts)
}
function kitButtons(tools:HTMLElement,button:(host:HTMLElement,text:string,title:string,fn:()=>void)=>void,ids:string[],c?:Component){
  const fail=(e:unknown)=>toast(String(e))
  button(tools,'零件库','浏览本机零件',()=>library((p,m)=>useKit(p,m).catch(fail),toast).catch(fail))
  if(!ids.length)return
  button(tools,'存入库','保存零件到当前浏览器',async()=>{
    try{
      const data=extractPart(project,ids,c)
      const r=await showForm('保存零件',[{name:'name',label:'名称',value:data.name},{name:'category',label:'分类',value:'通用'},{name:'version',label:'版本',value:'v1'}],'保存')
      if(!r)return
      data.name=r.name;data.components.find(n=>!n.parentId)!.name=r.name
      await saveKit(data,r.category,r.version,blockExtents);toast('已存入零件库')
    }catch(e){fail(e)}
  })
  button(tools,'吸附复制','点源安装面，再点目标面，合并到目标网格',()=>{
    try{useKit(extractPart(project,ids,c),true,true).catch(fail)}catch(e){fail(e)}
  })
  if(c?.parentId)button(tools,'阵列','生成独立或关联阵列',()=>kitArray(c,ids).catch(fail))
  const chosen=new Set(ids)
  const linked=project.grids.flatMap(g=>g.blocks.filter(b=>chosen.has(b.id)&&b.link))
  if(c&&linked.length)button(tools,'同步结构','把当前末级组件的结构应用到同组副本',async()=>{
    try{
      const p=structuredClone(project)
      const count=publishShape(p,c.id,blockCells,()=>createBlock('CubeBlock','',[0,0,0]).id)
      decodeProject(structuredClone(p))
      if(await showForm('同步到 '+count+' 个副本',[],'同步','以选中组件为准，替换副本内的结构和参数，包括各副本独有的方块。可撤销。'))
        commit(()=>{project=p},'已更新 '+count+' 个副本')
    }catch(e){fail(e)}
  })
  if(linked.length)button(tools,'解除关联','解除选中方块所在的关联组件',()=>commit(()=>detachInstances(project,ids),'已解除关联'))
}

function partTools(tree:HTMLElement,button:(host:HTMLElement,text:string,title:string,fn:()=>void)=>void){
  const ids=selectionIds(), c=project.components.find(n=>n.id===selectedPart)
  const tools=el('div','part-tools')
  kitButtons(tools,button,ids,c)
  button(tools,'导入组件','从文件吸附安装或独立导入',()=>{
    const input=document.createElement('input')
    input.type='file';input.accept='.json'
    input.onchange=async()=>{
      const file=input.files?.[0];if(!file)return
      try{
        const source=decodeProject(JSON.parse(await file.text()))
        const r=await showForm('插入组件',[choices('mode','安装方式',source.grids.length===1&&!source.joints.length?['吸附安装','独立导入']:['独立导入'])])
        if(r)await useKit(source,r.mode==='吸附安装')
      }catch(e){toast(String(e))}
    }
    input.click()
  })
  if(ids.length)button(tools,'另存组件','保存当前组件或所选方块',()=>{
    try{
      const data=extractPart(project,ids,c)
      saveDownload(safeFilename(data.name)+'.sede.json',JSON.stringify(data),'application/json')
    }catch(e){toast(String(e))}
  })
  const active=project.components.find(n=>n.id===activeComponentId)
  if(active&&active.parentId!==null){
    const dest=el('span','part-dest','新方块归入 · '+active.name)
    dest.title='点击装配树中的组件切换归属，物理连接由放置面决定'
    tools.append(dest)
  }
  tools.append(el('span','',ids.length?'已选 '+ids.length+' 块':'Ctrl 多选 · Shift 框选'))
  const grid=frameFor(ids,c)
  button(tools,'对称面','设置原生网格对称面',()=>planes(project.grids.find(g=>g.id===grid.gridId)!))
  if(guideGrid||project.grids.some(g=>g.id===grid.gridId&&Object.keys(g.symmetry??{}).length)){
    button(tools,guideGrid?'隐藏平面':'显示平面','切换对称面预览',()=>{
      guideGrid=guideGrid?'':grid.gridId
      viewport.showPlanes(project.grids.find(g=>g.id===guideGrid));renderTree()
    })
  }
  if(ids.length){
    if(!c){
      button(tools,'建组件','将所选方块建为组件',()=>addComponent(ids))
      button(tools,'归入…','重新分配所选方块',async()=>{
        const r=await showForm('归入组件',[{name:'target',label:'目标组件',type:'select',options:project.components.map(n=>({value:n.id,label:n.name}))}])
        const dest=project.components.find(n=>n.id===r?.target)
        if(dest)commit(()=>{assignParts(project,dest,ids);selectPart(dest)})
      })
    }else button(tools,'局部轴','设置组件原点和朝向',()=>editFrame(c,ids))
    for(const [kind,label] of Object.entries({move:'移动',rotate:'旋转',copy:'复制',mirror:'镜像'}))
      button(tools,label,label+'所选方块',()=>partTransform(kind as TransformOptions['kind'],ids,c))
  }
  tree.append(tools)
}

async function addComponent(ids:string[]=[]) {
  const result = await showForm('新建组件', [{name:'name',label:'组件名称',value:`组件 ${project.components.length + 1}`}], '创建组件')
  if (!result) return
  const name = result.name.trim()
  if(!name)return
  commit(() => {
    const component: Component = { id: crypto.randomUUID(), name, parentId: activeComponentId, gridIds: [] }
    closed.delete(activeComponentId); mechanical=false; project.components.push(component); activeComponentId = component.id
    if(ids.length){component.frame=frameFor(ids);assignParts(project,component,ids)}
    selectPart(component)
  }, '已创建组件')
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
  const preferredBase = availableBases.find(x=>x.block.id===selectedBlockId) ?? availableBases.find((x) => x.grid.id === activeGridId) ?? availableBases[0]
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
    const def=catalogById.get(`${baseBlock.type}/${baseBlock.subtype}/${baseGrid.size}`)
    const [minDisplacement, maxDisplacement] = (top.size==='Small' && def?.smallTravelRange) || def?.travelRange || rotorDisplacementRange(baseBlock.subtype)
    if (displacement < minDisplacement || displacement > maxDisplacement) return toast(`原版 ${baseBlock.subtype} 的 Rotor Displacement 范围为 ${minDisplacement} 至 ${maxDisplacement} m。`)
  }
  commit(() => {
    const joint: Joint = {
      id: crypto.randomUUID(), name: result.name || (jointKind === 'hinge' ? '铰链' : jointKind === 'piston' ? '活塞' : '转子'), kind:jointKind,
      baseGridId: baseGrid.id, topGridId: top.id, baseBlockId: baseBlock.id, topBlockId: topBlock.id,
      axis: DIRECTIONS[baseBlock.up] ?? [0, 1, 0], pivot: jointPivot(baseGrid, baseBlock),
      drive:false, min, max, angle: Math.max(min, Math.min(max, 0)), referenceAngle: 0, displacement, referenceDisplacement:displacement, fixed: Math.abs(max - min) < 1e-7,
    }
    project.joints.push(joint)
  }, '已添加运动学连接（原生物理连接未校验）')
}

async function capturePose(keyframe: boolean) {
  if (!project.joints.some(defined)) return toast('请先选中机械基座或顶件，勾选要记录的关节。')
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
    project.poses.push({ name:result.name, frame:targetFrame, ...captureChannels(project) })
    project.poses.sort((a, b) => a.frame - b.frame)
  }, keyframe ? '已保存动画关键帧' : '已保存姿态')
}
function applyPose(pose: Pose) {
  commit(() => {
    applyChannels(project,[pose],pose.frame)
    frame = pose.frame
  }, `已应用姿态：${pose.name}`)
}
function setFrame(f: number) {
  frame=f
  applyChannels(project,project.poses,frame)
  updateJointReadouts()
}
function updateJointReadouts() {
  viewport.setAngles({})
  const map = new Map(project.joints.map(j=>[j.id,j]))
  for (const card of document.querySelectorAll<HTMLElement>('[data-link]')) {
    const j=map.get(card.dataset.link!)
    if(!j) continue
    for (const input of card.querySelectorAll<HTMLInputElement>('[data-value]')) {
      const v=input.dataset.value==='angle'?j.angle:j.displacement
      if(input!==document.activeElement || input.type==='range') input.value=String(+v.toFixed(6))
    }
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
    toast(`动画已在第 ${Math.floor(f)} 帧停下：发现新的干涉候选，请查看碰撞包络。`, 5000)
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
  redoStack.push(clone(project)); clearParts();project = prev; selectedBlockId = undefined; persistRecovery(); renderAll(false)
}
function redo() {
  const next = redoStack.pop(); if (!next) return
  undoStack.push(clone(project)); clearParts();project = next; selectedBlockId = undefined; persistRecovery(); renderAll(false)
}

function prepareGridTools(size:Grid['size']) {
  activeCatalog=catalog.find(i=>i.size===size && i.subtype===size+'BlockArmorBlock')
    ?? STARTER_CATALOG.find(i=>i.size===size)!
  placementMode=false
  placementMountFace=undefined
  placementMountFaceAuto=true
  placementRotationSteps=0
  placementAxisFrame=identityPlacementFrame()
  lastPlacementHover=undefined
  highlightGrid=false
  viewport.setPlacementMode(false)
  viewport.setPlacementPreview(null,false)
}

async function startNewProject() {
  const result = await showForm('新建设计工程', [{name:'name',label:'工程名称',value:'未命名设计'},
    {name:'size',label:'主网格尺寸',type:'select',value:currentGrid()?.size ?? 'Large',options:[
      {value:'Large',label:'大型网格 · 每格 2.5 米'},
      {value:'Small',label:'小型网格 · 每格 0.5 米'}
    ]}], '开始设计', '开始后会替换当前编辑会话。请先使用“保存工程”保留需要的修改。')
  if (!result) return
  resetAssemblyView(); project = newProject(result.size==='Small'?'Small':'Large'); prepareGridTools(project.grids[0].size); project.name = result.name || '未命名设计'
  selectedBlockId = undefined; activeGridId = project.grids[0].id; activeComponentId = project.components[0].id
  undoStack = []; redoStack = []; frame = 0; playing = false
  persistRecovery(); renderAll(true); toast(project.grids[0].size==='Small'?'已创建小型网格工程':'已创建大型网格工程')
}

$('new-project').addEventListener('click', startNewProject)

function refreshProjectGeometry(){
    let sized = 0
    for (const grid of project.grids) for (const block of grid.blocks) {
      // Legacy editor blocks used zero for unpainted grey. Native zero is red.
      if (!block.nativeXml && !block.colorHex && !block.color?.some(Boolean)) block.color = [0,-0.8,0]
      if (!block.nativeXml && block.colorHex && (!block.color || colorMaskToHex(block.color) !== block.colorHex)) block.color = hexToColorMask(block.colorHex)
      block.colorHex = colorMaskToHex(block.color ?? [0,-0.8,0])
      // Older imports substituted UnknownBlock for empty vanilla subtypes.
      if(block.subtype==='UnknownBlock' && /^(LargeGatlingTurret|LargeMissileTurret|SmallGatlingGun)$/.test(block.type) &&
        block.nativeXml && !/<SubtypeName\b[^>]*>\s*[^<\s]/i.test(block.nativeXml))block.subtype=''
      const definition = catalogById.get(`${block.type}/${block.subtype}/${grid.size}`)
      if (definition?.dimensions) { block.dimensions = [...definition.dimensions]; sized++ }
    }
    for (const joint of project.joints) {
      const baseGrid = project.grids.find((g) => g.id === joint.baseGridId)
      const baseBlock = baseGrid?.blocks.find((b) => b.id === joint.baseBlockId)
      if (!baseGrid || !baseBlock) continue
      joint.axis = DIRECTIONS[baseBlock.up] ?? [0,1,0]
      const child=joint.kind==='wheel'?project.grids.find(g=>g.id===joint.topGridId):undefined
      const wheel=child?.blocks.find(b=>b.id===joint.topBlockId)
      const pivot=jointPivot(baseGrid,baseBlock,wheel)
      if(child && wheel && joint.autoPart && !baseBlock.nativeXml && /^SmallSuspension3x3(mirrored)?$/i.test(baseBlock.subtype)){
        const delta=new Vector3(...pivot).sub(new Vector3(...joint.pivot))
        if(Math.abs(delta.dot(new Vector3(...joint.axis))-.2498633)<.0001){
          delta.applyQuaternion(new Quaternion(...baseGrid.quaternion))
          child.position=new Vector3(...child.position).add(delta).toArray()
        }
      }
      joint.pivot=pivot
    }
    return sized
}

async function applyLocalCatalog(files: LocalDefinition[], assets: Map<string, NativeAssetReader>, selectedRoot: string,collisions:Record<string,import("./collision.ts").Part[]>) {
  const nextVariants=new Map<string,string[]>()
  const discovered = new Map<string, CatalogItem>()
  const masses=new Map<string,number>()
  const discoveredSkins = new Set<string>()
  const skinMaps=new Map<string,string>()
  const direct = (parent: Element, tag: string) => Array.from(parent.children).find((node) => node.localName === tag) ?? null
  try {
    for (const file of files) {
      const doc = new DOMParser().parseFromString(await file.text(), 'application/xml')
      for(const group of doc.querySelectorAll('BlockVariantGroup > Blocks')){
        const ids=Array.from(group.children,b=>[b.getAttribute('Type')?.replace(/^MyObjectBuilder_/,'')??'',b.getAttribute('Subtype')??''].join('/'))
        for(const id of ids)nextVariants.set(id,ids)
      }
      for(const c of doc.querySelectorAll('Definitions > Components > Component')){
        const id=c.querySelector('Id > SubtypeId')?.textContent?.trim()
        const kg=Number(c.querySelector('Mass')?.textContent)
        if(id&&kg>0)masses.set(id,kg)
      }
      for (const assetModifier of Array.from(doc.getElementsByTagName('AssetModifier'))) {
        const id = direct(assetModifier, 'Id')
        const subtype = id?.getAttribute('Subtype') ?? direct(id ?? assetModifier, 'SubtypeId')?.textContent?.trim() ?? ''
        if(subtype)for(const t of assetModifier.querySelectorAll('Textures Texture')){
          const file=t.getAttribute('Filepath')
          if(!file)continue
          discoveredSkins.add(subtype)
          skinMaps.set([subtype,t.getAttribute('Location'),t.getAttribute('Type')].join('|').toLowerCase(),file)
        }
      }
      for (const definition of Array.from(doc.getElementsByTagName('Definition'))) {
        const id = direct(definition, 'Id')
        if (!id) continue
        const type = (id.getAttribute('Type') ?? direct(id, 'TypeId')?.textContent?.trim() ?? '').replace(/^MyObjectBuilder_/, '')
        const subtype = id.getAttribute('Subtype') ?? direct(id, 'SubtypeId')?.textContent?.trim() ?? direct(definition, 'SubtypeName')?.textContent?.trim() ?? ''
        if (!type || (!subtype && !/^(LargeGatlingTurret|LargeMissileTurret|SmallGatlingGun)$/.test(type))) continue
        const sizeValue = direct(definition, 'CubeSize')?.textContent?.trim().toLowerCase()
          ?? direct(definition, 'GridSize')?.textContent?.trim().toLowerCase()
          ?? ''
        if (sizeValue !== 'small' && sizeValue !== 'large') continue
        const size = sizeValue === 'small' ? 'Small' : 'Large'
        const display = direct(definition, 'DisplayName')?.textContent?.trim() ?? ''
        const sizeNode = direct(definition, 'Size')
        const dimensions = sizeNode ? ['x','y','z'].map((axis) => Number(sizeNode.getAttribute(axis) ?? direct(sizeNode,axis.toUpperCase())?.textContent ?? '1')) as Vec3 : undefined
        if (dimensions?.some((n) => !Number.isInteger(n) || n < 1)) continue
        const modelPath = direct(definition,'Model')?.textContent?.trim().replaceAll('\\','/') || undefined
        const modelOffsetNode = direct(definition,'ModelOffset')
        const modelOffset = modelOffsetNode ? ['x','y','z'].map((axis) => Number(modelOffsetNode.getAttribute(axis) ?? direct(modelOffsetNode,axis.toUpperCase())?.textContent ?? '0')) as Vec3 : undefined
        if (modelOffset?.some((n) => !Number.isFinite(n))) continue
        const cubeDefinition = direct(definition,'CubeDefinition')
        const sides = cubeDefinition ? direct(cubeDefinition,'Sides') : null
        const patterns=sides?Array.from(sides.children).filter(n=>n.localName==='Side').map(n=>[Number(n.getAttribute('PatternWidth'))||1,Number(n.getAttribute('PatternHeight'))||1]):undefined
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
        // Omitted MountPoints covers all walls. An explicitly empty list is intentional.
        const mountFaces:MountFace[]=listedFaces===undefined ? ['Down','Up','Forward','Backward','Left','Right']
          : [...new Set(listedPoints!.filter(p=>p.enabled).map(p=>p.face))]
        const key = `${type}/${subtype}/${size}`
        const icon=direct(definition,'Icon')?.textContent?.trim().replaceAll('\\','/').toLowerCase()
        const tileName=cubeDefinition ? direct(cubeDefinition,'CubeTopology')?.textContent?.trim() : undefined
        const dlcs=Array.from(definition.children).filter(n=>n.localName==='DLC').map(n=>n.textContent?.trim()||'').filter(Boolean)
        const pair=direct(definition,'BlockPairName')?.textContent?.trim()||display||undefined
        const rotorPart=direct(definition,'RotorPart')?.textContent?.trim()
        const readRange = (suffix:string): [number,number]|undefined => {
          const a=Number(direct(definition,'RotorDisplacementMin'+suffix)?.textContent)
          const b=Number(direct(definition,'RotorDisplacementMax'+suffix)?.textContent)
          return Number.isFinite(a+b) && b>a ? [a,b] : undefined
        }
        const low=Number(direct(definition,'MinHeight')?.textContent)
        const high=Number(direct(definition,'MaxHeight')?.textContent)
        const heightRange:[number,number]|undefined=Number.isFinite(low)&&Number.isFinite(high)&&low<high?[low,high]:undefined
        discovered.set(key, { heightRange,spec:readSpecs(definition),travelRange:readRange(''),smallTravelRange:readRange('Small'), collision:modelPath?collisions[normalizeNativeMwmPath(modelPath)]:undefined, pair,rotorPart,mirroring:Object.fromEntries(["X","Y","Z","Block"].map(k=>[k,direct(definition,"Mirroring"+k)?.textContent?.trim()])),dlcs, icon, topology:tileName, label: gameLabels[display]?.replace(/-[a-z]{2,12}-(?=\s|$)/ig,'') || (display && !display.startsWith('DisplayName_') ? display : subtype), type, subtype, size, dimensions, mountFaces, mountPoints:listedPoints, modelPath, modelOffset, patterns,sideModels:sideModels?.length ? sideModels : undefined })
      }
    }
    if(!discovered.size)throw new Error('未识别到有效方块定义，请检查 Content 版本和目录。')
    const markers=new Map<string,ReturnType<typeof parseNativeDummies>>()
    for(const item of discovered.values()){
      if(item.spec)finishSpecs(item.spec,masses)
      if(!item.modelPath || (!item.spec?.ion&&!['MotorSuspension','Wheel','Drill'].includes(item.type)))continue
      const path=normalizeNativeMwmPath(item.modelPath)
      const asset=assets.get(path)
      if(!asset)continue
      try{
        const nodes=markers.get(path)??parseNativeDummies(await asset.arrayBuffer())
        markers.set(path,nodes)
        if(item.spec?.ion){
          for(const {name,matrix:m} of nodes)if(/^thruster_flame/i.test(name)){
            item.spec.nozzles.push({offset:m.slice(12,15) as Vec3,radius:Math.max(Math.hypot(...m.slice(0,3)),Math.hypot(...m.slice(4,7)))/2})
          }
        }else if(item.type==='Wheel'){
          const hub=nodes.find(d=>/^wheel\d*$/i.test(d.name))
          if(hub)item.motorAnchor=hub.matrix.slice(12,15) as Vec3
        }else if(item.type==='MotorSuspension'){
          const motor=nodes.find(d=>/^electric_motor/i.test(d.name))
          if(motor)item.motorAnchor=motor.matrix.slice(12,15) as Vec3
        }else{
          item.drillParts=nodes.filter(d=>/^subpart_/i.test(d.name)&&/^[a-z0-9_]+(?:\.mwm)?$/i.test(d.file))
            .map(d=>({path:normalizeNativeMwmPath(path.slice(0,path.lastIndexOf('/')+1)+d.file),matrix:d.matrix}))
        }
      }catch(error){console.warn('无法读取机械模型定位点',path,error)}
    }
    variants=nextVariants
    localGameAssets=assets
    const merged = new Map<string, CatalogItem>()
    for (const item of [...STARTER_CATALOG, ...discovered.values()]) merged.set(`${item.type}/${item.subtype}/${item.size}`, item)
    catalog = [...merged.values()].sort((a, b) => a.label.localeCompare(b.label))
    try{
      const blocks=catalog.map(({modelPath,sideModels,drillParts,collision,icon,...data})=>data)
      if(sessionStore===localStorage){
        const cache=await caches.open('sede.definitions.v1')
        await cache.put('/offline/block-index',Response.json({blocks,variants:[...variants],categories}))
      }
    }catch{ /* private mode or storage quota */ }
    viewport.skinMaps=skinMaps
    localGameSkins = [...discoveredSkins].sort((a,b) => a.localeCompare(b))
    activeCatalog=catalog.find(it=>libraryKey(it)===libraryKey(activeCatalog)) ?? STARTER_CATALOG[0]
    syncPacks()
    buildGroups()
    const sized=refreshProjectGeometry()
    $('content-state').textContent=files.length?'已载入 '+discovered.size+' 种方块':'无定义'
    $('asset-library-title').textContent = files.length ? '已选择本机游戏文件' : '本机资源未识别'
    $('asset-library-status').textContent = files.length
      ? `${selectedRoot} · ${files.length} 个文件、${discovered.size} 个方块、${packs.length} 个 DLC、${localGameAssets.size} 个 MWM/DDS；原版模型和贴图按需加载 · ${viewport.getNativeTextureStatus()}`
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
  $('content-state').textContent='正在读取…'
  $('asset-library-title').textContent = '正在读取本机资源'
  try {
    const content = await openLocalContent(root)
    ;($('content-path') as HTMLInputElement).value = content.root
    categories=content.categories ?? []
    gameLabels=content.labels ?? {}
    registerLabels(gameLabels,content.englishLabels)
    await applyLocalCatalog(content.documents,content.assets,content.root,content.collisions)
  } catch (error) {
    $('content-state').textContent='未连接 · 展开检查'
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
$('add-component').addEventListener('click', ()=>addComponent())
$('undo').addEventListener('click', undo); $('redo').addEventListener('click', redo)
$('move-part').onclick=()=>activateTransform('move')
$('turn-part').onclick=()=>activateTransform('rotate')
$('copy-block').onclick=()=>activateTransform('copy'); $('rotate-block').addEventListener('click', () => rotatePlacement()); $('placement-face').addEventListener('click', () => cyclePlacementMountFace()); $('delete-block').addEventListener('click', () => deleteSelection())
for (const [id,axis] of [['rotate-x','x'],['rotate-y','y'],['rotate-z','z']] as const) {
  const button = document.getElementById(id)
  button?.addEventListener('click', () => rotatePlacementAxis(axis,1))
}
$('export-view').onclick=async()=>{
  const button=$('export-view') as HTMLButtonElement
  button.disabled=true
  try{
    const name=safeFilename(project.name)+'-视窗.png'
    saveDownload(name,await viewport.capturePNG(),'image/png')
    toast('已生成 '+name)
  }catch(e){
    toast(e instanceof Error?e.message:'视窗图片导出失败')
  }finally{button.disabled=false}
}
$('fit-view').addEventListener('click', () => viewport.fit())
import {hasTerminal,terminalIndex,filterTerminal,type Entry} from './terminal-index.ts'
const terminal=$('terminal') as HTMLDialogElement
document.querySelector('main.workspace')!.append(terminal)
terminal.querySelector('.term-side')!.prepend($('terminal-title'))
$('terminal-title').textContent='控制终端'
$('term-close').textContent='退出 Esc'
const termSearch=$('term-search') as HTMLInputElement
termSearch.placeholder='搜索方块 · Ctrl+F'
termSearch.title='按名称、类型或网格搜索，Enter 选择第一项'
termSearch.setAttribute('aria-keyshortcuts','Control+F')
const termGrid=$('term-grid') as HTMLSelectElement
const termKind=$('term-kind') as HTMLSelectElement
const termList=$('term-list')
import './terminal-ui.css'
import {groupPanel} from './terminalGroups.ts'
import {terminalFields} from './terminalFields.ts'
const opacityControl=el('label','menu-alpha','背景')
const slider=document.createElement('input')
const opacityValue=el('output')
slider.type='range';slider.min='15';slider.max='100';slider.value='82'
slider.setAttribute('aria-label','菜单背景不透明度')
try{slider.value=sessionStore.getItem('sede.menu.alpha')??'82'}catch{}
function applyOpacity(){
  opacityValue.textContent=slider.value+'%'
  document.documentElement.style.setProperty('--menu-alpha',String(Number(slider.value)/100))
}
slider.oninput=applyOpacity
slider.onchange=()=>{try{sessionStore.setItem('sede.menu.alpha',slider.value)}catch{}}
applyOpacity()
opacityControl.append(slider,opacityValue)
$('term-close').before(opacityControl)
const gridEdit=el('button','btn quiet','网格属性')
termGrid.after(gridEdit)
const refreshGridOptions=(value='')=>{
  termGrid.replaceChildren(new Option('全部网格',''),...project.grids.map((g,i)=>new Option((i+1)+' · '+g.name,g.id)))
  termGrid.value=value
}
function indexTerminal(){
  termRows=terminalIndex(project,(b,g)=>catalogById.get([b.type,b.subtype,g.size].join('/'))?.label||b.subtype)
}
function gridDetails(){
  const g=project.grids.find(g=>g.id===termGrid.value)??currentGrid()
  if(!g)return
  const pane=$('term-detail')
  const form=document.createElement('form')
  form.className='term-grid-form'
  const label=el('label','','网格名称')
  const name=document.createElement('input')
  name.value=g.name;name.required=true
  label.append(name)
  const station=el('label')
  const checkbox=document.createElement('input')
  checkbox.type='checkbox';checkbox.checked=!!g.isStatic
  station.append(checkbox,' 空间站（静态网格）')
  const save=el('button','btn primary','保存网格设置')
  const close=el('button','btn quiet','返回方块') as HTMLButtonElement
  close.type='button';close.onclick=drawDetails
  form.append(el('strong','','网格属性 · '+g.size+' · '+g.blocks.length+' 方块'),label,station,
    el('p','','仅设置本物理网格的 IsStatic。可动子网格建议保持动态。粘贴时的实际静态状态取决于游戏规则。'),save,close)
  form.onsubmit=e=>{
    e.preventDefault()
    if(!name.value.trim()){name.focus();return}
    const id=termGrid.value
    if(g.name!==name.value.trim()||!!g.isStatic!==checkbox.checked){
      markChange()
      g.name=name.value.trim()
      if(!!g.isStatic!==checkbox.checked)g.isStatic=checkbox.checked
      persistRecovery();indexTerminal();refreshGridOptions(id);filterRows()
      renderAll(false,true);renderJoints()
    }
    gridDetails()
    $('term-detail').append(el('p','','已保存 · '+g.name))
  }
  pane.replaceChildren(form)
}
gridEdit.onclick=gridDetails
const groupsEdit=el('button','btn quiet','方块组')
gridEdit.after(groupsEdit)
function showGroups(){
  const grid=project.grids.find(g=>g.id===termGrid.value)??currentGrid()
  if(!grid)return
  const pane=$('term-detail')
  groupPanel(pane,grid,termRows,fn=>{markChange();fn();persistRecovery();filterRows()},drawDetails)
  pane.querySelector('div')!.classList.add('term-groups')
  pane.scrollTop=0
}
groupsEdit.onclick=showGroups
function revealSelected(){
  const index=termMatches.findIndex(r=>r.block.id===selectedBlockId)
  if(index>=termLimit){termLimit=index+1;drawRows()}
  termList.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'})
}
let termRows:Entry[]=[],termMatches:Entry[]=[],termLimit=80
function renameBlock(b:Block,name:string) {
  b.name=name.trim()||b.subtype
  for(const link of project.joints) if(link.baseBlockId===b.id) link.name=b.name
}
function chooseEntry(row:Entry) {
  if(placementMode)$('cancel-placement').click()
  clearParts();selectedBlockId=row.block.id
  activeGridId=row.grid.id
  highlightGrid=true
  renderAll(false,true)
  for(const [i,button] of Array.from(termList.querySelectorAll('button')).entries()){
    if(i<termLimit)button.setAttribute('aria-pressed',String(termMatches[i]?.block.id===selectedBlockId))
  }
  drawDetails()
  revealSelected()
  $('term-detail').scrollTop=0
}
function drawRows() {
  const offset=termList.scrollTop
  termList.replaceChildren()
  for(const entry of termMatches.slice(0,termLimit)){
    const {grid,block,title}=entry
    const button=el('button','',block.name) as HTMLButtonElement
    button.setAttribute('aria-pressed',String(block.id===selectedBlockId))
    button.append(el('small','',[block.showInTerminal===false?'隐藏':'',block.enabled===false?'已关闭':'',title,grid.name,'('+block.min.join(', ')+')'].filter(Boolean).join(' · ')))
    button.onclick=()=>chooseEntry(entry)
    button.ondblclick=()=>viewport.focusBlock(block.id)
    button.title=block.name+' · 双击聚焦'
    termList.append(button)
  }
  if(termLimit<termMatches.length){
    const more=el('button','','显示更多')
    more.onclick=()=>{termLimit+=80;drawRows()}
    termList.append(more)
  }
  if(!termMatches.length)termList.append(el('p','empty-joints','没有匹配的终端方块。可检查筛选条件或显示隐藏项。'))
  termList.scrollTop=offset
}
function filterRows() {
  termMatches=filterTerminal(termRows,termSearch.value,termKind.value,termGrid.value,$('term-hidden').getAttribute('aria-pressed')==='true')
  termLimit=80
  termList.scrollTop=0
  $('term-count').textContent=termMatches.length+' 个结果 · 回车选中第一项'
  drawRows()
}
const foldedTerminal=new Set<string>()
function terminalSection(title:string){
  const section=document.createElement('details')
  section.open=!foldedTerminal.has(title)
  section.append(el('summary','',title))
  section.ontoggle=()=>{if(section.isConnected){if(section.open)foldedTerminal.delete(title);else foldedTerminal.add(title)}}
  return section
}
function drawDetails() {
  if(!terminal.open)return
  const pane=$('term-detail'), pos=pane.scrollTop
  const row=termMatches.find(r=>r.block.id===selectedBlockId)
  viewport.markTerminal(row?.block.id)
  pane.replaceChildren()
  if(!row){pane.append(el('p','','选择左侧方块查看参数。可输入“左肩 转子”等多个关键词。'));return}
  const {block:b,grid:g,joint:j}=row
  const header=el('div','term-heading')
  const locate=el('button','btn quiet','在视窗中定位')
  locate.onclick=()=>viewport.focusBlock(b.id)
  header.append(el('strong','',row.title),locate)
  pane.append(header,el('p','',g.name+' · '+g.size+' · ('+b.min.join(', ')+') · '+b.subtype))
  const form=document.createElement('form')
  form.className='term-bar term-name'
  const name=document.createElement('input')
  name.value=b.name;name.setAttribute('aria-label','游戏自定义名称')
  const save=el('button','btn primary','应用名称')
  form.append(name,save)
  form.onsubmit=e=>{
    e.preventDefault()
    if(!name.value.trim()){name.focus();return}
    markChange();renameBlock(b,name.value);persistRecovery()
    renderAll(false,true);renderJoints()
    filterRows()
    if(!termMatches.includes(row)){termSearch.value='';filterRows()}
    const index=termMatches.indexOf(row)
    if(index>=termLimit){termLimit=index+1;drawRows()}
    drawDetails()
    $('term-list').querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'})
  }
  const basic=terminalSection('基本设置')
  basic.append(form)
  pane.append(basic)
  if(row.functional){
    const toggle=(key:'enabled'|'showInTerminal'|'showOnHUD',text:string)=>{
      const label=el('label','drive-toggle')
      const input=document.createElement('input')
      input.type='checkbox';input.checked=b[key]??key!=='showOnHUD'
      input.onchange=()=>{markChange();b[key]=input.checked;persistRecovery();filterRows()}
      label.append(input,text);basic.append(label)
    }
    if(row.switchable)toggle('enabled','启用方块（游戏设置）')
    toggle('showInTerminal','在终端中显示')
    toggle('showOnHUD','在游戏 HUD 显示')
  }
  if(j){
    const mechanics=terminalSection('机械参数')
    const card=jointCard(j,true)
    const cad=terminalSection('CAD 运动学')
    for(const item of card.querySelectorAll('.drive-toggle'))cad.append(item)
    mechanics.append(card)
    pane.append(mechanics)
    if(cad.childElementCount>1)pane.append(cad)
  }
  const settings=terminalSection('运行参数')
  terminalFields(settings,b,fn=>{markChange();fn();persistRecovery()},!!j?.fixed, j?.kind==='wheel')
  if(settings.childElementCount>1)pane.append(settings)
  pane.scrollTop=pos
}
function syncTerminal(){
  if(!terminal.open)return
  indexTerminal()
  refreshGridOptions(project.grids.some(g=>g.id===termGrid.value)?termGrid.value:'')
  filterRows();drawDetails();revealSelected()
}
function openTerminal() {
  paintMode(false)
  if(terminal.open){terminal.close();return}
  stopAnimation()
  if(placementMode)$('cancel-placement').click()
  indexTerminal()
  refreshGridOptions()
  termSearch.value='';termKind.value='functional'
  terminal.show();filterRows();drawDetails();revealSelected();terminal.focus()
}
$('open-terminal').onclick=openTerminal
$('term-close').onclick=()=>terminal.close()
terminal.onclose=()=>{if(terminal.open)return;viewport.markTerminal();termRows=[];termMatches=[];termList.replaceChildren();$('term-detail').replaceChildren()}
termSearch.oninput=filterRows
termSearch.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing&&termMatches.length)chooseEntry(termMatches[0])}
termKind.onchange=filterRows
termGrid.onchange=()=>{filterRows();if($('term-detail').querySelector('.term-groups'))showGroups();else if($('term-detail').querySelector('.term-grid-form'))gridDetails()}
$('term-hidden').onclick=()=>{
  const b=$('term-hidden')
  b.setAttribute('aria-pressed',String(b.getAttribute('aria-pressed')!=='true'));filterRows();drawDetails()
}

const cancelPlacement = document.getElementById('cancel-placement')
cancelPlacement?.addEventListener('click', () => { placementMode = false; placementMountFace = undefined; placementRotationSteps = 0; placementAxisFrame = identityPlacementFrame(); lastPlacementHover = undefined; viewport.setPlacementMode(false); viewport.setPlacementPreview(null,false); renderAll(false) })
$('clear-selection').onclick=()=>{clearParts()
  highlightGrid=false; selectedBlockId=undefined; placementMode=false
  viewport.setPlacementMode(false);viewport.setPlacementPreview(null,false)
  renderAll(false,true)
}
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
    project = data; resetAssemblyView(); refreshProjectGeometry(); selectedBlockId = undefined; activeGridId = data.grids[0]?.id; activeComponentId = data.components[0]?.id
    undoStack = []; redoStack = []; frame = 0; renderAll(true); toast('工程已打开')
  } catch (error) { toast(error instanceof Error ? error.message : '工程文件读取失败') }
  ;(e.target as HTMLInputElement).value = ''
})
$('file-blueprint').addEventListener('change', async (e) => {
  const file = (e.target as HTMLInputElement).files?.[0]; if (!file) return
  try {
    project = importBlueprint(await file.text(), file.name, catalog); resetAssemblyView(); refreshProjectGeometry(); selectedBlockId = undefined
    activeGridId = project.grids[0]?.id; activeComponentId = project.components[0]?.id
    undoStack = []; redoStack = []; frame = 0; renderAll(true); toast(`蓝图已导入：${project.grids.length} 网格 / ${project.joints.length} 连接 · ${project.joints.filter(defined).length} 关节`)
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
  panel.innerHTML = `<button class="btn quiet close">关闭</button><span class="eyebrow">VALIDATION SCOPE</span><h2>当前工程的校验范围</h2><p><b>已实现：</b>本地 XML 解析、已知网格和方块编辑、原 XML 未知字段保留、同网格 MountPoint 安装区域重叠与基本掩码检查、多网格关节树运动学、姿态与关键帧插值。</p><p><b>未实现：</b>全部方块的原版碰撞体和游戏保存重载验证。青色包络来自本机 Havok 数据，橙色为估算。圆角线框近似显示，检测包含碰撞边距。关节两侧的原生连接结果仍需游戏确认。</p><p>固定转子或铰链姿态应设置相等限位、目标速度为零，RotorLock 保持关闭。SEDE 当前不会启动游戏。</p>`
  modal.append(panel); document.body.append(modal); panel.querySelector('button')!.addEventListener('click', () => modal.remove()); modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove() })
})
const paint=paintPanel(()=>[...new Set(['Clean_Armor','Battered_Armor','Hazard_Armor','Plastic','CarbonFibre_Armor','Wartorn','Dust_Armor',...localGameSkins])],mode=>{
  const ids=new Set(selectionIds())
  coat(mode==='grid'?currentGrid().blocks:project.grids.flatMap(g=>g.blocks.filter(b=>ids.has(b.id))))
})
paint.watchPalette(section.palette)
function coat(blocks:Block[]){
  if(!blocks.length)return toast('未选中方块')
  commit(()=>{for(const b of blocks)paint.paint(b)},'已涂装 '+blocks.length+' 个方块')
}
function paintRadius(e:MouseEvent|KeyboardEvent){
  return e.altKey?-1:e.ctrlKey&&e.shiftKey?Infinity:e.shiftKey?2:e.ctrlKey?1:0
}
function paintRange(id:string,radius:number){
  const grid=project.grids.find(g=>g.blocks.some(b=>b.id===id))
  const target=grid?.blocks.find(b=>b.id===id)
  if(!grid||!target)return []
  if(radius<=0)return [target]
  if(radius===Infinity)return grid.blocks
  return grid.blocks.filter(b=>b.min.every((x,i)=>Math.abs(x-target.min[i])<=radius))
}
let brushRadius=0
function brushKeys(e:KeyboardEvent){
  const radius=paintRadius(e)
  if(radius===brushRadius)return
  brushRadius=radius
  viewport.refreshPaintHover()
}
window.addEventListener('keydown',brushKeys,true)
window.addEventListener('keyup',brushKeys,true)
window.addEventListener('blur',()=>{brushRadius=0;viewport.previewColor()})
$('viewport').addEventListener('pointermove',e=>{brushRadius=paintRadius(e)},true)
viewport.setOnHover(id=>{
  if(!viewport.paintEnabled)return
  if(!id||brushRadius<0||!paint.preview)return viewport.previewColor()
  viewport.previewColor(id+':'+brushRadius,paint.preview,()=>brushRadius===0?[id]:paintRange(id,brushRadius).map(b=>b.id))
})
function paintMode(on:boolean){
  viewport.paintEnabled=on
  viewport.previewColor()
  if(on){
    terminal.close()
    if(planeStep>=0)exitPlane()
    cancelTransform()
    if(placementMode)$('cancel-placement').click()
    paint.open()
  }else paint.pane.hidden=true
  $('open-paint').setAttribute('aria-pressed',String(on))
  updatePlacementReadout()
  mouseHelp()
}
$('open-paint').onclick=()=>paintMode(paint.pane.hidden)
$('paint-close').onclick=()=>paintMode(false)
const buildCanvas=$('viewport') as HTMLCanvasElement
type DragAction={id:number;button:number;move:(e:PointerEvent,finish?:boolean)=>void;cycle:()=>void}
let dragBuild:DragAction|undefined
function beginDrag(first:PointerEvent):DragAction|undefined{
  const deleting=first.button===2,area=first.shiftKey
  const hit=deleting?viewport.symmetryHit(first):undefined
  let grid:Grid,start:Vec3,step:Vec3,normal:Vec3,seed:Block|undefined
  if(deleting){
    if(!hit)return
    grid=hit.grid;start=hit.cell;step=[1,1,1];normal=hit.normal
  }else{
    if(!canBuildInPart()||!allowedItem(activeCatalog))return
    lastPlacementHover=undefined
    viewport.refreshBuildHover(first)
    const h=lastPlacementHover as PlacementHover|undefined
    if(!h)return
    const result=resolvePlacementCandidate(h.gridId,h.blockId,h.face,h.cell)
    if(!result.grid||!result.valid||!result.candidate){toast(result.reason);return}
    grid=result.grid;seed=result.candidate;start=seed.min;step=blockExtents(seed);normal=h.face
  }
  const unit=grid.size==='Large'?2.5:.5,rect=buildCanvas.getBoundingClientRect()
  const anchor=start.map((v,i)=>v+step[i]/2) as Vec3
  const projectSpan=dragProjection(viewport.camera,viewport.flightGrid(grid.id),anchor,unit,rect.width,rect.height)
  const occupied=cellIndex(grid.blocks,blockCells)
  const omitted=deleting?omittedBlockIds():new Set<string>()
  const lookup=(b:Block)=>catalogById.get([b.type,b.subtype,grid.size].join('/'))
  let lock=-1,last=first,previous='',current=-1
  const revision=undoStack.at(-1)
  function move(e:PointerEvent,finish=false){
    last=e
    const span=projectSpan(e.clientX-first.clientX,e.clientY-first.clientY,step,area,normal,lock)
    try{
      if(!span)throw Error('视线与方向重合，请换轴')
      current=span.index
      const signature=[lock,current,...span.delta].join(',')
      if(!finish&&signature===previous)return
      previous=signature
      if(project.grids.find(g=>g.id===grid.id)!==grid||revision!==undoStack.at(-1))throw Error('工程已改变，取消拖动')
      const positions=dragCells(start,step,span.delta)
      const label=(area?'面':'线')+(deleting?'删':'建')+' · '+span.label+(span.locked?' 锁定':' 自动')
      const hint=label+' · 空格换'+(area?'平面':'轴')+' · Esc 取消'
      if(deleting){
        const ids=new Set<string>()
        for(const cell of positions){
          const b=occupied.get(cell.join(','))
          if(!b||omitted.has(b.id)||ids.has(b.id))continue
          const mirrored=removalIds(b,grid,occupied)
          if(!mirrored)throw Error('无法确认镜像删除范围')
          for(const id of mirrored)if(!omitted.has(id))ids.add(id)
        }
        if(finish){if(ids.size)removeBlocks(ids);return}
        viewport.setPlacementPreview(null,false)
        viewport.previewRemoval(ids)
        const readout=$('placement-readout')
        readout.classList.remove('valid','invalid')
        readout.title=readout.textContent=hint+' · '+ids.size+' 块'
        $('mouse-help').textContent='松开删除 '+ids.size+' 块 · '+hint
        return
      }
      const candidates:Block[]=[]
      for(const min of positions){
        const base={...seed!,min}
        candidates.push(base)
        if(symmetricBuild&&grid.symmetry)for(const mirror of reflectBuild(grid,base,lookup,blockExtents)){
          if(!allowedItem(lookup(mirror)!))throw Error('配对方块需要启用 DLC')
          candidates.push(mirror)
        }
      }
      const {blocks,skipped}=planFill(occupied,candidates,blockCells,hasAdjacentMountContact)
      const summary=blocks.length+' 块'+(skipped?' · 跳过 '+skipped+' 个占用或无法连接的位置':'')
      if(!finish){
        viewport.setPlacementPreview(blocks[0]??seed!,!!blocks.length,grid.id)
        viewport.showMirrorGhosts(grid,blocks.slice(1))
        $('placement-readout').textContent=hint+' · '+summary
        return
      }
      if(!blocks.length)return toast('没有可用位置')
      commit(()=>{
        clearParts();activeGridId=grid.id
        insertMirrors(grid,blocks)
        selectedBlockId=grid.blocks.at(-1)?.id
        lastPlacementHover=undefined
      },'已建造 '+summary,true)
    }catch(err){
      if(finish)return toast(String(err))
      viewport.previewRemoval(new Set());viewport.setPlacementPreview(null,false)
      $('mouse-help').textContent=(err as Error).message+' · 空格换向 · Esc 取消'
    }
  }
  function cycle(){
    for(let k=1;k<=3;k++){
      const next=(current+k)%3
      if(projectSpan(last.clientX-first.clientX,last.clientY-first.clientY,step,area,normal,next)){
        lock=next;move(last);break
      }
    }
  }
  return {id:first.pointerId,button:first.button,move,cycle}
}
buildCanvas.parentElement!.addEventListener('pointerdown',e=>{
  if(e.target!==buildCanvas||planeStep>=0||viewport.toolMode?.()||viewport.hasOriginPick()||e.pointerType==='touch')return
  if(dragBuild){e.preventDefault();e.stopImmediatePropagation();cancelDrag();return}
  if(!paint.pane.hidden){
    if(e.button!==0)return
    e.stopImmediatePropagation();e.preventDefault()
    const id=viewport.hitId(e)
    if(!id)return
    const blocks=paintRange(id,paintRadius(e))
    if(!blocks.length)return
    if(e.altKey)return paint.sample(blocks[0])
    return coat(blocks)
  }
  if(!e.ctrlKey||!(e.button===2||e.button===0&&placementMode))return
  e.preventDefault();e.stopImmediatePropagation()
  dragBuild=beginDrag(e)
  if(dragBuild){buildCanvas.setPointerCapture(e.pointerId);dragBuild.move(e)}
},true)
window.addEventListener('pointermove',e=>{
  if(dragBuild?.id!==e.pointerId)return
  e.stopImmediatePropagation()
  if(!(e.buttons&(dragBuild.button===2?2:1)))return cancelDrag()
  dragBuild.move(e)
},true)
window.addEventListener('pointerup',e=>{
  if(dragBuild?.id!==e.pointerId)return
  e.stopImmediatePropagation()
  const action=dragBuild
  cancelDrag()
  const r=buildCanvas.getBoundingClientRect()
  if(e.button===action.button&&e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom)action.move(e,true)
},true)
function cancelDrag(){
  if(!dragBuild)return
  const {id}=dragBuild
  dragBuild=undefined
  if(buildCanvas.hasPointerCapture(id))buildCanvas.releasePointerCapture(id)
  viewport.previewRemoval(new Set());viewport.showMirrorGhosts();refreshPlacementCandidate();mouseHelp()
}
// Chromium can release capture while the initiating button is still down.
buildCanvas.addEventListener('lostpointercapture',e=>{if(dragBuild?.id===e.pointerId&&!e.buttons)cancelDrag()})
buildCanvas.addEventListener('pointercancel',cancelDrag)
window.addEventListener('blur',cancelDrag)
window.addEventListener('keydown',e=>{
  if(!dragBuild)return
  e.preventDefault();e.stopImmediatePropagation()
  if(e.key==='Escape')cancelDrag()
  else if(e.code==='Space'&&!e.repeat)dragBuild.cycle()
},true)
window.addEventListener('keydown', (e) => {
  if(dlcDialog.open)return
  if(e.key==='Escape'&&!e.isComposing&&flightPanel.open&&!document.querySelector('dialog:modal,.modal-backdrop')){
    flightPanel.close();return
  }
  if(e.isComposing||document.querySelector('.modal-backdrop,.transform-dock,dialog[open]:not(#terminal)'))return
  if(terminal.open&&(e.ctrlKey||e.metaKey)&&e.code==='KeyF'){
    e.preventDefault();termSearch.focus();termSearch.select();return
  }
  if(e.key==='Escape'){
    if(dragBuild)return cancelDrag()
    if(!paint.pane.hidden)return paintMode(false)
    if(terminal.open)return terminal.close()
    if(planeStep>=0)return exitPlane()
    const origin=document.querySelector<HTMLButtonElement>('.work-frame .active')
    if(origin)return origin.click()
    return $('clear-selection').click()
  }
  if (e.target instanceof HTMLElement && e.target.closest('input,textarea,select,[contenteditable="true"]')) return
  if(!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.repeat){
    if(e.code==='KeyP'){
      e.preventDefault()
      if(!e.shiftKey)return paintMode(paint.pane.hidden)
      const id=planePointer&&viewport.hitId(planePointer),b=id?mouseBlock(id):selectedBlock()
      if(!b)return toast('请指向一个方块')
      paintMode(true);paint.sample(b);return
    }
    if(!paint.pane.hidden){
      if(e.code==='BracketLeft'||e.code==='BracketRight'){paint.cycle(e.code==='BracketLeft'?-1:1);viewport.refreshPaintHover();return}
      if(e.code==='KeyM')paintMode(false)
    }
    if(e.code==='KeyM')return cyclePlane()
    if(e.code==='KeyN')return toggleSymmetry()
    if(e.code==='KeyF')return focusSelection()
  }
  if(planeStep>=0)return
  if(e.key.toLowerCase()==='k' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && !document.querySelector('.modal-backdrop')){e.preventDefault();openTerminal();return}
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo() }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo() }
  else if (placementMode && e.key === 'Home') { e.preventDefault(); rotatePlacementAxis('x',1) }
  else if (placementMode && e.key === 'End') { e.preventDefault(); rotatePlacementAxis('x',-1) }
  else if (placementMode && e.key === 'PageUp') { e.preventDefault(); rotatePlacementAxis('y',1) }
  else if (placementMode && e.key === 'PageDown') { e.preventDefault(); rotatePlacementAxis('y',-1) }
  else if (placementMode && e.key === 'Insert') { e.preventDefault(); rotatePlacementAxis('z',1) }
  else if (placementMode && e.key === 'Delete') { e.preventDefault(); rotatePlacementAxis('z',-1) }
  else if (e.key === 'Delete' && !e.repeat) deleteSelection()
  else if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey && !e.altKey && placementMode) { e.preventDefault(); e.shiftKey ? cyclePlacementMountFace() : rotatePlacement() }
})

const reloadKey='sede.reload:'+location.search
function refreshEditor(){
  if(document.querySelector('dialog[open],.modal-backdrop'))return toast('请先完成或关闭当前对话框')
  if(document.activeElement instanceof HTMLElement)document.activeElement.blur()
  try{
    const data=JSON.stringify(project)
    decodeProject(JSON.parse(data))
    sessionStorage.setItem(reloadKey,data)
  }catch{
    if(!confirm(document.documentElement.lang==='en'?'Unable to cache your project. Reloading loses unsaved changes. Reload anyway?':'无法暂存当前工程。刷新会丢失未保存的修改。已保存工程并仍要刷新吗？'))return
  }
  location.reload()
}
installPerf(viewport.renderer,()=>({
  blocks:project.grids.reduce((n,g)=>n+g.blocks.length,0),grids:project.grids.length,
  textures:viewport.getNativeTextureStatus()
}),json=>saveDownload('SEDE-perf-'+Date.now()+'.json',json,'application/json'))

function flightReport(speed:number){
  return spaceReport(project,catalogById,id=>viewport.flightGrid(id),workspaceGrid(project).id,speed,id=>viewport.flightBlock(id))
}
const flightBtn=el('button','view-btn','太空分析')
flightBtn.id='flight-check'
$('fit-view').after(flightBtn)
const flightPanel=document.createElement('dialog')
flightPanel.className='perf-panel space-panel'
flightPanel.innerHTML=`<button style="float:right">关闭</button><strong>太空分析 · 离子推进</strong>
<p>真空 · 0 g · 当前姿态快照</p>
<label>制动初速 <input aria-label="制动初速 m/s" type="number" min="0" max="1000" required step="any" value="100" style="width:65px"> m/s</label> <button>重算</button>
<pre></pre><button>导出报告</button> <button>隐藏尾焰</button>
<p>橙色为喷口净空，红色表示可能扫到占格。仅供筛查，未模拟实际伤害。姿态变化后请重算。</p>
<p>按满建造空载质量、额定输出、满电且有燃料估算。不检查电网连通、库存和物流。辅助负载仅统计已识别字段。六向推力只计基准网格，按供电充足计算。</p>`
document.body.append(flightPanel)
const [dismissFlight,rerunFlight,saveFlight,hideFlight]=flightPanel.querySelectorAll('button')
let flightJSON=''
function updateFlight(){
  const speed=flightPanel.querySelector('input')!
  if(!speed.reportValidity())return
  const r=flightReport(speed.valueAsNumber)
  flightJSON=JSON.stringify(r,null,2)
  const f=(n:number|null)=>n==null?'—':String(+(Math.abs(n)<.001?n.toPrecision(3):n.toFixed(4)))
  const names=new Map(project.grids.flatMap(g=>g.blocks.map(b=>[b.id,g.name+' / '+(b.name||b.subtype)+' ('+b.min.join(',')+')'] as const)))
  const risks=r.zones.filter(z=>z.hits.length)
  flightPanel.querySelector('pre')!.textContent=[
    '基准  '+workspaceGrid(project).name,
    '已知质量 '+f(r.kg)+' kg   离子推 '+r.ions+'   陀螺仪 '+r.gyro+'   驾驶/遥控 '+r.control,
    '', '电力预算   MW',
    '电池 '+f(r.battery)+'   反应堆 '+f(r.reactor)+'   合计 '+f(r.supply),
    '太阳能峰值 '+f(r.solar)+'（不计入合计）',
    '辅助 '+f(r.aux)+'   离子待机 '+f(r.idle)+'   离子全开 '+f(r.peak),
    '全开压力测试 '+f(r.load)+'   余量 '+f(r.supply-r.load),
    '电池 '+f(r.capacity)+' MWh   仅电池全开 '+f(r.minutes)+' 分钟',
    '', '方向      推力 kN   加速 m/s²    刹停 m    余量 MW',
    ...r.directions.map((d,i)=>d.axis+['右','左','上','下','后','前'][i]+[d.forceN/1000,d.acceleration,d.stopMeters,d.marginMW].map(n=>f(n).padStart(10)).join('')),
    '', ...Array.from(new Set(r.zones.map(z=>'喷口净空 '+z.rangeCells+' 格 · 半径约 '+f(z.radius)+' m'))),
    '净空风险 '+risks.length+' / '+r.zones.length+' 个喷口',
    ...r.warnings.map(w=>'· '+w),
    ...risks.slice(0,12).map(z=>names.get(z.source)+' → '+z.hits.map(id=>names.get(id)).join('、'))
  ].join('\n')
  viewport.showPlumes(r.zones)
  hideFlight.textContent='隐藏尾焰'
}
flightBtn.onclick=()=>{if(!flightPanel.open)flightPanel.show();updateFlight()}
rerunFlight.onclick=updateFlight
hideFlight.onclick=()=>{
  const hide=hideFlight.textContent==='隐藏尾焰'
  if(hide){viewport.showPlumes([]);hideFlight.textContent='显示尾焰'}
  else updateFlight()
}
saveFlight.onclick=()=>saveDownload('SEDE-space.json',flightJSON,'application/json')
dismissFlight.onclick=()=>flightPanel.close()
flightPanel.onclose=()=>viewport.showPlumes([])

const refreshButton=el('button','view-btn','↻ 刷新')
refreshButton.title='刷新编辑器（F5 / Ctrl+R），会清空撤销记录并断开 MCP'
refreshButton.onclick=refreshEditor
document.querySelector('.statusbar')!.prepend(refreshButton)
window.addEventListener('keydown',e=>{
  if(e.altKey || e.shiftKey)return
  if(e.key==='F5'||((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='r')){
    e.preventDefault()
    if(!e.repeat)refreshEditor()
  }
},true)
try {
  const recovery = sessionStorage.getItem(reloadKey) ?? sessionStore.getItem('sede.recovery')
  if (recovery) {
    project = decodeProject(JSON.parse(recovery)); sessionStorage.removeItem(reloadKey); persistRecovery()
  }
} catch { /* start with an empty project */ }
activeGridId = project.grids[0]?.id ?? ''
activeComponentId = project.components[0]?.id ?? ''
async function loadStartupCatalog(){
  if(lowDetail && sessionStore===localStorage){
    try{
      const cache=await (await caches.match('/offline/block-index'))?.json()
      if(!lowDetail||connectingContent||localGameAssets.size)return
      if(cache?.blocks?.length){
        catalog=cache.blocks;categories=cache.categories;variants=new Map(cache.variants)
        activeCatalog=catalog.find(it=>libraryKey(it)===libraryKey(activeCatalog))??activeCatalog
        syncPacks();buildGroups();refreshProjectGeometry()
        $('content-state').textContent='缓存 · '+catalog.length+' 种方块'
        $('asset-library-title').textContent='低模模式 · 本地缓存定义'
        renderAll(false)
        return
      }
    }catch{ /* local server or starter library remains available */ }
  }
  await connectLocalContent()
}
displayReady=true
renderAll(true)
void loadStartupCatalog()

import {tools as mcpTools} from '../scripts/mcp-tools.mjs'
function executeMcp(name:string,input:unknown){
  const tool=mcpTools.get(name)
  if(!tool) throw Error('Unknown tool')
  const a=tool.schema.parse(input) as {view?:string;parallel?:boolean;clean?:boolean;format?:string;blocks:(Pick<Block,'type'|'subtype'|'min'|'forward'|'up'>&{color?:string})[];size?:string;type:string;subtype:string;direction:MountFace;contact?:MountFace;cell?:Vec3;spin:number;apply:boolean;offset:number;limit:number;gridId:string;blockId:string;jointId:string;query:string;name?:string;color?:string;angle?:number;displacement?:number;part:string;min:Vec3;forward:string;up:string;speed:number}
  const page=<T,>(items:T[])=>({total:items.length,items:items.slice(a.offset,a.offset+a.limit)})
  if(name==='sede_space_report')return flightReport(a.speed)
  if(name==='sede_project')return {name:project.name,activeGridId,selectedBlockId,joints:project.joints.length,...page(project.grids.map(({blocks,nativeXml,...g})=>({...g,count:blocks.length})))}
  if(name==='sede_blocks')return page(project.grids.filter(g=>!a.gridId||g.id===a.gridId).flatMap(g=>g.blocks.filter(b=>(b.name+' '+b.subtype).toLowerCase().includes(a.query.toLowerCase())).map(({nativeXml,...b})=>({...b,gridId:g.id}))))
  if(name==='sede_joints')return {...page(project.joints),items:page(project.joints).items.map(j=>{
    const t=travelControl(project,j,linkRange)
    return {...j,travelRange:j.kind==='rotor'?[t.low,t.high]:undefined}
  })}
  if(name==='sede_catalog'){const matches=page(catalog.filter(i=>(!a.size||i.size===a.size)&&[i.label,i.type,i.subtype].join(' ').toLowerCase().includes(a.query.toLowerCase())));return {...matches,items:matches.items.map(i=>({label:i.label,type:i.type,subtype:i.subtype,size:i.size,dimensions:i.dimensions,spec:i.spec,faces:[...new Set(mountPointsFor(i).filter(p=>p.enabled).map(p=>p.face))],allowed:allowedItem(i)}))}}
  if(name==='sede_collisions')return page(viewport.collisionReport())
  if(name==='sede_fit'){
    const views:Record<string,Vec3>={front:[0,0,-1],back:[0,0,1],left:[-1,0,0],right:[1,0,0],top:[0,1,0],bottom:[0,-1,0],iso:[1,1,-1],rearIso:[1,.7,1],profile:[-1,.55,-.85]}
    if(a.parallel!==undefined){
      viewport.setParallelProjection(a.parallel)
      projectionToggle?.setAttribute('aria-checked',String(a.parallel))
    }
    if(a.view)viewport.setView(new Vector3(...views[a.view]))
    viewport.fit()
    return {framed:true}
  }
  if(name==='sede_snapshot')return viewport.captureCanvas(a.clean)
  if(name==='sede_export'){
    if(a.format==='project'){
      const xml=JSON.stringify(project)
      if(new Blob([xml]).size>15_000_000)throw Error('Use manual export for large designs')
      decodeProject(JSON.parse(xml))
      return {format:'project',xml,grids:project.grids.length,blocks:project.grids.reduce((n,g)=>n+g.blocks.length,0)}
    }
    const xml=exportBlueprint(project)
    if(new Blob([xml]).size>15_000_000)throw Error('Use manual export for large designs')
    const back=importBlueprint(xml,'bp.sbc',catalog)
    if(back.grids.length!==project.grids.length||back.grids.some((g,i)=>g.blocks.length!==project.grids[i].blocks.length))throw Error('Roundtrip count mismatch')
    return {xml,grids:back.grids.length,blocks:back.grids.reduce((n,g)=>n+g.blocks.length,0),links:back.joints.length}
  }
  if(name==='sede_audit'){
    const m=mountpointAudit()
    return {disconnected:m.disconnectedBlocks.map(b=>b.id).slice(0,100),totalDisconnected:m.disconnectedBlocks.length,blockedContacts:m.blockedContacts.length,contacts:m.blockedContacts.slice(0,50).map(({a,b,faceA,faceB})=>({a:a.min,b:b.min,faceA,faceB}))}
  }
  if(terminal.open||document.querySelector('dialog[open],.modal-backdrop,.transform-dock,.kit-hint'))throw Error('Close editor dialog first')
  function edit(fn:()=>void){stopAnimation();commit(fn,'MCP · 已更新，可撤销');persistRecovery()}
  if(name==='sede_edit_block'){
    const b=project.grids.flatMap(g=>g.blocks).find(b=>b.id===a.blockId)
    if(!b||(!a.name&&!a.color))throw Error('Provide existing blockId and name or color')
    edit(()=>{
      if(a.name)renameBlock(b,a.name)
      if(a.color){b.colorHex=a.color;b.color=hexToColorMask(a.color)}
    })
    return {id:b.id,name:b.name,color:b.color}
  }
  if(name==='sede_move_joint'){
    const j=project.joints.find(j=>j.id===a.jointId)
    if(!j||(a.angle===undefined&&a.displacement===undefined))throw Error('Provide existing jointId and motion')
    const t=travelControl(project,j,linkRange)
    const parallel=t.group.some(({joint:b})=>new Vector3(...b.pivot).sub(new Vector3(...j.pivot)).cross(new Vector3(...j.axis)).length()>1e-6)
    if(a.angle!==undefined&&(parallel||j.fixed||a.angle<j.min||a.angle>j.max))throw Error('Locked or outside limits')
    if(a.displacement!==undefined&&(j.kind!=='rotor'||a.displacement<t.low||a.displacement>t.high))throw Error('Invalid rotor displacement')
    edit(()=>{if(a.angle!==undefined)j.angle=a.angle;if(a.displacement!==undefined)t.set(a.displacement)})
    return {id:j.id,angle:j.angle,displacement:j.displacement}
  }
  if(name==='sede_attach'){
    const g=project.grids.find(g=>g.blocks.some(b=>b.id===a.blockId))
    const item=catalog.find(i=>i.type===a.type&&i.subtype===a.subtype&&i.size===g?.size)
    if(!g||!item||!allowedItem(item))throw Error('Missing target or unavailable part')
    const target=g.blocks.find(b=>b.id===a.blockId)!
    const extent=blockExtents(target)
    if(a.cell?.some((v,i)=>v<target.min[i]||v>=target.min[i]+extent[i]))throw Error('Anchor outside target')
    const old={activeCatalog,placementMountFace,placementMountFaceAuto,placementRotationSteps,placementAxisFrame}
    let result:PlacementResolution
    try{
      activeCatalog=item;placementMountFace=a.contact;placementMountFaceAuto=!a.contact
      placementRotationSteps=a.spin;placementAxisFrame=identityPlacementFrame()
      result=resolvePlacementCandidate(g.id,target.id,DIRECTIONS[a.direction],a.cell)
    }finally{
      ;({activeCatalog,placementMountFace,placementMountFaceAuto,placementRotationSteps,placementAxisFrame}=old)
    }
    if(!result.valid||!result.candidate)throw Error(result.reason)
    const {min,forward,up}=result.candidate
    const b=createBlock(item.type,item.subtype,min,item.dimensions)
    b.forward=forward;b.up=up
    const part=attachment(b,g)
    if(a.apply)edit(()=>{g.blocks.push(b);if(part)createAttachment(g,b,part)})
    return {min,forward,up,attachment:part?.label,applied:a.apply,blockId:a.apply?b.id:undefined,jointId:project.joints.find(j=>j.baseBlockId===b.id)?.id}
  }
  if(name==='sede_build_batch'){
    const g=project.grids.find(g=>g.id===a.gridId)
    if(!g)throw Error('Unknown grid')
    const existing=cellIndex(g.blocks,blockCells)
    const occupied=new Set(existing.keys())
    const pending=a.blocks.map(({type,subtype,min,forward,up,color},i)=>{
      const item=catalogById.get([type,subtype,g.size].join('/'))
      if(!item||!allowedItem(item)||!item.dimensions)throw Error('Unavailable #'+i+' '+type+'/'+subtype)
      if(dot(DIRECTIONS[forward],DIRECTIONS[up]))throw Error('Invalid axes #'+i)
      const b=createBlock(type,subtype,min,item.dimensions)
      if(attachment(b,g)||/Motor|Piston|Suspension|Wheel/.test(type))throw Error('Use attach for mechanical blocks #'+i)
      b.forward=forward;b.up=up
      if(color){b.colorHex=color;b.color=hexToColorMask(color)}
      for(const k of blockCells(b)){
        if(occupied.has(k))throw Error('Occupied #'+i+' at '+k)
        occupied.add(k)
      }
      return b
    })
    const plan=planFill(existing,pending,blockCells,hasAdjacentMountContact)
    if(plan.blocks.length!==pending.length){
      const connected=new Set(plan.blocks)
      const failed=pending.filter(b=>!connected.has(b))
      throw Error('No mount path: '+failed.slice(0,8).map(b=>b.subtype+' '+b.min.join(',')).join('; '))
    }
    if(a.apply)edit(()=>{
      g.blocks.push(...pending)
      const owner=project.components.find(c=>c.id===activeComponentId)
      if(owner)(owner.blockIds??=[]).push(...pending.map(b=>b.id))
    })
    return {applied:a.apply,count:pending.length,total:occupied.size,ids:a.apply?pending.map(b=>b.id):[]}
  }
  if(name==='sede_place'){
    const g=project.grids.find(g=>g.id===a.gridId)
    if(!g||new Vector3(...DIRECTIONS[a.forward]).dot(new Vector3(...DIRECTIONS[a.up]))!==0)throw Error('Invalid grid or axes')
    const item=catalog.find(i=>i.size===g.size&&i.subtype===g.size+(a.part==='armor'?'BlockArmorBlock':'Stator'))
    if(!item||!allowedItem(item))throw Error('Unavailable part')
    const b=createBlock(item.type,item.subtype,a.min,item.dimensions)
    b.forward=a.forward;b.up=a.up
    const occupied=new Set(g.blocks.flatMap(blockCells))
    if(blockCells(b).some(c=>occupied.has(c)))throw Error('Occupied')
    if(g.blocks.length&&!g.blocks.some(o=>hasAdjacentMountContact(o,b)))throw Error('No mount contact')
    const part=attachment(b,g)
    if(a.part==='rotor'&&!part)throw Error('Missing head')
    edit(()=>{g.blocks.push(b);if(part)createAttachment(g,b,part)})
    return {blockId:b.id,jointId:project.joints.find(j=>j.baseBlockId===b.id)?.id}
  }
  throw Error('Unsupported tool')
}
const mcpButton=document.createElement('button')
mcpButton.className='view-btn'
mcpButton.textContent='MCP · 未连接'
mcpButton.title='允许本机 MCP 客户端读取和编辑当前工程，再点断开'
document.querySelector('.statusbar')!.prepend(mcpButton)
let connection:WebSocket|undefined
mcpButton.onclick=()=>{
  if(connection){connection.close();return}
  const socket=connection=new WebSocket('ws://'+location.host+'/sede-mcp')
  mcpButton.textContent='MCP · 连接中'
  socket.onopen=()=>{mcpButton.textContent='MCP · 可读写';mcpButton.classList.add('active')}
  socket.onclose=e=>{
    connection=undefined;mcpButton.classList.remove('active');mcpButton.textContent='MCP · 未连接'
    if(e.code===4002)toast('另一个编辑页面已连接 MCP')
    else if(!e.wasClean)toast('MCP 已断开，请检查本地服务')
  }
  socket.onmessage=e=>{
    if(socket.readyState!==1)return
    const {id,request}=JSON.parse(e.data)
    try{
      const {name,args}=JSON.parse(request)
      socket.send(JSON.stringify({id,result:executeMcp(name,args)}))
    }catch(err){socket.send(JSON.stringify({id,error:String(err)}))}
  }
}








import {installBuildMenu} from './buildMenu.ts'
installBuildMenu(()=>({variants,favorites,recent,toggleFavorite:(key:string)=>{
  if(favorites.has(key))favorites.delete(key);else favorites.add(key)
  saveKeys('sede.favorites',[...favorites])
},cycle:cycleBuildItem,groups,forGrid,byKey:catalogById,assets:localGameAssets,allowed:allowedItem,size:currentGrid()?.size??'Large',active:placementMode?libraryKey(activeCatalog):'',choose:chooseBuildItem,badge,toast}))
