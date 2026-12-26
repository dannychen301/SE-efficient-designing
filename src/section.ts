import * as T from 'three'
import type {Block,Project,Vec3} from './types.ts'
import {solvePose,workspaceFromWorld} from './kinematics/pose.ts'
import {solid} from './surface.ts'

type Extents=(b:Block)=>Vec3
export type Slice={grid:string,axis:number,edge:number,sign:number,local?:boolean}
export type Face={owner:string,point:Vec3,axis:number,sign:number}
export type Cut={min:number,max:number,edge:number,hides:(g:string,b:Block)=>boolean,hidden:Set<string>,faces:Map<string,Face[]>}
// Evaluate whole occupied boxes in one reference frame, including rotated child grids.
export function cutProject(p:Project,s:Slice,size:Extents,center=false):Cut{
  const hidden=new Set<string>(),faces=new Map<string,Face[]>()
  const tests=new Map<string,(b:Block)=>boolean>()
  const result={min:0,max:1,edge:s.edge,hidden,faces,hides:(g:string,b:Block)=>tests.get(g)?.(b)??false}
  const ref=p.grids.find(g=>g.id===s.grid)
  if(!ref)return result
  const pose=solvePose(p)
  const inv=s.local?pose.world.get(ref.id)!.clone().invert():workspaceFromWorld(p,pose)
  const step=ref.size==='Small' ? .5 : 2.5
  let min=Infinity,max=-Infinity
  // Slider and visibility must use the same signed axis, origin and solved pose.
  const projections=p.grids.map(g=>{
    const unit=g.size==='Small' ? .5 : 2.5
    const m=inv.clone().multiply(pose.world.get(g.id)!).elements
    const n=[0,1,2].map(i=>m[4*i+s.axis])
    for(const b of g.blocks){
      const d=size(b)
      let lo=m[12+s.axis],hi=lo
      for(let i=0;i<3;i++){
        const a=n[i]*unit*b.min[i],extent=n[i]*unit*d[i]
        lo+=a+Math.min(0,extent)
        hi+=a+Math.max(0,extent)
      }
      min=Math.min(min,lo/step)
      max=Math.max(max,hi/step)
    }
    return {g,unit,m,n:n.map(v=>s.sign*v)}
  })
  if(min<=max){
    result.min=Math.floor(min+1e-6)
    result.max=Math.ceil(max-1e-6)
    if(center||s.edge<result.min||s.edge>result.max)result.edge=Math.ceil((min+max)/2-1e-6)
  }
  const edge=result.edge*step
  for(const {g,unit,m,n} of projections){
    const offset=s.sign*(m[12+s.axis]-edge)/unit
    const removed=new Set<string>()
    const hides=(b:Block)=>{
      const d=size(b)
      let low=offset
      for(let i=0;i<3;i++)low+=n[i]*(b.min[i]+(n[i]<0?d[i]:0))
      return low>=-1e-6
    }
    tests.set(g.id,hides)
    for(const b of g.blocks){
      if(!hides(b))continue
      hidden.add(b.id)
      if(solid(b))removed.add(b.min.join(','))
    }
    // Mark only exposed solid-to-solid interfaces. Do not cap open doors or hollow parts.
    if(!removed.size)continue
    const list:Face[]=[]
    for(const b of g.blocks){
      if(!solid(b)||hidden.has(b.id))continue
      for(let i=0;i<3;i++){
        if(Math.abs(n[i])<1e-6)continue
        const sign=Math.sign(n[i])
        const cell=[...b.min]
        cell[i]+=sign
        if(!removed.has(cell.join(',')))continue
        const point=b.min.map(v=>(v+.5)*unit) as Vec3
        point[i]+=sign*unit*.5002
        list.push({owner:b.id,point,axis:i,sign})
      }
    }
    if(list.length)faces.set(g.id,list)
  }
  return result
}

export type Finish={base:string|null,ink:string,pattern:string}
export function sectionUniforms(){
  return {sectionBase:{value:new T.Color('#c94839')},sectionInk:{value:new T.Color('#ffc18f')},
    sectionFill:{value:true},sectionPattern:{value:1}}
}

export function sectionSurface(faces:Face[],unit:number,uniforms:ReturnType<typeof sectionUniforms>){
  const material=new T.MeshBasicMaterial({polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1})
  material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,uniforms)
    shader.fragmentShader='uniform vec3 sectionBase, sectionInk; uniform bool sectionFill; uniform int sectionPattern;\n'+
      shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec2 stripe=abs(mod(vec2(gl_FragCoord.x+gl_FragCoord.y,gl_FragCoord.x-gl_FragCoord.y),12.)-6.);
      float d=sectionPattern==2 ? min(stripe.x,stripe.y) : stripe.x;
      float ink=sectionPattern==0 ? 0. : 1.-smoothstep(1.,2.3,d);
      if(!sectionFill && ink<.5) discard;
      diffuseColor.rgb=sectionFill ? mix(sectionBase,sectionInk,ink) : sectionInk;
    `)
  }
  const mesh=new T.InstancedMesh(new T.PlaneGeometry(unit,unit),material,faces.length)
  const dummy=new T.Object3D()
  faces.forEach(({point,axis,sign},i)=>{
    dummy.position.set(...point)
    dummy.quaternion.setFromUnitVectors(new T.Vector3(0,0,1),new T.Vector3().setComponent(axis,sign))
    dummy.updateMatrix()
    mesh.setMatrixAt(i,dummy.matrix)
  })
  mesh.name='section-surfaces'
  mesh.raycast=()=>{}
  return mesh
}
