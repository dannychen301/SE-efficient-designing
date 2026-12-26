import * as T from 'three'

function directionTag(text:string,color:string){
  const image=document.createElement('canvas')
  image.width=240;image.height=88
  const ctx=image.getContext('2d')!
  ctx.fillStyle='#101a20f5'
  ctx.beginPath()
  ctx.roundRect(2,2,236,84,14)
  ctx.fill()
  ctx.strokeStyle=color
  ctx.lineWidth=4
  ctx.stroke()
  ctx.fillStyle=color
  ctx.font='bold 48px "Microsoft YaHei", sans-serif'
  ctx.textAlign='center'
  ctx.textBaseline='middle'
  ctx.fillText(text,120,46)
  const map=new T.CanvasTexture(image)
  map.colorSpace=T.SRGBColorSpace
  const sprite=new T.Sprite(new T.SpriteMaterial({map,transparent:true,depthTest:false,depthWrite:false,toneMapped:false}))
  sprite.name=text
  sprite.renderOrder=10005
  return sprite
}

// Overlay is in workspace metres. Never attach it to the pickable block tree.
export class DatumPreview extends T.Group {
  readonly box=new T.LineSegments(new T.EdgesGeometry(new T.BoxGeometry()),new T.LineBasicMaterial({color:0xffc855,transparent:true,depthTest:false,depthWrite:false}))
  readonly cursor=new T.ArrowHelper()
  readonly marker=new T.Points(
    new T.BufferGeometry().setFromPoints([new T.Vector3()]),
    new T.PointsMaterial({size:9,sizeAttenuation:false,color:0xffc855,depthTest:false,depthWrite:false,transparent:true})
  )
  readonly forwardTag=directionTag('前 −Z','#77d3ff')
  readonly upTag=directionTag('上 +Y','#90f7a6')
  readonly arrow=new T.ArrowHelper()
  readonly front=new T.ArrowHelper()
  constructor(){
    super()
    this.marker.material.onBeforeCompile=s=>{
      s.fragmentShader=s.fragmentShader.replace('#include <color_fragment>',`
        #include <color_fragment>
        float r=length(gl_PointCoord-vec2(.5));
        if(r>.49 || (r>.085 && r<.29))discard;
      `)
    }
    for(const a of [this.arrow,this.front,this.cursor]){
      for(const obj of [a.line,a.cone]){
        Object.assign(obj.material,{transparent:true,depthTest:false,depthWrite:false})
        obj.renderOrder=10003
      }
    }
    for(const part of [this.cursor.line,this.cursor.cone])Object.assign(part.material,{opacity:.52})
    this.box.renderOrder=10001
    this.marker.renderOrder=10004
    this.add(this.forwardTag,this.upTag,this.box,this.cursor,this.marker,this.arrow,this.front)
    this.clearHover()
  }
  clearHover(){
    this.box.visible=this.cursor.visible=this.arrow.visible=false
    this.forwardTag.visible=this.upTag.visible=false
    this.marker.visible=this.front.visible=false
  }
  anchor(point:T.Vector3,forward?:T.Vector3){
    this.marker.visible=true
    this.marker.position.copy(point)
    this.front.visible=!!forward
    if(forward){
      this.front.setColor(0x58c6ff)
      this.front.position.copy(point)
      this.front.setDirection(forward)
      this.front.setLength(this.frontLength)
    }
  }
  // Lay out in screen pixels so zoom and foreshortening never bury the labels.
  layout(camera:T.Camera,width:number,height:number){
    if(!width||!height)return
    const first=this.front.visible?this.front:this.arrow
    const origin=this.marker.position.clone().project(camera)
    let previous:T.Vector3|undefined
    for(const tag of [this.forwardTag,this.upTag]){
      const up=tag===this.upTag
      const a=up?this.arrow:first
      tag.visible=a.visible&&(!up||this.front.visible)
      if(!tag.visible)continue
      const end=a.cone.getWorldPosition(new T.Vector3()).project(camera)
      if(!Number.isFinite(end.x+end.y)){tag.visible=false;continue}
      const offset=new T.Vector2((end.x-origin.x)*width,(end.y-origin.y)*height)
      if(offset.length()<12)offset.set(up?0:1,up?1:0)
      offset.normalize()
      const x=T.MathUtils.clamp((end.x+1)*width/2+offset.x*41,32,width-32)
      let y=T.MathUtils.clamp((end.y+1)*height/2+offset.y*22,14,height-14)
      if(previous&&Math.abs(previous.x-x)<64&&Math.abs(previous.y-y)<27)
        y=previous.y+(previous.y+28<height-14?28:-28)
      previous=new T.Vector3(x,y,0)
      tag.position.set(2*x/width-1,2*y/height-1,0).unproject(camera)
      const span=new T.Vector3(2*x/width-1,2*y/height-1+2/height,0).unproject(camera).distanceTo(tag.position)
      tag.scale.set(60*span,22*span,1)
    }
  }
  private frontLength=1
  showBlock(center:T.Vector3,size:T.Vector3,q:T.Quaternion,point:T.Vector3){
    this.box.visible=true
    this.box.position.copy(center)
    this.box.quaternion.copy(q)
    this.box.scale.copy(size)
    this.anchor(point)
  }
  aim(origin:T.Vector3,delta:T.Vector3,axis:T.Vector3,unit:number,up:boolean){
    const color=up?0x81ed99:0x58c6ff
    const length=Math.max(unit,delta.length())
    if(!up)this.frontLength=length
    for(const a of [this.cursor,this.arrow]){
      a.position.copy(origin)
      a.setColor(color)
    }
    this.cursor.visible=delta.lengthSq()>1e-10
    if(this.cursor.visible){
      this.cursor.setDirection(delta.clone().normalize())
      this.cursor.setLength(delta.length(),Math.min(delta.length()*.15,length*.05))
    }
    this.arrow.visible=true
    this.arrow.setDirection(axis)
    this.arrow.setLength(length,.1*length,.05*length)
  }
}

// Only the grid of the chosen origin defines the basis, even across moving subgrids.
export function inferAxis(delta:T.Vector3,basis:T.Quaternion,front?:T.Vector3){
  const local=delta.clone().applyQuaternion(basis.clone().invert())
  const locked=front?.clone().applyQuaternion(basis.clone().invert())
  let best=-1
  const axis=new T.Vector3()
  for(const i of (front?[1,2,0]:[2,0,1])){
    if(locked&&Math.abs(locked.getComponent(i))>.5)continue
    const value=local.getComponent(i)
    const score=Math.abs(value)
    if(score<=best+1e-8)continue
    best=score
    axis.set(0,0,0).setComponent(i,score<1e-8?(!front&&i===2?-1:1):Math.sign(value))
  }
  return axis.applyQuaternion(basis).normalize()
}
