import {readDefinitions} from './definitions.ts'
import {decodeSymmetry} from './symmetry.ts'
import {validateAssembly} from './assembly.ts'
import type { Grid, Block, Project, Component, Joint, Pose, Vec3 } from '../types.ts'

export const DIRECTIONS: Record<string, Vec3> = { Forward:[0,0,-1],Backward:[0,0,1],Left:[-1,0,0],Right:[1,0,0],Up:[0,1,0],Down:[0,-1,0] }

export function decodeProject(raw: unknown): Project {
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
      if (dot !== 0) up = (forward === 'Up' || forward === 'Down') ? 'Forward' : 'Up'
      const color = blockData.color === undefined ? undefined : vec(blockData.color, 3) as Vec3
      const colorHex = typeof blockData.colorHex === 'string' && /^#[0-9a-f]{6}$/i.test(blockData.colorHex) ? blockData.colorHex : undefined
      return {
        settings:object(blockData.settings)?Object.fromEntries(Object.entries(blockData.settings).filter(([key,v])=>/^[A-Za-z][A-Za-z0-9_]*(?:\.[xyz])?$/.test(key)&&typeof v==='string')) as Record<string,string>:undefined,
        enabled:typeof blockData.enabled==='boolean'?blockData.enabled:undefined,
        showInTerminal:typeof blockData.showInTerminal==='boolean'?blockData.showInTerminal:undefined,
        showOnHUD:typeof blockData.showOnHUD==='boolean'?blockData.showOnHUD:undefined,
        id:blockData.id as string, type:blockData.type as string, subtype:blockData.subtype as string, min, forward, up, name:typeof blockData.name === 'string' ? blockData.name : blockData.subtype as string,
        link:typeof blockData.link==='string'?blockData.link:undefined, nativeXml:typeof blockData.nativeXml === 'string' ? blockData.nativeXml : undefined, color, colorHex,
        skin:typeof blockData.skin === 'string' ? blockData.skin : undefined, dimensions:dims }
    })
    const position = vec(gridData.position, 3) as Vec3
    const groupEdits=Array.isArray(gridData.groupEdits)?gridData.groupEdits.map(e=>{
      if(!object(e)||typeof e.name!=='string'||!e.name.trim()||!Array.isArray(e.ids)||e.ids.some(id=>typeof id!=='string'))throw Error('无效终端组')
      return {name:e.name,ids:[...e.ids] as string[]}
    }):undefined
    return { groupEdits,isStatic:typeof gridData.isStatic==="boolean"?gridData.isStatic:undefined, symmetry:decodeSymmetry(gridData.symmetry), id:gridData.id as string, entityId:gridData.entityId as string, name:gridData.name as string, size:gridData.size as Grid['size'], position, quaternion, viewAnchor:gridData.viewAnchor == null ? undefined : vec(gridData.viewAnchor,3) as Vec3, blocks, nativeXml:typeof gridData.nativeXml === 'string' ? gridData.nativeXml : undefined }
  })
  if (new Set(grids.map((g) => g.id)).size !== grids.length) fail('Grid ID 重复。')
  const gridMap = new Map(grids.map((g) => [g.id, g]))
  let components: Component[]
  if (Array.isArray(data.components)) {
    components = data.components.map((entry: unknown) => {
      if (!object(entry) || typeof entry.id !== 'string' || typeof entry.name !== 'string' || !(entry.parentId === null || typeof entry.parentId === 'string') || !Array.isArray(entry.gridIds) || entry.gridIds.some((id) => typeof id !== 'string' || !gridMap.has(id))) fail('Component 字段或 Grid 引用无效。')
      const component = entry as Record<string, unknown>
      const part:Partial<Component>={}
      if(typeof component.definitionId==='string'&&component.definitionId)part.definitionId=component.definitionId
      if(component.blockIds!==undefined){
        if(!Array.isArray(component.blockIds)||component.blockIds.some(id=>typeof id!=='string'))fail('组件成员格式无效')
        part.blockIds=[...(component.blockIds as string[])]
      }
      if(component.frame!==undefined){
        const f=component.frame as NonNullable<Component['frame']>
        if(!f||!gridMap.has(f.gridId)||!Object.hasOwn(DIRECTIONS,f.forward)||!Object.hasOwn(DIRECTIONS,f.up)||
          DIRECTIONS[f.forward].some((v,i)=>v*DIRECTIONS[f.up][i]!==0))fail('组件坐标系无效')
        part.frame={gridId:f.gridId,origin:vec(f.origin,3) as Vec3,forward:f.forward,up:f.up}
      }
      return { ...part,id:component.id as string, name:component.name as string, parentId:component.parentId as string | null, gridIds:[...(component.gridIds as unknown[])] as string[] }
    })
  } else {
    components = [{ id:crypto.randomUUID(), name:typeof data.name === 'string' ? data.name : '主装配体', parentId:null, gridIds:grids.map((g) => g.id) }]
  }
  if (!components.length) components.push({ id:crypto.randomUUID(), name:'主装配体', parentId:null, gridIds:[] })
  if (new Set(components.map((c) => c.id)).size !== components.length) fail('Component ID 重复。')
  const componentIds = new Set(components.map((c) => c.id))
  if (components.some((c) => c.parentId && (!componentIds.has(c.parentId) || c.parentId === c.id))) fail('Component 父级引用无效。')
  validateAssembly(components)
  const remaining=new Set(grids.flatMap(g=>g.blocks.map(b=>b.id)))
  if(remaining.size!==grids.reduce((n,g)=>n+g.blocks.length,0))fail('方块 ID 重复，无法确定组件归属')
  const legacy=components.every(c=>!c.blockIds)
  for(const c of components){
    c.blockIds??=legacy?c.gridIds.flatMap(id=>gridMap.get(id)!.blocks.map(b=>b.id)):[]
    for(const id of c.blockIds)if(!remaining.delete(id))fail('组件成员重复或引用了不存在的方块')
  }
  const assigned = new Set(components.flatMap((c) => c.gridIds))
  const root = components.find((c) => c.parentId === null) ?? components[0]
  for(const id of remaining)root.blockIds!.push(id)
  for (const grid of grids) if (!assigned.has(grid.id)) root.gridIds.push(grid.id)
  const blockIds = new Set(grids.flatMap((g) => g.blocks.map((b) => b.id)))
  const joints: Joint[] = (Array.isArray(data.joints) ? data.joints : []).map((entry: unknown) => {
    if (!object(entry) || typeof entry.id !== 'string' || typeof entry.name !== 'string' || !['rotor','hinge','piston','wheel'].includes(String(entry.kind)) || typeof entry.baseGridId !== 'string' || typeof entry.topGridId !== 'string' || typeof entry.baseBlockId !== 'string') fail('Joint 字段不完整。')
    const jointData = entry as Record<string, unknown>
    if (!gridMap.has(jointData.baseGridId as string) || !gridMap.has(jointData.topGridId as string) || jointData.baseGridId === jointData.topGridId || !gridMap.get(jointData.baseGridId as string)!.blocks.some((b) => b.id === jointData.baseBlockId)) fail('Joint 的 Grid 或基座方块引用无效。')
    if (jointData.topBlockId !== undefined && (!blockIds.has(String(jointData.topBlockId)) || !gridMap.get(jointData.topGridId as string)!.blocks.some((b) => b.id === jointData.topBlockId))) fail('Joint 顶件不在指定子网格中。')
    const min=Number(jointData.min), max=Number(jointData.max), angle=Number(jointData.angle), referenceAngle=Number(jointData.referenceAngle)
    const displacement=Number(jointData.displacement ?? 0), referenceDisplacement=Number(jointData.referenceDisplacement ?? displacement)
    if (![min,max,angle,referenceAngle,displacement,referenceDisplacement].every(Number.isFinite) || min > max) fail('Joint 限位、角度或转子间距无效。')
    return { id:jointData.id as string,name:jointData.name as string,kind:jointData.kind as Joint['kind'],baseGridId:jointData.baseGridId as string,topGridId:jointData.topGridId as string,baseBlockId:jointData.baseBlockId as string,
      topBlockId:typeof jointData.topBlockId === 'string' ? jointData.topBlockId : undefined,axis:vec(jointData.axis,3) as Vec3,pivot:vec(jointData.pivot,3) as Vec3,
      min,max,angle:angle===referenceAngle?angle:Math.max(min,Math.min(max,angle)),referenceAngle,displacement,referenceDisplacement,preserveLimits:jointData.preserveLimits===true,drive:jointData.drive === true, travel:jointData.kind==='rotor' && jointData.travel===true, autoPart:jointData.autoPart === true,fixed:typeof jointData.fixed === 'boolean' ? jointData.fixed : Math.abs(max-min)<1e-7 }
  })
  const poses: Pose[] = (Array.isArray(data.poses) ? data.poses : []).map((entry: unknown) => {
    if (!object(entry) || typeof entry.name !== 'string' || typeof entry.frame !== 'number' || !Number.isFinite(entry.frame) || !object(entry.joints)) fail('姿态/关键帧字段无效。')
    const pose = entry as Record<string, unknown>
    const values: Record<string,number> = {}
    for (const [id,value] of Object.entries(pose.joints as Record<string,unknown>)) if (joints.some((j) => j.id === id) && typeof value === 'number' && Number.isFinite(value)) values[id] = value
    const offsets: Record<string,number> = {}
    if (object(pose.offsets)) for(const [id,value] of Object.entries(pose.offsets))
      if(joints.some(j=>j.id===id && j.kind==='rotor') && typeof value==='number' && Number.isFinite(value)) offsets[id]=value
    return { offsets, name:pose.name as string,frame:Math.max(0,Math.min(120,pose.frame as number)),joints:values }
  })
  // v1 files created before channel selection had implicit angle tracks.
  for (const [i,j] of joints.entries()) {
    const rawJoint=(data.joints as Record<string,unknown>[])[i]
    if (rawJoint.drive === undefined && poses.some(p=>Object.hasOwn(p.joints,j.id))) j.drive=true
  }
  let workFrame: Project['workFrame']
  if (object(data.workFrame) && typeof data.workFrame.gridId === 'string' && gridMap.has(data.workFrame.gridId)) {
    const rotation = vec(data.workFrame.rotation,4) as [number,number,number,number]
    if (Math.hypot(...rotation)<1e-8) fail('工作坐标旋转无效。')
    workFrame = {gridId:data.workFrame.gridId,rotation}
    if(data.workFrame.origin!=null)workFrame.origin=vec(data.workFrame.origin,3) as Vec3
  }
  return { schemaVersion:1, definitions:readDefinitions(data.definitions,components), workFrame, name:typeof data.name === 'string' ? data.name : '未命名设计', grids, components, joints, poses,
    sourceXml:typeof data.sourceXml === 'string' ? data.sourceXml : undefined, sourceName:typeof data.sourceName === 'string' ? data.sourceName : undefined }
}

