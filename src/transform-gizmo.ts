import * as T from 'three'
import type {Vec3} from './types.ts'

type Axis='X'|'Y'|'Z'
const axes=['X','Y','Z'] as const
const colours=['#ff7468','#66ea92','#65afff']
const vector=(i:number)=>new T.Vector3().setComponent(i,1)
const ns='http://www.w3.org/2000/svg'
function element<K extends keyof SVGElementTagNameMap>(tag:K,attrs:Record<string,string>){
  const el=document.createElementNS(ns,tag)
  for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v)
  return el
}

export function transformGizmo(canvas:HTMLCanvasElement,camera:()=>T.Camera,scene:T.Scene,
  frame:T.Matrix4,unit:number,blocks:{node:T.Object3D,size:Vec3,unit:number}[],
  kind:'move'|'copy'|'rotate',change:(offset:Vec3,axis:Axis,turns:number)=>void,dirty:()=>void){
  const rotate=kind==='rotate'
  const root=new T.Group(),pivot=new T.Group()
  root.matrix.copy(frame);root.matrixAutoUpdate=false
  scene.add(root);root.add(pivot)
  const inverse=frame.clone().invert()
  const geom=new T.BoxGeometry()
  const material=new T.MeshLambertMaterial({transparent:true,opacity:.54,color:kind==='copy'?0x68f8bd:0x72d7ff,depthWrite:false})
  // Reuse existing native geometry, retaining transforms of nested subparts.
  // Only the per-drag instancing buffers and fallback boxes belong to the gizmo.
  const batches=new Map<T.BufferGeometry,T.Matrix4[]>()
  function add(geometry:T.BufferGeometry,matrix:T.Matrix4){
    const group=batches.get(geometry)
    if(group)group.push(matrix)
    else batches.set(geometry,[matrix])
  }
  for(const b of blocks){
    let found=false
    if(blocks.length<=1200)b.node.traverse(child=>{
      if(!(child instanceof T.Mesh)||!(child.userData.nativeModel||child.userData.proxyGeometry))return
      add(child.geometry,inverse.clone().multiply(child.matrixWorld))
      found=true
    })
    if(!found)add(geom,inverse.clone().multiply(b.node.matrixWorld).scale(new T.Vector3(...b.size).multiplyScalar(b.unit*.97)))
  }
  const ghosts=Array.from(batches,([geometry,matrices])=>{
    const mesh=new T.InstancedMesh(geometry,material,matrices.length)
    matrices.forEach((m,i)=>mesh.setMatrixAt(i,m))
    pivot.add(mesh)
    return mesh
  })
  const svg=element('svg',{'aria-label':'组件变换手柄'})
  svg.style.cssText='position:fixed;pointer-events:none;z-index:6;overflow:hidden;touch-action:none'
  document.body.append(svg)
  let offset:Vec3=[0,0,0],axis:Axis='Y',turns=0,dragging=false
  function preview(v:Vec3,a:Axis,n:number){
    offset=[...v];axis=a;turns=n
    pivot.position.set(...offset).multiplyScalar(unit)
    pivot.quaternion.setFromAxisAngle(vector(axes.indexOf(axis)),turns*Math.PI/2)
    pivot.visible=!!turns||offset.some(Boolean)
    dirty()
  }
  preview(offset,axis,0)
  const project=(p:T.Vector3)=>{
    const v=p.applyMatrix4(frame).project(camera())
    return new T.Vector2((v.x+1)*canvas.clientWidth/2,(1-v.y)*canvas.clientHeight/2)
  }
  const leader=element('path',{stroke:'#b9d0dc','stroke-dasharray':'4 4',fill:'none'})
  svg.append(leader)
  function bounded(p:T.Vector2){
    const x=Math.min(canvas.clientWidth/2,126),y=Math.min(canvas.clientHeight/2,126)
    return p.clone().clamp(new T.Vector2(x,y),new T.Vector2(canvas.clientWidth-x,canvas.clientHeight-y))
  }
  function drawHandle(a:Axis,i:number){
    const group=element('g',{})
    const shadow=element('path',{stroke:'#0a121b','stroke-width':'6',fill:'none'})
    const line=element('path',{stroke:colours[i],'stroke-width':'3',fill:'none'})
    const arrow=element('polygon',{fill:colours[i]})
    const label=element('text',{fill:colours[i],'text-anchor':'middle','dominant-baseline':'middle','font-size':'15','font-weight':'bold',stroke:'#121b22','stroke-width':'3','paint-order':'stroke'})
    label.textContent=a
    const hit=element('path',{'data-handle':a,stroke:'transparent','stroke-width':'17',fill:'none','pointer-events':'stroke',cursor:'grab'})
    group.append(shadow,line,arrow,label,hit)
    svg.append(group)
    let center=new T.Vector2(),u=new T.Vector2(),v=new T.Vector2()
    let drag:undefined|{p:T.Vector2,base:Vec3,start:number,last:number,sum:number}
    function angle(p:T.Vector2){
      const q=p.clone().sub(center)
      return Math.atan2(u.cross(q),q.cross(v))
    }
    const pointer=(e:PointerEvent)=>{
      const r=canvas.getBoundingClientRect()
      return new T.Vector2(e.clientX-r.left,e.clientY-r.top)
    }
    hit.onpointerdown=e=>{
      if(e.button!==0||dragging)return
      e.preventDefault();e.stopPropagation()
      hit.setPointerCapture(e.pointerId)
      const p=pointer(e)
      drag={p,base:[...offset],start:a===axis?turns:0,last:angle(p),sum:0}
      dragging=true;hit.style.cursor='grabbing';line.setAttribute('stroke-width','5')
    }
    hit.onpointermove=e=>{
      if(!drag)return
      const p=pointer(e)
      let count=0
      const values:Vec3=[...drag.base]
      if(rotate){
        const r=angle(p),d=r-drag.last
        drag.last=r;drag.sum+=Math.atan2(Math.sin(d),Math.cos(d))
        count=Math.round(drag.start+drag.sum*2/Math.PI)%4
      }else{
        values[i]+=Math.round(p.sub(drag.p).dot(u)/u.lengthSq())
      }
      preview(values,a,count);change([...values],a,count)
    }
    hit.onlostpointercapture=()=>{drag=undefined;dragging=false;hit.style.cursor='grab';line.setAttribute('stroke-width','3')}
    return ()=>{
      if(!drag){
        center=project(pivot.position.clone())
        const direction=(k:number)=>project(pivot.position.clone().addScaledVector(vector(k),unit)).sub(center)
        u=direction(rotate?(i+1)%3:i);v=direction((i+2)%3)
        center=bounded(center)
        if(rotate){
          const scale=(78+i*8)/Math.max(1e-6,u.length(),v.length())
          u.multiplyScalar(scale);v.multiplyScalar(scale)
          // Edge-on circles collapse to a line. Expand their narrow axis for picking.
          if(Math.abs(u.cross(v))<1800){
            const major=u.length()>v.length()?u:v,minor=major===u?v:u
            const sign=(u.cross(v)<0?-1:1)*(major===u?1:-1)
            minor.copy(new T.Vector2(-major.y,major.x).setLength(28*sign))
          }
        }else if(u.length()<.3)u.set(24,-24)
      }
      const anchor=project(pivot.position.clone()),c=bounded(anchor)
      leader.setAttribute('d','M'+anchor.toArray()+'L'+c.toArray())
      let path='',text:T.Vector2
      if(rotate){
        const at=(r:number)=>c.clone().addScaledVector(u,Math.cos(r)).addScaledVector(v,Math.sin(r))
        for(let n=0;n<=80;n++)path+=(n?'L':'M')+at(n*Math.PI/40).toArray().join(',')
        text=at((i+1)*1.9)
      }else{
        const dir=u.clone().normalize(),side=new T.Vector2(-dir.y,dir.x)
        const at=(r:number,s=0)=>c.clone().addScaledVector(dir,r).addScaledVector(side,s)
        path='M'+at(10).toArray()+'L'+at(98).toArray()
        arrow.setAttribute('points',[at(103),at(84,7),at(84,-7)].map(p=>p.toArray().join(',')).join(' '))
        text=at(118)
      }
      label.setAttribute('x',String(text.x));label.setAttribute('y',String(text.y))
      for(const el of [line,shadow,hit])el.setAttribute('d',path)
    }
  }
  const handles=axes.map(drawHandle)
  let raf=0,key=''
  function draw(){
    const r=canvas.getBoundingClientRect()
    const next=[r.left,r.top,r.width,r.height,...camera().matrixWorld.elements,...camera().projectionMatrix.elements,...offset,dragging].join()
    if(next!==key){
      key=next
      Object.assign(svg.style,{left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px'})
      for(const fn of handles)fn()
    }
    raf=requestAnimationFrame(draw)
  }
  draw()
  return {preview,dispose(){
    cancelAnimationFrame(raf);svg.remove();root.removeFromParent()
    ghosts.forEach(mesh=>mesh.dispose());geom.dispose();material.dispose();dirty()
  }}
}
