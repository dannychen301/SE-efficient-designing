import {Quaternion,Vector3} from 'three'

export const homeDirection = () => new Vector3(1,1,-1).normalize()

// Orthographic navigation widget. Project the six normals with the inverse camera rotation.
export function viewCube(host:HTMLElement, snap:(v:Vector3)=>void,roll:(clockwise:boolean)=>void) {
  const ns='http://www.w3.org/2000/svg'
  const svg=document.createElementNS(ns,'svg')
  svg.setAttribute('viewBox','-56 -56 112 112')
  const frame=document.createElementNS(ns,'rect')
  for(const [key,value] of Object.entries({x:-34,y:-34,width:68,height:68,rx:7}))
    frame.setAttribute(key,String(value))
  frame.setAttribute('class','cube-normal-frame')
  frame.setAttribute('aria-hidden','true')
  svg.append(frame)
  const names=['右','左','上','下','后','前']
  const axes=[new Vector3(1,0,0),new Vector3(0,1,0),new Vector3(0,0,1)]
  const faces=names.map((name,i)=>{
    const normal=axes[i>>1].clone().multiplyScalar(i%2?-1:1)
    const u=axes[((i>>1)+1)%3],v=axes[((i>>1)+2)%3]
    const corners=[[1,1],[-1,1],[-1,-1],[1,-1]].map(([x,y])=>normal.clone().addScaledVector(u,x).addScaledVector(v,y))
    const polygon=document.createElementNS(ns,'polygon')
    const label=document.createElementNS(ns,'text')
    label.textContent=name
    polygon.setAttribute('aria-label',name+'视图')
    polygon.setAttribute('role','button')
    polygon.setAttribute('tabindex','0')
    polygon.onkeydown=e=>{if(e.key==='Enter'||e.key===' ') snap(normal)}
    polygon.onclick=e=>{
      const point=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM()!.inverse())
      const local=new Vector3(point.x/28,-point.y/28,0).applyQuaternion(last)
      const ray=new Vector3(0,0,1).applyQuaternion(last)
      local.addScaledVector(ray,(1-local.dot(normal))/ray.dot(normal))
      const dir=normal.clone()
      for(const a of [u,v]) if(Math.abs(local.dot(a))>.72) dir.addScaledVector(a,Math.sign(local.dot(a)))
      snap(dir)
    }
    svg.append(polygon,label)
    return {normal,corners,polygon,label}
  })
  // Each perpendicular face pair shares one edge. Draw hit strips before
  // vertices so the endpoints always retain their corner action.
  const edges=faces.flatMap(({normal:a},i)=>faces.flatMap(({normal:b},j)=>{
    if(j<=i || a.dot(b)!==0) return []
    const dir=a.clone().add(b), tangent=a.clone().cross(b)
    const group=document.createElementNS(ns,'g')
    const hit=document.createElementNS(ns,'line')
    const mark=document.createElementNS(ns,'line')
    const title=document.createElementNS(ns,'title')
    title.textContent=names[i]+names[j]+' · 45° 斜视'
    group.setAttribute('class','cube-edge')
    group.setAttribute('role','button')
    group.setAttribute('aria-label',title.textContent)
    group.setAttribute('tabindex','0')
    group.onclick=()=>snap(dir.clone())
    group.onkeydown=e=>{
      if(e.key==='Enter'||e.key===' '){e.preventDefault();snap(dir.clone())}
    }
    group.append(title,hit,mark)
    svg.append(group)
    return [{a,b,dir,tangent,group,hit,mark}]
  }))
  const vertices=Array.from({length:8},(_,i)=>{
    const dir=new Vector3(i&1?1:-1,i&2?1:-1,i&4?1:-1)
    const name=(i&1?'右':'左')+(i&2?'上':'下')+(i&4?'后':'前')+'等轴测'
    const dot=document.createElementNS(ns,'circle')
    const title=document.createElementNS(ns,'title')
    title.textContent=name
    dot.append(title)
    dot.setAttribute('role','button')
    dot.setAttribute('aria-label',name)
    dot.setAttribute('tabindex','0')
    dot.setAttribute('r','3.5')
    dot.onclick=()=>snap(dir.clone())
    dot.onkeydown=e=>{
      if(e.key==='Enter'||e.key===' '){e.preventDefault();snap(dir.clone())}
    }
    svg.append(dot)
    return {dir,dot}
  })
  const last=new Quaternion(0,0,0,0)
  const home=document.createElement('button')
  home.textContent='⌂';home.title='等轴测';home.setAttribute('aria-label','等轴测')
  home.onclick=()=>snap(homeDirection())
  const flip=document.createElement('button')
  flip.textContent='↔';flip.title='查看对面';flip.setAttribute('aria-label','查看对面')
  flip.onclick=()=>snap(new Vector3(0,0,-1).applyQuaternion(last))
  const turns=[false,true].map(clockwise=>{
    const button=document.createElement('button')
    button.className='cube-roll'
    button.textContent=clockwise?'↻':'↺'
    button.title=(clockwise?'顺':'逆')+'时针旋转视图 90°'
    button.setAttribute('aria-label',button.title)
    button.hidden=true
    button.onclick=()=>roll(clockwise)
    return button
  })
  host.append(svg,home,...turns,flip)
  host.title='点面正视 · 点边斜视 · 点顶点等轴测 · ↔ 查看对面'
  return (camera:Quaternion)=>{
    if(last.angleTo(camera)<1e-6) return
    last.copy(camera)
    const q=camera.clone().invert()
    const eye=new Vector3(0,0,1).applyQuaternion(camera)
    const normal=axes.some(axis=>Math.abs(eye.dot(axis))>1-1e-10)
    frame.style.display=normal?'':'none'
    for(const button of turns)button.hidden=!normal
    for(const {a,b,dir,tangent,group,hit,mark} of edges) {
      const visible=Math.max(a.dot(eye),b.dot(eye))>.001
      group.style.display=visible?'':'none'
      if(!visible) continue
      const p=dir.clone().applyQuaternion(q), d=tangent.clone().applyQuaternion(q)
      for(const line of [hit,mark]){
        const scale=line===hit?1:.22
        line.setAttribute('x1',String(28*(p.x-scale*d.x)))
        line.setAttribute('y1',String(-28*(p.y-scale*d.y)))
        line.setAttribute('x2',String(28*(p.x+scale*d.x)))
        line.setAttribute('y2',String(-28*(p.y+scale*d.y)))
      }
    }
    for(const {dir,dot} of vertices) {
      // Only corners incident to a visible face can be picked.
      const visible=Math.max(dir.x*eye.x,dir.y*eye.y,dir.z*eye.z)>.001
      dot.style.display=visible?'':'none'
      const p=dir.clone().applyQuaternion(q)
      dot.setAttribute('cx',String(28*p.x))
      dot.setAttribute('cy',String(-28*p.y))
    }
    for(const {normal,corners,polygon,label} of faces) {
      const n=normal.clone().applyQuaternion(q)
      polygon.style.display=n.z>.001?'':'none'
      label.style.display=n.z>.28?'':'none'
      if(n.z<=.001) continue
      polygon.setAttribute('points',corners.map(c=>{
        const p=c.clone().applyQuaternion(q)
        return [28*p.x,-28*p.y].join(',')
      }).join(' '))
      label.setAttribute('x',String(28*n.x))
      label.setAttribute('y',String(-28*n.y))
    }
  }
}
