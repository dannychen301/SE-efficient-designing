import { DIRECTIONS } from '../core/document.ts'
import { Matrix4, Quaternion, Vector3 } from 'three'
import type { Project, Joint } from '../types.ts'

// v1 boundary: piston travel is in mm, rotary drives in degrees, offsets in metres.
function motion(j: Joint, input: number, heightAxis?:number[]) {
  const axis = new Vector3(...j.axis).normalize()
  const delta = input - j.referenceAngle
  if (j.kind === 'piston') return new Matrix4().makeTranslation(axis.multiplyScalar(delta / 1000))
  const offset = (heightAxis?new Vector3().fromArray(heightAxis):axis.clone()).multiplyScalar(j.displacement - j.referenceDisplacement)
  return new Matrix4().makeTranslation(...j.pivot).premultiply(new Matrix4().makeTranslation(offset))
    .multiply(new Matrix4().makeRotationAxis(axis, delta * Math.PI / 180))
    .multiply(new Matrix4().makeTranslation(new Vector3(...j.pivot).negate()))
}

export interface PoseSnapshot {
  world: ReadonlyMap<string, Matrix4>
  moved: ReadonlySet<string>
  issues: readonly string[]
}

// Pure evaluation. Each edge maps child-local coordinates into the parent frame.
// Traverse both ways so disconnected assemblies and cycles need no synthetic parent.
export function solvePose(p: Project, drives: Record<string,number> = {}): PoseSnapshot {
  const rest = new Map(p.grids.map(g => [g.id, new Matrix4().compose(
    new Vector3(...g.position), new Quaternion(...g.quaternion).normalize(), new Vector3(1,1,1))]))
  const grids=new Map(p.grids.map(g=>[g.id,g]))
  const edges = new Map<string, { to:string; transform:Matrix4; joint:Joint }[]>()
  for (const id of rest.keys()) edges.set(id, [])
  const children = new Set<string>()
  const issues: string[] = []
  for (const j of [...p.joints].sort((a,b) => a.id.localeCompare(b.id))) {
    const a = rest.get(j.baseGridId), b = rest.get(j.topGridId)
    const value = Object.hasOwn(drives,j.id) ? drives[j.id] : j.angle
    if (!a || !b || j.baseGridId === j.topGridId || !Number.isFinite(value) || Math.hypot(...j.axis) < 1e-10) {
      issues.push(j.name + ' 的网格、轴或驱动值无效')
      continue
    }
    children.add(j.topGridId)
    const wheel = j.kind==='wheel' && j.displacement!==j.referenceDisplacement
      ? grids.get(j.baseGridId)?.blocks.find(b=>b.id===j.baseBlockId) : undefined
    const relative=a.clone().invert().multiply(b)
    // Wheel rotation is about the hub in the child rest frame. Translate
    // the rotated assembly along the suspension travel axis in parent space.
    const child=j.kind==='wheel'&&value!==j.referenceAngle?grids.get(j.topGridId):undefined
    const part=child?.blocks.find(b=>b.id===j.topBlockId)
    let link=j
    if(child&&part){
      const unit=child.size==='Small' ? .5 : 2.5
      const up=DIRECTIONS[part.up],f=DIRECTIONS[part.forward],d=part.dimensions??[1,1,1]
      const center=part.min.map((v,i)=>(v+(up[i]?d[1]:f[i]?d[2]:d[0])/2)*unit)
      link={...j,pivot:new Vector3().fromArray(center).applyMatrix4(relative).toArray()}
    }
    const transform = motion(link,value,wheel?DIRECTIONS[wheel.forward]:undefined).multiply(relative)
    edges.get(j.baseGridId)!.push({to:j.topGridId,transform,joint:j})
    edges.get(j.topGridId)!.push({to:j.baseGridId,transform:transform.clone().invert(),joint:j})
  }
  const world = new Map<string,Matrix4>()
  const moved = new Set<string>()
  const checked = new Set<Joint>()
  const roots = [...rest.keys()].sort((a,b) => Number(children.has(a))-Number(children.has(b)) || a.localeCompare(b))
  for (const root of roots) {
    if (world.has(root)) continue
    const queue = [root]
    world.set(root,rest.get(root)!)
    let conflict = false
    for (let i=0; i<queue.length; i++) {
      const id = queue[i]
      for (const {to,transform,joint} of edges.get(id)!) {
        if (checked.has(joint)) continue
        checked.add(joint)
        const next = world.get(id)!.clone().multiply(transform)
        const existing = world.get(to)
        if (!existing) {
          world.set(to,next)
          queue.push(to)
        } else if (next.elements.some((x,k) => Math.abs(x-existing.elements[k]) > 1e-6)) {
          issues.push(joint.name + ' 的闭环驱动不一致，相关网格显示参考姿态')
          conflict = true
        }
      }
    }
    for (const id of queue) {
      const reference = rest.get(id)!
      if (conflict) world.set(id,reference)
      else if (world.get(id)!.elements.some((x,i)=>Math.abs(x-reference.elements[i])>1e-10)) moved.add(id)
    }
  }
  return { world, moved, issues }
}

// View-only projection. Never apply a work frame to exported coordinates.
export function workspaceFromWorld(p: Project, pose: PoseSnapshot) {
  const frame = p.workFrame
  const base = frame && pose.world.get(frame.gridId)
  if (frame && base) return new Matrix4().makeRotationFromQuaternion(new Quaternion(...frame.rotation).normalize())
    .multiply(new Matrix4().makeTranslation(new Vector3(...(frame.origin ?? [0,0,0])).negate()))
    .multiply(base.clone().invert())
  const children = new Set(p.joints.map(j=>j.topGridId))
  const g = p.grids.find(g=>!children.has(g.id)) ?? p.grids[0]
  if (!g) return new Matrix4()
  const anchor = new Vector3(...(g.viewAnchor ?? [0,0,0])).multiplyScalar(g.size==='Small'?0.5:2.5)
  const rotation = g.nativeXml ? new Quaternion(...g.quaternion).normalize().invert() : new Quaternion()
  return new Matrix4().makeTranslation(anchor.negate())
    .multiply(new Matrix4().makeRotationFromQuaternion(rotation))
    .multiply(new Matrix4().makeTranslation(new Vector3(...g.position).negate()))
}
