import {Camera,Matrix4,Plane,Raycaster,Vector2,Vector3} from 'three'
import type {Block,Vec3} from '../types.ts'

const axes=[0,1,2]
const axis=(i:number)=>new Vector3().setComponent(i,1)
export type Span={delta:Vec3,label:string,index:number,locked:boolean}
export function dragProjection(camera:Camera,world:Matrix4,anchor:Vec3,unit:number,width:number,height:number){
  // Solve relative to the centre of the seed, not the potentially oblique surface hit.
  const origin=new Vector3(...anchor).multiplyScalar(unit)
  const inv=world.clone().invert()
  camera.updateMatrixWorld()
  const screen=(p:Vector3)=>{
    const v=p.applyMatrix4(world).project(camera)
    return new Vector2(v.x*width/2,-v.y*height/2)
  }
  const start=screen(origin.clone())
  const ray=new Raycaster()
  function aim(pos:Vector2){
    ray.setFromCamera(new Vector2(pos.x*2/width,-pos.y*2/height),camera)
    return ray.ray.applyMatrix4(inv)
  }
  const view=aim(start).direction.clone()
  const directions=axes.map(i=>screen(origin.clone().addScaledVector(axis(i),unit*.01)).sub(start).normalize())
  return (dx:number,dy:number,step:Vec3,area:boolean,normal:Vec3,lock=-1):Span|undefined=>{
    const motion=new Vector2(dx,dy),candidates:{score:number,span:Span}[]=[]
    for(const i of axes){
      if(lock>=0&&i!==lock)continue
      const along=axis(i),facing=view.dot(along)
      const planeNormal=area?along:view.clone().addScaledVector(along,-facing).normalize()
      if(Math.abs(planeNormal.dot(view))<.09)continue
      const line=directions[i]
      const movement=area?motion:line.clone().multiplyScalar(line.dot(motion))
      const plane=new Plane().setFromNormalAndCoplanarPoint(planeNormal,origin)
      const r=aim(start.clone().add(movement))
      if(Math.abs(r.direction.dot(planeNormal))<.025)continue
      const point=r.intersectPlane(plane,new Vector3())
      if(!point)continue
      const d=point.sub(origin).divideScalar(unit)
      const delta=d.toArray().map((v,j)=>(area?j!==i:j===i)?Math.round(v/step[j]):0) as Vec3
      // Penalize nearly edge-on planes and prefer the clicked face on close ties.
      const score=area?d.length()*(normal[i] ? .86 : 1)+.04/Math.abs(facing)
        :Math.abs(line.cross(motion))+.08*Math.abs(facing)
      const label=area?'XYZ'.replace('XYZ'[i],''):'XYZ'[i]
      candidates.push({score,span:{delta,index:i,label,locked:lock>=0}})
    }
    return candidates.sort((a,b)=>a.score-b.score)[0]?.span
  }
}
export function dragCells(min:Vec3,step:Vec3,delta:Vec3){
  const count=delta.reduce((n,v)=>n*(Math.abs(v)+1),1)
  if(count>256)throw Error('单次最多 256 个位置，请缩短拖动距离')
  const cells:Vec3[]=[]
  for(let x=0;x<=Math.abs(delta[0]);x++)
    for(let y=0;y<=Math.abs(delta[1]);y++)
      for(let z=0;z<=Math.abs(delta[2]);z++)
        cells.push(min.map((v,i)=>v+[x,y,z][i]*Math.sign(delta[i])*step[i]) as Vec3)
  return cells
}
type Cells=(b:Block)=>string[]
export function cellIndex(blocks:Block[],cells:Cells){
  const index=new Map<string,Block>()
  for(const b of blocks)for(const k of cells(b))index.set(k,b)
  return index
}
// Build a contact graph over just the proposed cells. An occupied cell can support
// both sides of a row. Never accept a floating island just because it is empty.
export function planFill(occupied:Map<string,Block>,candidates:Block[],cells:Cells,touches:(a:Block,b:Block)=>boolean){
  const proposed=new Map<string,Block>(),pending:Block[]=[]
  let skipped=0
  for(const b of candidates){
    const keys=cells(b)
    if(keys.every(k=>proposed.has(k)))continue
    if(keys.some(k=>occupied.has(k)||proposed.has(k))){skipped++;continue}
    for(const key of keys)proposed.set(key,b)
    pending.push(b)
  }
  const links=new Map<Block,Set<Block>>(),connected=new Set<Block>()
  if(!occupied.size&&pending.length)connected.add(pending[0])
  for(const b of pending){
    const near=new Set<Block>()
    for(const key of cells(b)){
      const xyz=key.split(',').map(Number)
      for(const i of axes)for(const sign of [-1,1]){
        xyz[i]+=sign
        const k=xyz.join(',')
        xyz[i]-=sign
        const adjacent=occupied.get(k)??proposed.get(k)
        if(adjacent&&adjacent!==b)near.add(adjacent)
      }
    }
    for(const n of near){
      if(!touches(n,b))continue
      if(!proposed.has(n.min.join(',')))connected.add(b)
      else{
        if(!links.has(n))links.set(n,new Set())
        links.get(n)!.add(b)
      }
    }
  }
  for(const b of connected)for(const other of links.get(b)??[])connected.add(other)
  return {blocks:pending.filter(b=>connected.has(b)),skipped:skipped+pending.length-connected.size}
}
