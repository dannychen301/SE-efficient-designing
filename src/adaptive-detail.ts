import * as T from 'three'

type Candidate={
  mesh:T.Mesh
  diameter:number
  build:()=>Promise<T.Mesh|undefined>
}
type Promotion={restore:()=>void}
type Slot={batch:T.InstancedMesh;i:number}

// Only swap visuals. Occupancy, mount frames, poses and collision stay at full precision.
export class AdaptiveDetail {
  private candidates=new Map<string,Candidate>()
  private active=new Map<string,Promotion>()
  private pending=new Set<string>()
  private failed=new Set<string>()
  private wanted=new Set<string>()
  private lastView=new T.Matrix4()
  private lastProjection=new T.Matrix4()
  private height=0
  private selected?:string
  private after=0
  private invalid=true
  get count(){return this.active.size}
  reset(){
    for(const item of this.active.values())item.restore()
    this.candidates.clear()
    this.active.clear()
    this.failed.clear()
    this.pending=new Set()
    this.wanted.clear()
    this.invalid=true
  }
  add(id:string,c:Candidate){
    this.candidates.set(id,c)
    this.invalid=true
  }
  invalidate(){this.invalid=true}
  constructor(private slot:(m:T.Mesh)=>Slot|undefined,private changed:(id:string)=>void){}
  update(camera:T.Camera,height:number,now:number,selected?:string){
    if(!this.lastView.equals(camera.matrix)||!this.lastProjection.equals(camera.projectionMatrix)||
        this.height!==height||this.selected!==selected){
      this.lastView.copy(camera.matrix)
      this.lastProjection.copy(camera.projectionMatrix)
      this.selected=selected
      this.height=height
      this.after=now+145
      this.invalid=true
    }
    if(!this.invalid||now<this.after)return
    this.invalid=false
    const perspective=camera.projectionMatrix.elements[11]!==0
    const scale=height*.5*camera.projectionMatrix.elements[5]
    const p=new T.Vector3(),view=new T.Matrix4().copy(camera.matrixWorld).invert()
    const scores:{id:string;value:number}[]=[]
    for(const [id,c] of this.candidates){
      if(this.failed.has(id))continue
      p.setFromMatrixPosition(c.mesh.matrixWorld).applyMatrix4(view)
      if(id!==selected&&perspective&&p.z>=0)continue
      const pixels=scale*c.diameter/(perspective?Math.max(.001,-p.z):1)
      if(id!==selected&&pixels<(this.active.has(id)?108:140))continue
      p.applyMatrix4(camera.projectionMatrix)
      if(id!==selected&&(Math.abs(p.x)>1.2||Math.abs(p.y)>1.2||Math.abs(p.z)>1))continue
      scores.push({id,value:id===selected?Infinity:pixels/(1+p.x*p.x+p.y*p.y)})
    }
    scores.sort((a,b)=>b.value-a.value)
    this.wanted=new Set(scores.slice(0,32).map(s=>s.id))
    for(const [id,item] of this.active)if(!this.wanted.has(id)){
      item.restore()
      this.active.delete(id)
      this.changed(id)
    }
    for(const id of this.wanted){
      if(this.pending.size>=3)break
      if(this.active.has(id)||this.pending.has(id))continue
      const c=this.candidates.get(id)!,pending=this.pending
      pending.add(id)
      void c.build().then(next=>{
        if(pending!==this.pending||!this.wanted.has(id)||!c.mesh.parent){
          if(next)(next.material as T.Material).dispose()
          return
        }
        if(!next){this.failed.add(id);return}
        const {mesh}=c
        const {geometry,material,visible}=mesh
        const slot=this.slot(mesh),matrix=new T.Matrix4()
        if(slot){
          slot.batch.getMatrixAt(slot.i,matrix)
          slot.batch.setMatrixAt(slot.i,new T.Matrix4().makeScale(0,0,0))
          slot.batch.instanceMatrix.needsUpdate=true
        }
        mesh.geometry=next.geometry
        mesh.material=next.material
        mesh.visible=true
        this.active.set(id,{restore:()=>{
          mesh.geometry=geometry
          mesh.material=material
          mesh.visible=visible
          ;(next.material as T.Material).dispose()
          if(slot){
            slot.batch.setMatrixAt(slot.i,matrix)
            slot.batch.instanceMatrix.needsUpdate=true
          }
        }})
        this.changed(id)
      }).catch(()=>{if(pending===this.pending)this.failed.add(id)}).finally(()=>{
        pending.delete(id)
        if(pending===this.pending)this.invalid=true
      })
    }
  }
}
