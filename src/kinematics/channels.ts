import type {Joint, Project, Pose} from '../types.ts'

// Physical links survive even when neither animation channel is enabled.
export const defined = (j: Joint) => !!(j.drive || j.travel)
export function parallelRotors(p: Project, j: Joint) {
  if (j.kind !== 'rotor') return [{joint:j,sign:1}]
  return p.joints.flatMap(other => {
    if (other.kind !== 'rotor' || other.baseGridId !== j.baseGridId || other.topGridId !== j.topGridId) return []
    const dot = j.axis.reduce((v,x,i)=>v+x*other.axis[i],0)
    return Math.abs(Math.abs(dot)-1)<1e-6 ? [{joint:other,sign:Math.sign(dot)}] : []
  })
}

export function travelControl(p: Project,j: Joint,range: (a:Joint)=>[number,number]) {
  const group = parallelRotors(p,j)
  let low=-Infinity, high=Infinity
  for (const {joint,sign} of group) {
    const bounds = range(joint).map(x=>j.referenceDisplacement+sign*(x-joint.referenceDisplacement))
    low=Math.max(low,Math.min(...bounds))
    high=Math.min(high,Math.max(...bounds))
  }
  return {group,low,high,set(value:number) {
    if (!Number.isFinite(value) || value<low-1e-9 || value>high+1e-9) return false
    for (const {joint,sign} of group)
      joint.displacement=joint.referenceDisplacement+sign*(value-j.referenceDisplacement)
    return true
  }}
}

export function captureChannels(p:Project) {
  return {
    joints:Object.fromEntries(p.joints.filter(j=>j.drive).map(j=>[j.id,j.angle])),
    offsets:Object.fromEntries(p.joints.filter(j=>j.travel).map(j=>[j.id,j.displacement]))
  }
}
export function applyChannels(p:Project, keys:Pose[], frame:number) {
  // A missing channel has no key at that frame. Never interpolate from a previous playback sample.
  const sorted=[...keys].sort((a,b)=>a.frame-b.frame)
  function sample(id:string,field:'joints'|'offsets') {
    let left:Pose|undefined, right:Pose|undefined
    for(const key of sorted) {
      if(typeof key[field]?.[id]!=='number') continue
      if(key.frame<=frame) left=key
      else {right=key;break}
    }
    if(!left) return right?.[field]?.[id]
    const a=left[field]![id]
    return right ? a+(right[field]![id]-a)*(frame-left.frame)/(right.frame-left.frame) : a
  }
  for(const j of p.joints) {
    const value=j.drive && !j.fixed ? sample(j.id,'joints') : undefined
    if(value!==undefined) j.angle=Math.max(j.min,Math.min(j.max,value))
    const offset=j.travel ? sample(j.id,'offsets') : undefined
    if(offset!==undefined) j.displacement=offset
  }
}
