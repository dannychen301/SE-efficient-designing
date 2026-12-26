import * as T from 'three'
import type {Block} from './types.ts'

export const solid = (b:Block) => b.type==='CubeBlock' && /^(Large|Small)(Heavy)?BlockArmorBlock$/.test(b.subtype)
export const chunk=(b:Block)=>b.min.map(v=>Math.floor(v/24)).join(',')
const dirs=[new T.Vector3(1,0,0),new T.Vector3(-1,0,0),new T.Vector3(0,1,0),new T.Vector3(0,-1,0),new T.Vector3(0,0,1),new T.Vector3(0,0,-1)]
export function maskAt(b:Block,cells:Set<string>,rotation=new T.Quaternion()){
  let mask=0
  dirs.forEach((d,i)=>{
    const p=d.clone().applyQuaternion(rotation).round().add(new T.Vector3(...b.min))
    if(cells.has(p.toArray().join(',')))mask|=1<<i
  })
  return mask
}

// Preserve the original vertex attributes and triangle winding, including non-indexed hulls.
const cuts=new WeakMap<T.BufferGeometry,Map<number,T.BufferGeometry>>()
export function trimFaces(g:T.BufferGeometry,mask:number,half:number){
  if(!mask)return g
  let variants=cuts.get(g)
  if(!variants)cuts.set(g,variants=new Map())
  const old=variants.get(mask)
  if(old)return old
  const p=g.getAttribute('position'),idx=g.index
  const flags=new Uint8Array(p.count)
  for(let i=0;i<p.count;i++)for(let a=0;a<3;a++){
    const v=p.getComponent(i,a)
    if(Math.abs(Math.abs(v)-half)<1e-5)flags[i]|=1<<(a*2+Number(v<0))
  }
  const keep:number[]=[]
  for(let i=0;i<(idx?.count??p.count);i+=3){
    const a=idx?.getX(i)??i,b=idx?.getX(i+1)??i+1,c=idx?.getX(i+2)??i+2
    if(!(flags[a]&flags[b]&flags[c]&mask))keep.push(a,b,c)
  }
  const out=new T.BufferGeometry()
  for(const name in g.attributes)out.setAttribute(name,g.attributes[name])
  out.setIndex(keep)
  variants.set(mask,out)
  return out
}

// For a batch retain only directions sealed for EVERY member. In perspective
// use the most permissive face plane in the batch, in local cell units.
export type Cover={mask:number,lo:number[],hi:number[]}
export function combine(items:Cover[]):Cover{
  const {mask,lo,hi}=items[0]
  const out={mask,lo:lo.slice(),hi:hi.slice()}
  for(const item of items){
    out.mask&=item.mask
    for(let i=0;i<3;i++){
      out.lo[i]=Math.min(out.lo[i],item.lo[i])
      out.hi[i]=Math.max(out.hi[i],item.hi[i])
    }
  }
  return out
}
export function covered(c:Cover,eye:T.Vector3,parallel:boolean){
  let facing=0
  for(let i=0;i<3;i++){
    const x=eye.getComponent(i)
    if(x>(parallel?1e-10:c.lo[i]+1))facing|=1<<(2*i)
    if(x<(parallel?-1e-10:c.hi[i]))facing|=2<<(2*i)
  }
  return facing!==0&&(facing&c.mask)===facing
}

// Orthographic axis views can also skip cells across empty space. Cache the
// front-most solid per column only for the view currently in use.
export class DepthColumns {
  private front=new Map<string,number>()
  private last=0
  constructor(private cells:Set<string>){}
  private key(p:number[],a:number){return p[(a+1)%3]+','+p[(a+2)%3]}
  hidden(points:number[][],dir:T.Vector3){
    const a=Math.abs(dir.x)>.999999?0:Math.abs(dir.y)>.999999?1:2
    if(Math.abs(dir.getComponent((a+1)%3))>1e-10||Math.abs(dir.getComponent((a+2)%3))>1e-10)return false
    const sign=Math.sign(dir.getComponent(a)),view=sign*(a+1)
    if(view!==this.last){
      this.last=view
      this.front.clear()
      for(const cell of this.cells){
        const p=cell.split(',').map(Number),key=this.key(p,a)
        this.front.set(key,Math.max(sign*p[a],this.front.get(key)??-Infinity))
      }
    }
    return points.every(p=>(this.front.get(this.key(p,a))??-Infinity)>p[a]*sign)
  }
}
