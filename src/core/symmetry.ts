import type { CatalogItem, Grid } from '../types.ts'
import { Matrix4, Vector3 } from 'three'

export const axes = ['X','Y','Z'] as const
type Axis = typeof axes[number]
type Planes = NonNullable<Grid['symmetry']>

export function decodeSymmetry(raw:unknown):Planes | undefined {
  if (raw === undefined) return
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('无效的网格对称面')
  const result:Planes = {}
  for (const [key,v] of Object.entries(raw)) {
    if (!axes.includes(key as Axis) || typeof v !== 'number' || !Number.isSafeInteger(2*v) || Math.abs(v)>2147483647)
      throw Error('对称面必须是整格或半格坐标')
    result[key as Axis]=v
  }
  return result
}

// MyObjectBuilder_CubeGrid spells these Mirrox. MyCubeBuilderGizmo.MirrorBlockByPlane
// applies an extra -1 on X/Y but +1 on Z when the plane crosses a cell edge.
export function readPlanes(grid:Element):Planes {
  const planes:Planes={}
  for (const axis of axes) {
    const find=(suffix:string)=>Array.from(grid.children).find(e=>e.localName===axis+'Mirrox'+suffix)
    const pos=find('Plane')?.getAttribute(axis.toLowerCase())
    if(pos==null || !Number.isInteger(Number(pos))) continue
    const odd=/^(true|1)$/i.test(find('Odd')?.textContent?.trim() ?? '')
    planes[axis]=Number(pos)+(odd?(axis==='Z'?0.5:-0.5):0)
  }
  return planes
}
export function writePlanes(grid:Element, planes:Planes | undefined) {
  if (!planes) return // legacy project without extracted metadata
  decodeSymmetry(planes)
  const old=readPlanes(grid)
  for (const axis of axes) {
    const p=planes[axis]
    if(old[axis]===p) continue
    const field=(suffix:string)=>{
      const tag=axis+'Mirrox'+suffix
      return Array.from(grid.children).find(e=>e.localName===tag) ?? grid.appendChild(grid.ownerDocument.createElement(tag))
    }
    const point=field('Plane'), odd=field('Odd')
    if(p===undefined){point.remove();odd.remove();continue}
    point.removeAttributeNS('http://www.w3.org/2001/XMLSchema-instance','nil')
    for(const a of ['x','y','z']) if(!point.hasAttribute(a)) point.setAttribute(a,'0')
    point.setAttribute(axis.toLowerCase(),String(axis==='Z'?Math.floor(p):Math.ceil(p)))
    odd.textContent=String(!Number.isInteger(p))
  }
}

const dirs:Record<string,Vector3>={
  Forward:new Vector3(0,0,-1),Backward:new Vector3(0,0,1),Up:new Vector3(0,1,0),Down:new Vector3(0,-1,0),
  Right:new Vector3(1,0,0),Left:new Vector3(-1,0,0)
}
export function mirrorOrientation(item:CatalogItem,forward:string,up:string,axis:Axis):{forward:string,up:string,subtype?:string,offset?:[number,number,number]}{
  const f=dirs[forward],u=dirs[up],r=new Vector3().crossVectors(f,u)
  const i=axes.indexOf(axis)
  const local=axes[[r,u,f].findIndex(v=>v.getComponent(i)!==0)]
  const raw=item.mirroring?.[local] || 'None'
  const special=/^(?:([YZ])Then)?OffsetX(Odd(?:Test)?)?$/.exec(raw)
  const mode=special?(special[1]||'None'):raw
  const mat=new Matrix4().makeBasis(r,u,f.clone().negate())
  if(mode!=='None'){
    const match=/^([XYZ])?(?:(Minus)?Half([XYZ]))?$/.exec(mode)
    if(!match) throw Error(item.label+' 的原版镜像规则 '+mode+' 暂不支持，已取消操作。')
    const rotate=(key:string,angle:number)=>mat.multiply(new Matrix4().makeRotationAxis(dirs[{X:'Right',Y:'Up',Z:'Backward'}[key]!],angle))
    if(match[1]) rotate(match[1],Math.PI)
    // In Keen's combined rules only the Y quarter-turn has the opposite sign.
    if(match[3]) rotate(match[3],(match[1]&&match[3]==='Y'?1:-1)*(match[2]?-1:1)*Math.PI/2)
  }
  const name=(v:Vector3)=>Object.keys(dirs).find(key=>dirs[key].dot(v.clone().transformDirection(mat))>0.99)!
  const offset=dirs.Left.clone().transformDirection(mat).round().toArray() as [number,number,number]
  return {...(special?{offset}:{}),forward:name(dirs.Forward),up:name(dirs.Up),subtype:item.mirroring?.Block}
}
