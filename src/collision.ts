import {CapsuleGeometry,SphereGeometry,BoxGeometry,BufferGeometry,CylinderGeometry,EdgesGeometry,Matrix4,Quaternion,Vector3} from 'three'
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js'
import R from '@dimforge/rapier3d-compat'
import type {Block,CatalogItem,Vec3} from './types.ts'

export const collisionReady=R.init()
export type Part={radius:number;offset?:Vec3;matrix?:number[]} & (
  {kind:'Sphere';r:number}|{kind:'Box';half:Vec3}|{kind:'Cylinder'|'Capsule';a:Vec3;b:Vec3;r:number}|{kind:'ConvexVertices';points:number[]})
const v=(x:Vec3)=>new Vector3(...x)
export function collisionParts(block:Block,def:CatalogItem|undefined,unit:number):Part[]{
  if(def?.collision?.length)return def.collision
  const box=(half:Vec3,offset:Vec3=[0,0,0]):Part=>({kind:'Box',half,offset,radius:0})
  const cylinder=(y1:number,y2:number,r:number):Part=>({kind:'Cylinder',a:[0,y1*unit,0],b:[0,y2*unit,0],r:r*unit,radius:0})
  if(/^(Large|Small)Rotor$/.test(block.subtype))return [cylinder(.30,.49,.39)]
  if(/^(Large|Small)Stator$/.test(block.subtype))return [cylinder(-.98,-.30,.40)]
  const half=(block.dimensions??def?.dimensions??[1,1,1]).map(x=>x*unit*.5) as Vec3
  if(def?.topology==='HalfBox')return [box([half[0],half[1]/2,half[2]],[0,-half[1]/2,0])]
  return [box(half)]
}
export function makeBody(part:Part,offset:Vec3=[0,0,0]){
  const pos=v(offset), rot=new Quaternion()
  if(part.matrix){
    const m=new Matrix4().fromArray(part.matrix)
    pos.add(new Vector3().setFromMatrixPosition(m))
    rot.setFromRotationMatrix(m).normalize()
  }
  if(part.offset)pos.add(v(part.offset).applyQuaternion(rot))
  let geometry:BufferGeometry, shape:R.Shape
  const margin=part.radius
  let inner=0
  if(part.kind==='Sphere'){
    inner=part.r
    shape=new R.Ball(part.r)
    geometry=new SphereGeometry(part.r,16,10)
  }else if(part.kind==='Box'){
    inner=Math.min(...part.half)
    shape=new R.Cuboid(...part.half)
    const h=v(part.half).addScalar(margin).multiplyScalar(2)
    geometry=new BoxGeometry(h.x,h.y,h.z)
  }else if('a' in part){
    const a=v(part.a),b=v(part.b),length=a.distanceTo(b)
    pos.add(a.clone().lerp(b,.5).applyQuaternion(rot))
    rot.multiply(new Quaternion().setFromUnitVectors(new Vector3(0,1,0),b.sub(a).normalize()))
    inner=part.kind==="Capsule"?part.r:Math.min(length/2,part.r)
    shape=part.kind==="Capsule"?new R.Capsule(length/2,part.r):new R.Cylinder(length/2,part.r)
    geometry=part.kind==="Capsule"?new CapsuleGeometry(part.r,length,8,24):new CylinderGeometry(part.r+margin,part.r+margin,length+2*margin,32)
  }else{
    const pts:Vector3[]=[]
    for(let i=0;i<part.points.length;i+=3)pts.push(new Vector3().fromArray(part.points,i))
    // Centre off-axis convex pieces before float32 contact queries.
    const center=pts.reduce((sum,p)=>sum.add(p),new Vector3()).divideScalar(pts.length)
    for(const point of pts)point.sub(center)
    pos.add(center.applyQuaternion(rot))
    shape=new R.ConvexPolyhedron(new Float32Array(pts.flatMap(p=>p.toArray())))
    // Sample the rounded hull for display only. Queries use the original core and radius.
    const shell:Vector3[]=[]
    for(const p of pts)for(const axis of [0,1,2])for(const sign of [-1,1])
      shell.push(p.clone().setComponent(axis,p.getComponent(axis)+sign*margin))
    const hull=new ConvexGeometry(pts)
    // The centroid lies inside the hull. The closest face bounds a guaranteed
    // interior ball even when the contact solver degenerates at coincident poses.
    const vertices=hull.getAttribute('position'),normals=hull.getAttribute('normal')
    inner=Infinity
    for(let i=0;i<vertices.count;i+=3){
      inner=Math.min(inner,new Vector3().fromBufferAttribute(vertices,i).dot(new Vector3().fromBufferAttribute(normals,i)))
    }
    if(!Number.isFinite(inner)||inner<0)inner=0
    geometry=margin?new ConvexGeometry(shell):hull
    if(margin)hull.dispose()
  }
  geometry.computeBoundingBox()
  const bounds=geometry.boundingBox!.clone()
  const wire=new EdgesGeometry(geometry,4)
  geometry.dispose()
  return {pos,rot,shape,margin,bounds,wire,inner}
}
export type Body=ReturnType<typeof makeBody>
export function worldBody(body:Body,position:Vector3,rotation:Quaternion){
  const pos=body.pos.clone().applyQuaternion(rotation).add(position)
  const rot=rotation.clone().multiply(body.rot)
  const bounds=body.bounds.clone().applyMatrix4(new Matrix4().makeRotationFromQuaternion(rot)).translate(pos)
  return {body,pos,rot,bounds}
}
type WorldBody=ReturnType<typeof worldBody>
export function penetrates(a:WorldBody,b:WorldBody){
  if(!a.bounds.intersectsBox(b.bounds))return false
  const skin=a.body.margin+b.body.margin
  if(a.pos.distanceTo(b.pos)<a.body.inner+b.body.inner+skin-0.001)return true
  const hit=a.body.shape.contactShape(origin,a.rot,b.body.shape,b.pos.clone().sub(a.pos),b.rot,skin)
  return !!hit && hit.distance < skin-0.001
}
const origin=new Vector3()
