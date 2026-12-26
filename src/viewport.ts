import {DatumPreview,inferAxis} from './datum-preview.ts'
import {hexToColorMask} from './types.ts'
import {sectionSurface,sectionUniforms,type Finish,type Cut} from './section.ts'
import {infiniteGrid,datum,type Snap} from './workspace-helpers.ts'
import {AdaptiveDetail} from './adaptive-detail.ts'
import {BalancedPaint,bindPaint,maps} from './balanced-paint.ts'
import {chunk,combine,DepthColumns,type Cover,covered,maskAt,solid,trimFaces} from './surface.ts'
import {armorProxy} from './armor-proxy.ts'
import {loadBalancedLod} from './balanced-lod.ts'
import {tick,submitted,timed} from './perf'
import {bindInput,type Mode} from './input.ts'
import { homeDirection, viewCube } from './view-cube.ts'
import { solvePose, workspaceFromWorld } from './kinematics/pose.ts'
import {collisionReady,collisionParts,makeBody,worldBody,penetrates,type Body} from './collision.ts'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import type { Block, CatalogItem, Grid, MountFace, MountPoint, Project, Vec3 } from './types.ts'
import { blockLocalFaceAxis, gridCellFromFacePoint, logicalBlockFaceCell, mountPointFaceAtLocalHit, mountPointPlaneFrame } from './placement-geometry.ts'
import tileTable from './tiles.json'
import { normalizeNativeMwmPath, parseNativeDummies, parseNativeMwm, type NativeMwm } from './native-mwm.ts'
import { parseModelDds } from './native-dds.ts'
import type { NativeAssetReader } from './local-content.ts'

const DIRECTIONS: Record<string, Vec3> = {
  Forward: [0, 0, -1], Backward: [0, 0, 1], Left: [-1, 0, 0], Right: [1, 0, 0], Up: [0, 1, 0], Down: [0, -1, 0],
}
const vec = (a: Vec3) => new THREE.Vector3(...a)
const basis = (b: Block) => {
  const f = vec(DIRECTIONS[b.forward] ?? DIRECTIONS.Forward)
  const u = vec(DIRECTIONS[b.up] ?? DIRECTIONS.Up)
  const r = new THREE.Vector3().crossVectors(f, u).normalize()
  const back = f.negate()
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(r, u, back))
}
const extents = (b: Block): Vec3 => {
  const f = DIRECTIONS[b.forward] ?? DIRECTIONS.Forward, u = DIRECTIONS[b.up] ?? DIRECTIONS.Up
  const right = [f[1]*u[2]-f[2]*u[1], f[2]*u[0]-f[0]*u[2], f[0]*u[1]-f[1]*u[0]]
  const back = f.map((x) => -x), d = b.dimensions ?? [1,1,1]
  return [0,1,2].map((i) => Math.round(Math.abs(right[i])*d[0] + Math.abs(u[i])*d[1] + Math.abs(back[i])*d[2])) as Vec3
}
const blockLocalFaceNormal = (block: Block, localPoint: Vec3): Vec3 => {
  const axis = blockLocalFaceAxis(localPoint, block.dimensions ?? [1,1,1])
  const forward = DIRECTIONS[block.forward] ?? DIRECTIONS.Forward
  const up = DIRECTIONS[block.up] ?? DIRECTIONS.Up
  const right: Vec3 = [forward[1]*up[2]-forward[2]*up[1], forward[2]*up[0]-forward[0]*up[2], forward[0]*up[1]-forward[1]*up[0]]
  const back = forward.map((value) => -value) as Vec3
  return [0,1,2].reduce((normal, component) => normal.map((value, i) => value + axis[component] * [right,up,back][component][i]) as Vec3, [0,0,0] as Vec3)
}
const hexForBlock = (b: Block, i: number) => {
  if (b.colorHex && /^#[0-9a-f]{6}$/i.test(b.colorHex)) return b.colorHex
  const low = b.subtype.toLowerCase()
  if (low.includes('rotor') || low.includes('hinge') || low.includes('piston')) return '#c77b48'
  return ['#82949a', '#75878d', '#93a2a5', '#687b83'][i % 4]
}

function compactGeometry(models:Array<{model:NativeMwm;tile?:string;frame?:THREE.Matrix4}>){
  const paintUV:number[]=[],layers:string[][]=[]
  const positions:number[]=[],normals:number[]=[],indices:number[]=[]
  const v=new THREE.Vector3()
  for(const {model,tile,frame} of models){
    const transform=frame??new THREE.Matrix4()
    if(tile)transform.setFromMatrix3(new THREE.Matrix3().fromArray(tile.split(',').map(Number)))
    for(const part of model.parts){
      if(part.technique==='GLASS'&&model.parts.some(p=>p.technique!=='GLASS'))continue
      const remap=new Map<number,number>()
      const layer=layers.length
      layers.push(maps(part))
      for(const idx of part.indices){
        let dest=remap.get(idx)
        if(dest===undefined){
          dest=positions.length/3;remap.set(idx,dest)
          v.fromArray(model.positions,idx*3).applyMatrix4(transform)
          positions.push(v.x,v.y,v.z)
          paintUV.push(model.uvs[idx*2]??0,model.uvs[idx*2+1]??0,layer)
          if(model.normals.length){
            v.fromArray(model.normals,idx*3).transformDirection(transform)
            normals.push(v.x,v.y,v.z)
          }
        }
        indices.push(dest)
      }
    }
  }
  const geo=new THREE.BufferGeometry()
  geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3))
  geo.setIndex(indices)
  geo.setAttribute('paintUV',new THREE.Float32BufferAttribute(paintUV,3))
  geo.userData.layers=layers
  if(normals.length===positions.length)geo.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3))
  else geo.computeVertexNormals()
  geo.computeBoundingSphere()
  return geo
}

const drillAxis=new THREE.Vector3(0,0,-1)
import {transformGizmo} from './transform-gizmo.ts'
export class DesignViewport {
  private gizmo?:ReturnType<typeof transformGizmo>
  beginTransform(ids:string[],frame:{gridId:string,origin:Vec3,forward:string,up:string},kind:'move'|'copy'|'rotate',change:(offset:Vec3,axis:'X'|'Y'|'Z',turns:number)=>void){
    this.endTransform()
    const root=this.gridNodes.get(frame.gridId)
    if(!root||!this.project)return
    this.scene.updateMatrixWorld(true)
    const unit=this.project.grids.find(g=>g.id===frame.gridId)?.size==='Small'?.5:2.5
    const pose=root.matrixWorld.clone().multiply(new THREE.Matrix4().compose(vec(frame.origin).addScalar(.5).multiplyScalar(unit),basis(frame as unknown as Block),new THREE.Vector3(1,1,1)))
    const wanted=new Set(ids)
    const blocks=this.project.grids.flatMap(g=>g.blocks.filter(b=>wanted.has(b.id)&&this.blocks.has(b.id)).map(b=>({node:this.blocks.get(b.id)!,unit:g.size==='Small'?.5:2.5,size:b.dimensions??[1,1,1] as Vec3})))
    this.gizmo=transformGizmo(this.canvas,()=>this.camera,this.scene,pose,unit,blocks,kind,change,()=>{this.dirty=true})
  }
  previewTransform(offset:Vec3,axis:'X'|'Y'|'Z',turns:number){this.gizmo?.preview(offset,axis,turns)}
  endTransform(){this.gizmo?.dispose();this.gizmo=undefined}

  readonly renderer: THREE.WebGLRenderer
  readonly scene = new THREE.Scene()
  private readonly perspectiveCamera = new THREE.PerspectiveCamera(44, 1, 0.1, 50000)
  private readonly orthographicCamera = new THREE.OrthographicCamera(-20, 20, 20, -20, 0.1, 50000)
  camera: THREE.Camera = this.perspectiveCamera
  controls: OrbitControls
  private worldAxes=new THREE.AxesHelper(5)
  private localAxesEnabled=true
  showWorldAxes(value:boolean){
    this.worldAxes.visible=value
    for(const sprite of this.worldLabels)sprite.visible=value
    this.dirty=true
  }
  showLocalAxes(value:boolean){
    this.localAxesEnabled=value
    if(this.componentAxes)this.componentAxes.visible=value
    const selected=this.selected && this.blocks.get(this.selected)
    if(selected)selected.traverse(n=>{if(n.userData.blockLocalAxes)n.visible=value})
    this.previewObject?.traverse(n=>{if(n.userData.blockLocalAxes)n.visible=value})
    this.dirty=true
  }
  private groundEnabled=true
  showGround(enabled:boolean){
    this.groundEnabled=enabled
    this.dirty=true
  }
  private ground = infiniteGrid()
  private worldLabels: THREE.Sprite[] = []
  private parallelProjection = false
  private orthoHalfHeight = 20
  private highlighted = new Set<string>()
  private sectionColors=sectionUniforms()
  setSectionFinish(f:Finish){
    const u=this.sectionColors
    u.sectionFill.value=!!f.base
    if(f.base)u.sectionBase.value.set(f.base)
    u.sectionInk.value.set(f.ink)
    u.sectionPattern.value=f.pattern==='cross'?2:f.pattern==='hatch'?1:0
    if(this.cut)this.dirty=true
  }
  cut?:Cut
  private hiddenBlocks = new Set<string>()
  onMultiSelect?: (ids:string[], additive:boolean,toggle?:boolean)=>void
  // Visibility changes require setModel to regenerate exposed armour faces and batches.
  setAssemblyState(selected:Set<string>, hidden:Set<string>) {
    const previous=this.highlighted
    this.highlighted=new Set(selected)
    this.hiddenBlocks=new Set(hidden)
    for(const id of new Set([...previous,...selected])) {
      if(previous.has(id)===selected.has(id)) continue
      const block=this.blocks.get(id)
      if(block)this.styleBlock(id,block)
      const slot=this.overviewSlots.get(id)
      if(slot){
        slot.mesh.setColorAt(slot.i,new THREE.Color(selected.has(id)?'#ffc574':slot.color))
        slot.mesh.instanceColor!.needsUpdate=true
      }
    }
    this.dirty=true
  }
  private symmetryGuides:THREE.Mesh<THREE.PlaneGeometry,THREE.MeshBasicMaterial>[]=[]
  showPlanes(grid?:Grid){
    for(const mesh of this.symmetryGuides){
      mesh.removeFromParent();mesh.geometry.dispose();mesh.material.dispose()
    }
    this.symmetryGuides=[]
    this.dirty=true
    const root=grid&&this.gridNodes.get(grid.id)
    if(!root||!grid?.symmetry)return
    const unit=grid.size==='Large'?2.5:.5
    const bounds=new THREE.Box3()
    for(const b of grid.blocks){
      const size=new THREE.Vector3(...(b.dimensions??[1,1,1])).applyQuaternion(basis(b))
      const min=vec(b.min)
      bounds.expandByPoint(min)
      bounds.expandByPoint(min.add(new THREE.Vector3(Math.abs(size.x),Math.abs(size.y),Math.abs(size.z))))
    }
    const center=bounds.getCenter(new THREE.Vector3())
    const side=(Math.max(...bounds.getSize(new THREE.Vector3()).toArray())+2)*unit
    for(const [i,a] of (['X','Y','Z'] as const).entries()){
      const plane=grid.symmetry[a]
      if(plane==null)continue
      const mesh=new THREE.Mesh(new THREE.PlaneGeometry(side,side),new THREE.MeshBasicMaterial({
        color:[0xff5252,0x4afa88,0x429bff][i],opacity:.18,transparent:true,side:THREE.DoubleSide,depthWrite:false
      }))
      mesh.position.copy(center).setComponent(i,plane+.5).multiplyScalar(unit)
      if(i===0)mesh.rotation.y=Math.PI/2
      if(i===1)mesh.rotation.x=Math.PI/2
      root.add(mesh);this.symmetryGuides.push(mesh)
    }
  }
  private componentAxes?:THREE.Group
  setComponentAxes(gridId?:string,origin?:Vec3,forward='Forward',up='Up'){
    this.componentAxes?.removeFromParent()
    this.dirty=true
    const root=gridId && this.gridNodes.get(gridId)
    if(!root || !origin)return
    const unit=this.project?.grids.find(g=>g.id===gridId)?.size==='Small'?0.5:2.5
    const axes=this.componentAxes ??= this.createLocalAxes(2.5)
    axes.visible=this.localAxesEnabled
    axes.scale.setScalar(unit/2.5)
    axes.position.copy(vec(origin)).addScalar(.5).multiplyScalar(unit)
    axes.quaternion.copy(basis({forward,up} as Block))
    root.add(axes)
  }
  private hiddenGrids=new Set<string>()
  setHiddenGrids(ids:Set<string>){
    this.hiddenGrids=ids
    for(const [id,root] of this.gridNodes)root.visible=!ids.has(id)
    this.dirty=true
  }
  private gridNodes = new Map<string, THREE.Group>()
  private blocks = new Map<string, THREE.Object3D>()
  onPoseIssue?: (message:string) => void
  private poseIssue = ""
  private project?: Project
  private largeScene = false
  private assembling = false
  private slots=new WeakMap<THREE.Mesh,{batch: THREE.InstancedMesh; i:number}>()
  private batches: THREE.InstancedMesh[] = []
  private overviewSlots=new Map<string,{mesh:THREE.InstancedMesh,i:number,color:string}>()
  private overview: THREE.InstancedMesh[] = []
  private coarse = false
  flightGrid(id:string){return this.gridNodes.get(id)!.matrix}
  flightBlock(id:string){return this.blocks.get(id)!.matrix}
  private plumes:THREE.Mesh<THREE.CylinderGeometry,THREE.MeshBasicMaterial>[]=[]
  showPlumes(zones:import('./flight.ts').Zone[]){
    for(const mesh of this.plumes){
      mesh.removeFromParent();mesh.geometry.dispose();mesh.material.dispose()
    }
    this.plumes=[]
    for(const zone of zones){
      const a=vec(zone.start),b=vec(zone.end)
      const mesh=new THREE.Mesh(new THREE.CylinderGeometry(zone.radius,zone.radius,a.distanceTo(b),16),
        new THREE.MeshBasicMaterial({color:zone.hits.length?0xff5033:0xffbb47,transparent:true,opacity:.52,depthWrite:false}))
      mesh.position.lerpVectors(a,b,.5)
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),b.sub(a).normalize())
      mesh.raycast=()=>{}
      this.scene.add(mesh);this.plumes.push(mesh)
    }
    this.dirty=true
  }
  surfaceStyle='textured'
  seams=false
  wire=false
  occlusion=true
  private columns=new Map<string,DepthColumns>()
  private checks=new Map<THREE.Mesh,Cover>()
  private updateVisibility(){
    if(this.coarse||!this.occlusion||this.wire||!this.checks.size)return
    const parallel=this.camera instanceof THREE.OrthographicCamera
    const eye=this.camera.getWorldDirection(new THREE.Vector3()).negate()
    const eyes=new Map<string,THREE.Vector3>()
    for(const grid of this.project?.grids??[]){
      const root=this.gridNodes.get(grid.id)!
      const v=parallel?eye.clone():this.camera.position.clone().sub(root.position).divideScalar(grid.size==='Small'?.5:2.5)
      eyes.set(grid.id,v.applyQuaternion(root.quaternion.clone().invert()))
    }
    for(const [m,cover] of this.checks){
      const v=eyes.get(m.userData.visibilityGrid)
      m.visible=!v||!(covered(cover,v,parallel)||(parallel&&this.lowDetail&&this.columns.get(m.userData.visibilityGrid)?.hidden(m.userData.columnPoints,v)))
    }
  }

  private edges=new WeakMap<THREE.BufferGeometry,THREE.EdgesGeometry>()
  private decorate(mesh:THREE.Mesh){
    const mat=mesh.material as THREE.MeshStandardMaterial
    mat.wireframe=this.wire
    if(this.surfaceStyle==='clay' || this.surfaceStyle==='line'){
      mat.color.set(this.surfaceStyle==='clay'?'#c4c8c8':'#edf2f3')
      mat.userData.baseColor=mat.color.clone()
      mat.metalness=0
    }
    if((this.seams||this.surfaceStyle==='line')&&!this.wire){
      let edge=this.edges.get(mesh.geometry)
      if(!edge){
        edge=new THREE.EdgesGeometry(mesh.geometry,35)
        this.edges.set(mesh.geometry,edge)
      }
      mat.polygonOffset=true;mat.polygonOffsetFactor=1;mat.polygonOffsetUnits=1
      const line=new THREE.LineSegments(edge,new THREE.LineBasicMaterial({color:'#15232a'}))
      line.userData.seam=true;line.raycast=()=>{}
      mesh.add(line)
    }
  }
  private dirty = true
  private lastZoom = 0
  private proxyBoxes = new Map<string,THREE.BufferGeometry>()
  private lastMotion = 0
  private lastCamera = new THREE.Matrix4()


  private makeOverview(grid:Grid, root:THREE.Group) {
    const visible=grid.blocks.filter(b=>!this.hiddenBlocks.has(b.id))
    if (!visible.length) return
    const unit = grid.size === 'Large' ? 2.5 : 0.5
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial(),visible.length)
    const mat = new THREE.Matrix4()
    visible.forEach((b,i)=>{
      const size = vec(extents(b)).multiplyScalar(unit)
      const center = vec(b.min).multiplyScalar(unit).addScaledVector(size,0.5)
      mesh.setMatrixAt(i,mat.makeScale(size.x,size.y,size.z).setPosition(center))
      this.overviewSlots.set(b.id,{mesh,i,color:b.colorHex??"#899699"})
      mesh.setColorAt(i,new THREE.Color(this.highlighted.has(b.id)?'#ffc574':b.colorHex ?? '#899699'))
    })
    mesh.visible=false
    root.add(mesh)
    this.overview.push(mesh)
  }

  private setCoarse(value:boolean) {
    if (this.coarse === value) return
    this.dirty=true
    this.coarse=value
    for (const mesh of this.overview) mesh.visible=value
    for (const mesh of this.batches) mesh.visible=!value
    for (const block of this.blocks.values()) block.visible=!value && !this.hiddenBlocks.has(block.userData.blockId)
  }

  // Batch in grid coordinates so subgrids keep their own joint transforms.
  // Keep the original meshes for exact picking and individual selection.
  private batchNative(changed?:Map<string,Set<string>>) {
    for (const grid of this.project!.grids) {
      const root=this.gridNodes.get(grid.id)!
      const dirty=changed?.get(grid.id)
      if(changed&&!dirty)continue
      if(dirty){
        this.batches=this.batches.filter(batch=>{
          if(batch.parent!==root||!dirty.has(batch.userData.chunk))return true
          this.checks.delete(batch)
          batch.removeFromParent()
          batch.dispose()
          ;(batch.material as THREE.Material).dispose()
          for(const line of batch.children as THREE.LineSegments[]){
            line.geometry.dispose()
            ;(line.material as THREE.Material).dispose()
          }
          return false
        })
      }
      const inv=root.matrixWorld.clone().invert()
      const groups=new Map<string,THREE.Mesh[]>()
      for (const b of grid.blocks) {
        if (this.hiddenBlocks.has(b.id) || b.type==='Drill'||(dirty&&!dirty.has(chunk(b)))) continue
        this.blocks.get(b.id)?.traverse(node=>{
          if (!(node instanceof THREE.Mesh) || !(node.userData.nativeModel || (node.userData.proxyGeometry && (node.geometry instanceof THREE.BoxGeometry || (this.lowDetail && (b.type==="Wheel"||b.type==="CubeBlock")))))) return
          if(node.geometry.index?.count===0)return
          if(dirty){
            this.slots.delete(node)
            node.visible=true
            if(node.userData.cover)this.checks.set(node,node.userData.cover)
          }
          node.userData.chunk=chunk(b)
          const key=chunk(b)+'|'+b.skin+'|'+node.geometry.uuid+'|'+b.color?.join(',')+'|'+b.colorHex+'|'+node.material.userData.baseColor?.getHex()
          const group=groups.get(key)
          if(group)group.push(node)
          else groups.set(key,[node])
        })
      }
      for(const list of groups.values()){
        if(list.length<3)continue
        const source=list[0].material as THREE.MeshStandardMaterial
        const material=source.clone()
        // The per-instance channel carries the selection state, leaving the
        // texture colour and emissive highlight independent of other instances.
        material.color.copy(source.userData.baseColor)
        material.emissive.set(0)
        material.onBeforeCompile=(shader,renderer)=>{

          shader.uniforms.seBrush={value:source.userData.nativePaintMask?new THREE.Color(1,1,1):this.brush}
          shader.uniforms.seBrushMask={value:this.brushMask}
          shader.uniforms.seActive={value:new THREE.Color('#52cce3')}
          shader.uniforms.seWarn={value:new THREE.Color('#ec5d50')}
          shader.uniforms.seGlow={value:[new THREE.Color(0),new THREE.Color('#08788b').multiplyScalar(.26),new THREE.Color('#a83228').multiplyScalar(.4),new THREE.Color('#aa7540').multiplyScalar(.58)]}
          shader.fragmentShader='uniform vec3 seBrush,seBrushMask,seActive,seWarn,seGlow[4];\n'+shader.fragmentShader
            .replace('#include <map_fragment>',`
              int stateIndex = int(vColor.r+0.5);
              totalEmissiveRadiance = seGlow[min(stateIndex,3)];
              if(stateIndex==4){diffuseColor.rgb=seBrush;totalEmissiveRadiance=vec3(0.);}
              if(stateIndex==1) diffuseColor.rgb=mix(diffuseColor.rgb,seActive,0.46);
              if(stateIndex==2) diffuseColor.rgb=mix(diffuseColor.rgb,seWarn,0.4);
              #include <map_fragment>
            `).replace('#include <color_fragment>','')
          source.onBeforeCompile(shader,renderer)
          if(source.userData.nativePaintMask)shader.fragmentShader=shader.fragmentShader.replace('vec3 paintMask = sePaint;', 'vec3 paintMask = stateIndex==4 ? seBrushMask : sePaint;')
        }
        material.customProgramCacheKey=()=>source.customProgramCacheKey()+'-instance-state' 
        const batch=new THREE.InstancedMesh(list[0].geometry,material,list.length)
        batch.userData.chunk=list[0].userData.chunk
        batch.frustumCulled=true
        if(list.every(m=>this.checks.has(m))){
          batch.userData.visibilityGrid=grid.id
          if(this.lowDetail)batch.userData.columnPoints=list.map(m=>this.checks.get(m)!.lo)
          this.checks.set(batch,combine(list.map(m=>this.checks.get(m)!)))
          for(const m of list)this.checks.delete(m)
        }
        batch.visible=!this.coarse
        this.batches.push(batch)
        root.add(batch)
        list.forEach((node,i)=>{
          const local=inv.clone().multiply(node.matrixWorld)
          batch.setMatrixAt(i,local)
          this.slots.set(node,{batch,i})
          node.visible=false
          this.syncSlot(node)
        })
        const seam=list[0].children.find(n=>n.userData.seam) as THREE.LineSegments|undefined
        if(seam){
          const geo=new THREE.InstancedBufferGeometry()
          geo.setAttribute('position',seam.geometry.getAttribute('position'))
          geo.setAttribute('placement',batch.instanceMatrix)
          geo.instanceCount=list.length
          const lines=new THREE.LineSegments(geo,new THREE.ShaderMaterial({
            vertexShader:'#include <common>\n#include <logdepthbuf_pars_vertex>\nattribute mat4 placement; void main(){gl_Position=projectionMatrix*modelViewMatrix*placement*vec4(position,1.);\n#include <logdepthbuf_vertex>\n}',
            fragmentShader:'#include <logdepthbuf_pars_fragment>\nvoid main(){\n#include <logdepthbuf_fragment>\ngl_FragColor=vec4(.08,.14,.165,1.);}'
          }))
          lines.frustumCulled=false;lines.raycast=()=>{}
          batch.add(lines)
        }
      }
    }
  }

  refreshPaintHover(){
    if(this.paintEnabled&&this.lastPointer)this.recheckHover=true
  }
  paintEnabled=false
  private paintTargets=new Set<string>()
  private brushHex?:string
  private brushKey?:string
  private brush=new THREE.Color()
  private brushMask=new THREE.Vector3()
  private nativePaint=new WeakMap<THREE.Material,{paint:THREE.Vector3,original:THREE.Vector3}>()
  previewColor(key?:string,hex?:string,resolve?:()=>string[]){
    if(!hex)key=undefined
    if(key===this.brushKey&&(!key||hex===this.brushHex))return
    const prev=this.paintTargets
    const next=key&&resolve?new Set(resolve()):new Set<string>()
    const changed=hex!==this.brushHex
    this.paintTargets=next
    this.brushKey=key
    this.brushHex=hex
    if(hex&&changed){
      this.brush.set(hex)
      const [h,s,v]=hexToColorMask(hex)
      this.brushMask.set(h,Math.max(0,Math.min(1,s+.8)),v)
    }
    const update=(key:string)=>{
      const group=this.blocks.get(key)
      if(group)this.styleBlock(key,group)
      const slot=this.overviewSlots.get(key)
      if(slot){
        slot.mesh.setColorAt(slot.i,next.has(key)?this.brush:new THREE.Color(this.highlighted.has(key)?'#ffc574':slot.color))
        slot.mesh.instanceColor!.needsUpdate=true
      }
    }
    for(const id of prev)if(!next.has(id))update(id)
    for(const id of next)if(changed||!prev.has(id))update(id)
    this.dirty=true
  }

  private stateColors=[0,1,2,3,4].map(n=>new THREE.Color(n,0,0))
  private syncSlot(node:THREE.Mesh){
    const slot=this.slots.get(node)
    if (!slot) return
    const id=node.userData.blockId
    const state=this.paintTargets.has(id) ? 4 : this.highlighted.has(id) || id===this.selected ? 3 : this.showWarnings && this.colliding.has(id) ? 2 : node.userData.gridId===this.selectedGrid ? 1 : 0
    slot.batch.setColorAt(slot.i,this.stateColors[state])
    slot.batch.instanceColor!.needsUpdate=true
  }

  private catalog: CatalogItem[] = []
  private medium=false
  get balanced(){return this.medium}
  set balanced(value:boolean){
    if(this.medium===value)return
    if(!value)this.paints.dispose()
    this.medium=value
    this.nativeGeometryCache.clear()
    this.clearCompact()
    for(const texture of this.nativeTextureCache.values())void texture.then(t=>t?.dispose())
    this.nativeTextureCache.clear()
  }
  private compact=new Map<string,THREE.BufferGeometry>()
  private clearCompact(){
    // Promoted meshes may have been returned to a batch and are no longer
    // reachable from the scene traversal during model disposal.
    for(const [key,geometry] of this.compact)if(key.startsWith('near/'))geometry.dispose()
    this.compact.clear()
  }
  fixedLod?:1|2|3
  adaptive=false
  private detail=new AdaptiveDetail(m=>this.slots.get(m),id=>{
    const node=this.blocks.get(id)
    if(!node)return
    this.styleBlock(id,node)
    if(this.largeScene)this.pickBounds.set(node,new THREE.Box3().setFromObject(node))
    if(this.placementMode)this.recheckHover=true
    this.dirty=true
  })
  lowDetail=false
  private nativeAssets = new Map<string, NativeAssetReader>()
  private paints=new BalancedPaint(this.nativeAssets)
  private nativeGeometryCache = new Map<string, Promise<NativeMwm | null>>()
  private nativeTextureCache = new Map<string, Promise<THREE.Texture | null>>()
  private modelGeneration = 0
  private raycaster = new THREE.Raycaster()
  private pointer = new THREE.Vector2()
  toolMode?:()=>Mode|undefined
  onTool?:(e:PointerEvent,mode:Mode)=>void
  onRemove?:(id:string)=>void
  onWarn?:(id?:string)=>void
  resetGesture:()=>void
  hitId(e:MouseEvent){
    const r=this.canvas.getBoundingClientRect()
    this.pointer.set(2*(e.clientX-r.left)/r.width-1,1-2*(e.clientY-r.top)/r.height)
    this.raycaster.setFromCamera(this.pointer,this.camera)
    return this.raycaster.intersectObjects(this.pickTargets(),true).find(h=>h.face&&h.object.userData.blockId)?.object.userData.blockId as string|undefined
  }
  private removal:THREE.LineSegments[]=[]
  previewRemoval(ids:Set<string>){
    for(const line of this.removal){line.removeFromParent();line.geometry.dispose();(line.material as THREE.Material).dispose()}
    this.removal=[]
    for(const id of ids){
      const node=this.blocks.get(id)
      if(!node)continue
      const box=new THREE.Box3().setFromObject(node)
      const line=new THREE.Box3Helper(box,0xff3939)
      ;(line.material as THREE.Material).depthTest=false;line.renderOrder=99
      this.scene.add(line);this.removal.push(line)
    }
    this.dirty=true
  }
  private selected?: string
  buildGrid?: string
  private selectedGrid?: string
  private placementMode = false
  private onSelect: (id: string | null) => void = () => {}
  private onPlace: (gridId: string, blockId: string | null, face: Vec3, cell?: Vec3) => void = () => {}
  private onPlacementHover: (gridId: string, blockId: string | null, face: Vec3, cell?: Vec3) => void = () => {}
  private onCollision: (pairs: number) => void = () => {}
  private onHover: (id: string | null) => void = () => {}
  private showWarnings = true
  setCollisionWarningsVisible(value: boolean) {
    this.showWarnings = value
    this.syncSelection()
  }
  private colliding = new Set<string>()
  private collisionPairs = new Set<string>()
  private placementPreview: { block: Block; valid: boolean } | null = null
  private previewObject?: THREE.Group
  private previewGridId?: string
  private previewSignature = ''
  private lastPointer?: { x: number; y: number }
  private recheckHover = false
  private envelopeVisible = false
  private envelopes:THREE.LineSegments[]=[]
  private pendingWires=new Set<string>()
  // Batch lines in grid space: joints move the parent without rebuilding vertices.
  private flushWires(){
    if(!this.envelopeVisible||!this.pendingWires.size)return
    const groups=new Map<THREE.Object3D,number[]>()
    const point=new THREE.Vector3(),local=new THREE.Matrix4(),scale=new THREE.Vector3(1,1,1)
    const emit=(root:THREE.Object3D,values:number[])=>{
      if(!values.length)return
      const buffer=new THREE.InterleavedBuffer(new Float32Array(values),6)
      const geo=new THREE.BufferGeometry()
      geo.setAttribute('position',new THREE.InterleavedBufferAttribute(buffer,3,0))
      geo.setAttribute('color',new THREE.InterleavedBufferAttribute(buffer,3,3))
      const wire=new THREE.LineSegments(geo,new THREE.LineBasicMaterial({
        vertexColors:true,transparent:true,opacity:.74,depthTest:false,depthWrite:false
      }))
      wire.userData.collisionEnvelope=true
      wire.renderOrder=8
      wire.raycast=()=>{}
      root.add(wire);this.envelopes.push(wire)
      values.length=0
    }
    const native=new THREE.Color('#40efd9'),approx=new THREE.Color('#ffb04a')
    for(const id of this.pendingWires){
      const node=this.blocks.get(id),root=node?.parent
      if(!node||!root||this.hiddenBlocks.has(id))continue
      let data=groups.get(root)
      if(!data){data=[];groups.set(root,data)}
      node.updateMatrix()
      const color=node.userData.nativeCollision?native:approx
      for(const shape of this.bodies.get(id)??[]){
        local.compose(shape.pos,shape.rot,scale).premultiply(node.matrix)
        const pos=shape.wire.getAttribute('position')
        for(let i=0;i<pos.count;i++){
          point.fromBufferAttribute(pos,i).applyMatrix4(local)
          data.push(point.x,point.y,point.z,color.r,color.g,color.b)
        }
        if(data.length>=393216)emit(root,data)
      }
    }
    for(const [root,values] of groups)emit(root,values)
    this.pendingWires.clear()
  }

  constructor(private canvas: HTMLCanvasElement) {
    void collisionReady.then(()=>{this.ready=true;if(this.project)this.refreshCollisionCandidates()})
    canvas.title = '拖动鼠标旋转视角；滚轮缩放。放置模式下：单击安装面放置，拖动仍可旋转视角。'
    canvas.setAttribute('aria-label', '三维设计视口。中键拖动旋转视角，滚轮缩放。')
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, logarithmicDepthBuffer:true })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.renderer.setClearColor('#171d20', 1)
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    this.perspectiveCamera.position.copy(homeDirection()).multiplyScalar(40)
    this.orthographicCamera.position.copy(this.perspectiveCamera.position)
    this.controls = this.navigation()
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.08
    this.controls.target.set(0, 0, 0)
    this.scene.add(new THREE.HemisphereLight('#dbe8ed', '#344044', 2.3))
    // A neutral studio environment supplies reflections for metallic game materials.
    const pmrem = new THREE.PMREMGenerator(this.renderer)
    const room = new RoomEnvironment()
    this.scene.environment = pmrem.fromScene(room, 0.04).texture
    this.scene.environmentIntensity = 0.8
    room.dispose(); pmrem.dispose()
    const key = new THREE.DirectionalLight('#fff4dd', 3.1)
    key.position.set(18, 30, 14); key.castShadow = true; this.scene.add(key)
    const fill = new THREE.DirectionalLight('#6c9cc0', 1.2)
    fill.position.set(-20, 10, -16); this.scene.add(fill)
    this.worldAxes.material.depthTest=false
    this.worldAxes.material.depthWrite=false
    this.worldAxes.material.transparent=true
    this.worldAxes.material.opacity=.9
    this.worldAxes.renderOrder=10000
    const negative=new THREE.AxesHelper(5)
    negative.scale.setScalar(-1)
    negative.material.transparent=true
    negative.material.opacity=.52
    negative.material.depthTest=negative.material.depthWrite=false
    negative.renderOrder=10000
    this.worldAxes.add(negative)
    this.scene.add(this.ground, this.worldAxes)
    // Match Space Engineers grid coordinates: +X right (red), +Y up (green),
    // +Z backward (blue); the ship's Forward direction is -Z.
    const axisLabels=['+X 右','+Y 上','+Z 后','−X 左','−Y 下','−Z 前']
    for (const [index,label] of axisLabels.entries()) {
      const canvas = document.createElement('canvas'); canvas.width = 224; canvas.height = 96
      const context = canvas.getContext('2d')!
      context.font = 'bold 48px Arial, Microsoft YaHei'; context.textAlign = 'center'; context.textBaseline = 'middle'
      context.fillStyle = ['#ff8078','#82ed96','#8dbdff'][index%3]; context.shadowColor = '#101619'; context.shadowBlur = 9
      context.lineWidth=7;context.strokeStyle='#101619'
      const map=new THREE.CanvasTexture(canvas)
      const drawAxis=()=>{
        const en=document.documentElement.lang==='en'
        const text=en ? ['+X Right','+Y Up','+Z Back','−X Left','−Y Down','−Z Front'][index] : label
        context.clearRect(0,0,224,96)
        context.strokeText(text,112,48,208)
        context.fillText(text,112,48,208)
        map.needsUpdate=true
      }
      drawAxis()
      window.addEventListener('sede-language',drawAxis)
      map.addEventListener('dispose',()=>window.removeEventListener('sede-language',drawAxis))
      map.colorSpace=THREE.SRGBColorSpace
      map.minFilter=THREE.LinearFilter
      map.generateMipmaps=false
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({map,transparent:true,depthTest:false}))
      sprite.renderOrder=10001; sprite.material.depthWrite=false; sprite.name=label; this.scene.add(sprite); this.worldLabels.push(sprite)
    }
    for(const type of ['pointerleave','pointerdown','pointercancel']){
      canvas.addEventListener(type,()=>{this.previewColor();this.lastPointer=undefined;if(this.originPick)this.clearDatumHover()},true)
    }
    this.resetGesture=bindInput(canvas,{
      mode:()=>this.originPick?'origin':this.toolMode?.()??(this.placementMode?'place':'select'),
      click:e=>timed('click',()=>this.pick(e)),hit:e=>this.hitId(e),fit:()=>this.fit(),
      warn:id=>this.onWarn?.(id),remove:id=>this.onRemove?.(id),
      tool:(e,mode)=>this.onTool?.(e,mode),
      box:(x,y,e)=>{
      const rect=canvas.getBoundingClientRect(),p=new THREE.Vector3(),ids:string[]=[]
      this.scene.updateMatrixWorld(true)
      this.camera.updateMatrixWorld()
      for(const [id,node] of this.blocks){
        if(this.hiddenBlocks.has(id)||this.hiddenGrids.has(node.userData.gridId))continue
        p.setFromMatrixPosition(node.matrixWorld).project(this.camera)
        if(Math.abs(p.z)>1||Math.abs(p.x)>1||Math.abs(p.y)>1)continue
        const sx=rect.left+(p.x+1)*rect.width/2,sy=rect.top+(1-p.y)*rect.height/2
        if((sx-x)*(sx-e.clientX)<=0&&(sy-y)*(sy-e.clientY)<=0)ids.push(id)
      }
      this.onMultiSelect?.(ids,e.ctrlKey||e.metaKey)
      }
    })
    canvas.addEventListener('pointermove',e=>{if(!e.buttons)timed('hover',()=>this.hover(e))})
    new ResizeObserver(() => this.resize()).observe(this.canvas)
    this.resize()
    this.animate()
  }

  setOnSelect(fn: (id: string | null) => void) { this.onSelect = fn }
  setOnHover(fn: (id: string | null) => void) { this.onHover = fn }
  setOnPlace(fn: (gridId: string, blockId: string | null, face: Vec3, cell?: Vec3) => void) { this.onPlace = fn }
  setOnPlacementHover(fn: (gridId: string, blockId: string | null, face: Vec3, cell?: Vec3) => void) { this.onPlacementHover = fn }
  private definitions = new Map<string,CatalogItem>()
  setCatalog(items: CatalogItem[]) {
    if(this.catalog===items)return
    this.catalog = items
    this.definitions = new Map(items.map(item=>[[item.type,item.subtype,item.size].join('/'),item]))
  }
  setNativeAssets(files: Map<string, NativeAssetReader>) {
    if (files === this.nativeAssets) return
    for (const texture of this.nativeTextureCache.values()) void texture.then((value) => value?.dispose())
    this.paints.dispose()
    this.paints=new BalancedPaint(files)
    this.nativeAssets = files
    this.nativeGeometryCache.clear()
    this.nativeTextureCache.clear()
  }
  getNativeTextureStatus() {
    return this.renderer.extensions.has('EXT_texture_compression_bptc') ? 'GPU BC7/BPTC' : 'CPU BC7 解码'
  }
  setPlacementMode(value: boolean) {
    this.dirty = true
    if(!value)this.showMirrorGhosts()
    this.placementMode = value
    this.canvas.title = value
      ? '放置模式：单击安装面放置方块；按住鼠标中键拖动旋转视角，滚轮缩放。'
      : '拖动鼠标旋转视角；滚轮缩放。'
    this.canvas.setAttribute('aria-label', value
      ? '三维设计视口。单击安装面放置方块；中键拖动旋转视角，滚轮缩放。'
      : '三维设计视口。中键拖动旋转视角，滚轮缩放。')
    if (!value && this.previewObject) this.previewObject.visible = false
    else if (value) this.refreshPlacementPreview()
  }
  setOnCollision(fn: (pairs: number) => void) { this.onCollision = fn }
  collisionReport(){
    if(!this.ready)throw Error('Collision engine not ready')
    return Array.from(this.collisionPairs,key=>key.split('|'))
  }
  capturePNG(){
    // Read in the render task, before WebGL discards the drawing buffer.
    const canvas=this.renderer.domElement
    if(!canvas.width||!canvas.height||this.renderer.getContext().isContextLost())throw Error('视窗不可用')
    this.renderer.render(this.scene,this.camera)
    return new Promise<Blob>((resolve,reject)=>canvas.toBlob(
      blob=>blob?resolve(blob):reject(Error('无法生成图片')),'image/png'))
  }
  captureCanvas(clean=false){
    const helpers=clean?[this.ground,this.worldAxes,...this.worldLabels]:[]
    const visible=helpers.map(obj=>obj.visible)
    try{
      helpers.forEach(obj=>obj.visible=false)
      this.renderer.render(this.scene,this.camera)
    }finally{
      helpers.forEach((obj,i)=>obj.visible=visible[i])
      if(clean)this.dirty=true
    }
    const src=this.renderer.domElement, out=document.createElement('canvas')
    const ratio=Math.min(1,1280/Math.max(src.width,src.height))
    out.width=Math.max(1,Math.round(src.width*ratio))
    out.height=Math.max(1,Math.round(src.height*ratio))
    out.getContext('2d')!.drawImage(src,0,0,out.width,out.height)
    return out.toDataURL('image/jpeg',0.88).split(',')[1]
  }
  getCollisionPairIds() { return new Set(this.collisionPairs) }
  setPlacementPreview(block: Block | null, valid = true, gridId?: string) {
    if(!block)this.showMirrorGhosts()
    this.placementPreview = block ? { block: structuredClone(block), valid } : null
    this.previewGridId = gridId ?? this.buildGrid
    this.refreshPlacementPreview()
  }
  setCollisionEnvelopeVisible(value: boolean) {
    this.dirty = true
    this.envelopeVisible = value
    for (const envelope of this.envelopes) envelope.visible = value
    this.flushWires()
  }
  setParallelProjection(value: boolean) {
    this.dirty = true
    if (value === this.parallelProjection) return
    const target = this.controls.target.clone()
    const current = this.camera
    const position = current.position.clone()
    const quaternion = current.quaternion.clone()
    const up = current.up.clone()
    const viewDirection = position.clone().sub(target).normalize()
    const perspectiveScale = Math.tan(THREE.MathUtils.degToRad(this.perspectiveCamera.fov / 2))
    const distance = current instanceof THREE.OrthographicCamera
      ? Math.max(this.orthoHalfHeight / Math.max(current.zoom, 1e-6) / perspectiveScale, 0.01)
      : Math.max(position.distanceTo(target), 0.01)
    const previous = this.controls
    previous.dispose()
    this.parallelProjection = value
    this.camera = value ? this.orthographicCamera : this.perspectiveCamera
    if (value) {
      this.camera.position.copy(position)
      this.camera.quaternion.copy(quaternion)
      this.camera.up.copy(up)
      this.orthographicCamera.zoom = 1
      this.orthoHalfHeight = distance * perspectiveScale
      this.updateOrthographicFrustum()
    } else {
      this.camera.position.copy(target).addScaledVector(viewDirection, distance)
      this.camera.quaternion.copy(quaternion)
      this.camera.up.copy(up)
      this.perspectiveCamera.zoom = 1
    }
    this.controls = this.navigation()
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.08
    this.controls.target.copy(target); this.controls.update()
    this.resize()
  }

  // Only called for append-only placements. Existing meshes, picking IDs,
  // collision shapes and native instanced batches stay attached.
  appendPlaced(project:Project,selected?:string,selectedGrid?:string){
    if(this.project!==project||this.assembling||this.coarse)return false
    const count=project.grids.reduce((n,g)=>n+g.blocks.length,0)
    if((count>=(this.lowDetail||this.balanced?350:3000))!==this.largeScene)return false
    const generation=this.modelGeneration
    const sameGrids=this.gridNodes.size===project.grids.length
    const dirty=new Map<string,Set<string>>()
    const fresh=new Set<string>()
    const removed=new Set<string>()
    // Pure deletions on a rigid grid can reuse unrelated chunks. Rebuild
    // complex joint edits and already-merged envelope overlays atomically.
    if(count<this.blocks.size){
      if(!this.lowDetail||!sameGrids||project.grids.length!==1||this.envelopes.length)return false
      const grid=project.grids[0],ids=new Set(grid.blocks.map(b=>b.id))
      if(grid.blocks.some(b=>!this.blocks.has(b.id)))return false
      const changed=new Set<string>()
      dirty.set(grid.id,changed)
      for(const [id,node] of this.blocks){
        if(ids.has(id))continue
        const min=node.userData.cells.min
        removed.add(min.join(','))
        changed.add(min.map((v:number)=>Math.floor(v/24)).join(','))
        node.traverse(n=>{
          if(n instanceof THREE.Mesh){this.checks.delete(n);n.material.dispose()}
        })
        node.removeFromParent()
        if(node.userData.nativeCollision)this.nativeCount--
        this.blocks.delete(id);this.bodies.delete(id);this.pendingWires.delete(id);this.pickBounds.delete(node)
        const slot=this.overviewSlots.get(id)
        if(slot){
          slot.mesh.setMatrixAt(slot.i,new THREE.Matrix4().makeScale(0,0,0))
          slot.mesh.instanceMatrix.needsUpdate=true
          this.overviewSlots.delete(id)
        }
      }
    }
    this.setPlacementPreview(null,false)
    for(const grid of project.grids){
      const added=grid.blocks.filter(b=>!this.blocks.has(b.id))
      if(!added.length&&!removed.size)continue
      let root=this.gridNodes.get(grid.id)
      if(!root){
        root=new THREE.Group()
        root.visible=!this.hiddenGrids.has(grid.id)
        root.userData.editorGrid=true;root.userData.gridId=grid.id
        this.scene.add(root);this.gridNodes.set(grid.id,root)
      }
      const cells=new Set(grid.blocks.filter(b=>solid(b)&&!this.hiddenBlocks.has(b.id)).map(b=>b.min.join(',')))
      if(this.lowDetail)this.columns.set(grid.id,new DepthColumns(cells))
      const addedOriginally=new Set(added.map(b=>b.id))
      const newCells=new Set(added.filter(solid).map(b=>b.min.join(',')))
      for(const key of removed)newCells.add(key)
      const changed=dirty.get(grid.id)??new Set<string>()
      dirty.set(grid.id,changed)
      // Rebuild the six immediate neighbours only. Retire their old instance
      // slots without invalidating the remaining blocks in the chunk.
      if(newCells.size)for(const b of grid.blocks){
        const old=this.blocks.get(b.id)
        if(!old||!(b.dimensions??[1,1,1]).every(n=>n===1)||!maskAt(b,newCells))continue
        if(!solid(b)&&!this.lowDetail&&!(b.type==='CubeBlock'&&/armor/i.test(b.subtype)))continue
        old.traverse(n=>{
          if(!(n instanceof THREE.Mesh))return
          this.checks.delete(n)
          const slot=this.slots.get(n)
          if(slot){
            slot.batch.setMatrixAt(slot.i,new THREE.Matrix4().makeScale(0,0,0))
            slot.batch.instanceMatrix.needsUpdate=true
          }
          n.material.dispose()
        })
        if(old.userData.nativeCollision)this.nativeCount--
        this.pickBounds.delete(old)
        old.removeFromParent()
        this.blocks.delete(b.id)
        added.push(b)
      }
      for(const block of added){
        changed.add(chunk(block))
        fresh.add(block.id)
        this.addBlockMesh(grid,block,grid.blocks.indexOf(block),root,cells)
        if(!addedOriginally.has(block.id)&&this.envelopes.length)this.pendingWires.delete(block.id)
        const node=this.blocks.get(block.id)!
        void this.loadNativeModel(block,grid,node,generation,block.type==='CubeBlock'&&/armor/i.test(block.subtype)?cells:undefined).then(()=>{
          if(generation===this.modelGeneration&&node.parent){
            if(this.largeScene)this.pickBounds.set(node,new THREE.Box3().setFromObject(node))
            this.dirty=true
          }
        })
      }
      if(this.largeScene)this.makeOverview({...grid,blocks:added.filter(b=>addedOriginally.has(b.id))},root)
    }
    this.flushWires()
    this.applyPose()
    this.scene.updateMatrixWorld(true)
    if(this.largeScene&&this.lowDetail)this.batchNative(dirty)
    if(this.largeScene)for(const id of fresh){
      const node=this.blocks.get(id)!
      this.pickBounds.set(node,new THREE.Box3().setFromObject(node))
    }
    this.selectExisting(selected,selectedGrid)
    // Existing pairs cannot change when only new blocks are appended to rigid grids.
    // In a single grid the placement resolver already rejected overlapping cells.
    if(sameGrids&&project.grids.length===1)this.onCollision(this.collisionPairs.size)
    else this.refreshCollisionCandidates(sameGrids?fresh:undefined)
    this.dirty=true
    return true
  }

  setModel(project: Project, selected: string | undefined, selectedGrid: string | undefined, refit = false) {
    this.showMirrorGhosts()
    this.detail.reset()
    const generation = ++this.modelGeneration
    this.previewColor()
    this.project = project
    for(const mesh of [...this.overview,...this.batches]) mesh.dispose()
    this.columns.clear()
    this.checks.clear()
    this.batches=[]; this.overview=[]; this.coarse=false
    this.largeScene=project.grids.reduce((n,g)=>n+g.blocks.length,0)>=(this.lowDetail||this.balanced?350:3000)
    this.assembling=this.largeScene
    this.proxyBoxes.clear()
    this.clearCompact()
    this.renderer.shadowMap.enabled=!this.largeScene&&!this.balanced&&!this.lowDetail
    const tasks: Promise<void>[]=[]
    this.selected = selected
    this.selectedGrid = selectedGrid
    this.bodies.clear();this.nativeCount=0
    this.drillHeads.clear()
    this.pickBounds.clear()
    this.componentAxes?.removeFromParent()
    this.overviewSlots.clear()
    this.blocks.clear(); this.gridNodes.clear(); this.envelopes=[];this.pendingWires.clear()
    if (this.previewObject) {
      this.previewObject.traverse((node) => {
        const mesh = node as THREE.Mesh
        const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []
        for (const material of materials) material.dispose()
      })
      this.previewObject.parent?.remove(this.previewObject); this.previewObject = undefined
    }
    const disposed = new Set<THREE.BufferGeometry>()
    for (const child of [...this.scene.children]) if (child.userData.editorGrid) {
      child.traverse((node) => {
        if(node.name==="section-surfaces"&&node instanceof THREE.InstancedMesh)node.dispose()
        const resource = node as THREE.Mesh
        if(resource.geometry && !disposed.has(resource.geometry)){ disposed.add(resource.geometry); resource.geometry.dispose() }
        const materials = Array.isArray(resource.material) ? resource.material : resource.material ? [resource.material] : []
        for (const material of materials) material.dispose()
      })
      this.scene.remove(child)
    }
    for (const grid of project.grids) {
      const root = new THREE.Group()
      root.visible=!this.hiddenGrids.has(grid.id); root.userData.editorGrid = true
      root.userData.gridId = grid.id
      this.scene.add(root)
      this.gridNodes.set(grid.id, root)
      const faces=this.cut?.faces.get(grid.id)?.filter(f=>!this.hiddenBlocks.has(f.owner))
      if(faces?.length)root.add(sectionSurface(faces,grid.size==='Large' ? 2.5 : .5,this.sectionColors))
      // Only full unit armour can occlude another plate; moving grids never share this index.
      const cells = new Set(grid.blocks.filter(b=>solid(b)&&!this.hiddenBlocks.has(b.id)).map(b=>b.min.join(',')))
      if(this.lowDetail)this.columns.set(grid.id,new DepthColumns(cells))
      for (const [i, block] of grid.blocks.entries()) {
        this.addBlockMesh(grid, block, i, root,cells)
        const blockNode = this.blocks.get(block.id)
        if (blockNode && !this.lowDetail && !this.hiddenBlocks.has(block.id)) tasks.push(this.loadNativeModel(block, grid, blockNode, generation, block.type==='CubeBlock'&&/armor/i.test(block.subtype)?cells:undefined))
      }
      if(this.largeScene)this.makeOverview(grid,root)
    }
    this.flushWires()
    this.applyPose()
    if(this.largeScene){
      this.setCoarse(true)
      void Promise.all(tasks).then(()=>{
        if(generation!==this.modelGeneration)return
        this.scene.updateMatrixWorld(true)
        this.batchNative()
        this.cachePickBounds()
        this.assembling=false
        this.setCoarse(false)
      })
    }
    this.syncSelection()
    if (refit) this.fit()
    this.scene.updateMatrixWorld(true)
    this.refreshCollisionCandidates()
    if (this.lastPointer) this.refreshPlacementPreview()
  }

  private addBlockMesh(grid: Grid, block: Block, index: number, root: THREE.Group,cells?:Set<string>) {
    const unit = grid.size === 'Large' ? 2.5 : 0.5
    const size = extents(block)
    const group = new THREE.Group()
    group.visible=!this.hiddenBlocks.has(block.id)
    group.position.set((block.min[0] + size[0] / 2) * unit, (block.min[1] + size[1] / 2) * unit, (block.min[2] + size[2] / 2) * unit)
    group.quaternion.copy(basis(block))
    group.userData.blockId = block.id; group.userData.gridId = grid.id
    if (block.id === this.selected) {
      const axes = this.createLocalAxes(unit)
      axes.visible = this.localAxesEnabled
      group.add(axes)
    }
    root.add(group)
    const low = block.subtype.toLowerCase()
    const rotorBase = low === 'largestator' || low === 'smallstator'
    const rotorHead = low === 'largerotor' || low === 'smallrotor'
    if (rotorBase || rotorHead) {
      // Use the vanilla model offset and rotor dummy as the anchor, then draw a
      // compact, metallic assembly proxy until local MWM rendering is available.
      const modelOffsetY = low === 'largestator' ? -1.25 : low === 'smallstator' ? -0.25 : 0
      const dummyY = low === 'largestator' ? 0.4208642244 : low === 'smallstator' ? 0.0360398926 : 0
      const shell = new THREE.MeshStandardMaterial({ color: '#566267', roughness: 0.72, metalness: 0.42 })
      const dark = new THREE.MeshStandardMaterial({ color: '#30383b', roughness: 0.62, metalness: 0.58 })
      const steel = new THREE.MeshStandardMaterial({ color: '#a6b2b3', roughness: 0.36, metalness: 0.78 })
      for (const material of [shell,dark,steel]) {
        if (block.colorHex) material.color.lerp(new THREE.Color(block.colorHex), 0.68)
        material.userData.baseColor = material.color.clone()
      }
      const addPart = (geometry: THREE.BufferGeometry, material: THREE.MeshStandardMaterial, x: number, y: number, z: number) => {
        const part = new THREE.Mesh(geometry, material)
        part.position.set(x,y,z); part.castShadow = true; part.receiveShadow = true
        part.userData.blockId = block.id; part.userData.gridId = grid.id; part.userData.proxyGeometry = true
        group.add(part)
      }
      if (rotorBase) {
        const pivotY = modelOffsetY + dummyY
        const housingCenter = modelOffsetY - unit * 0.2
        addPart(new RoundedBoxGeometry(unit*0.78,unit*0.6,unit*0.78,3,unit*0.06),shell,0,housingCenter,0)
        // Keep the vanilla model offset and rotor dummy height, but simplify
        // the stator to its body and the shaft leading to that joint anchor.
        const shaftStart = housingCenter + unit * 0.30
        const shaftHeight = Math.max(unit * 0.08, pivotY - shaftStart)
        const shaftCenter = shaftStart + shaftHeight / 2
        addPart(new THREE.CylinderGeometry(unit * 0.13, unit * 0.16, shaftHeight, 20), steel, 0, shaftCenter, 0)
        addPart(new THREE.CylinderGeometry(unit * 0.22, unit * 0.22, unit * 0.06, 24), dark, 0, pivotY - unit * 0.03, 0)
        // Fixed zero-direction index on the stator housing. Keep it on the
        // same local +Z side as the rotor-head stripe so both references line up.
        const zeroMaterial = new THREE.MeshStandardMaterial({ color: '#4b9cff', emissive: '#102e58', emissiveIntensity: 0.8, roughness: 0.38, metalness: 0.25 })
        const baseStripe = new THREE.Mesh(new RoundedBoxGeometry(unit * 0.045, unit * 0.32, unit * 0.03, 2, unit * 0.01), zeroMaterial)
        baseStripe.position.set(0, housingCenter, unit * 0.395)
        baseStripe.castShadow = true; baseStripe.userData.blockId = block.id; baseStripe.userData.gridId = grid.id; baseStripe.userData.proxyGeometry = true
        baseStripe.raycast = () => {}; group.add(baseStripe)
      } else {
        // Rotor head proxy: a broad top plate and a short, narrow lower post.
        const topH = unit * 0.13, topY = unit / 2 - topH / 2
        const postTop = topY - topH / 2
        // The top grid origin is already placed at the mechanical pivot, so
        // the head post begins at that frame (with a tiny visual overlap).
        const postBottom = -unit * 0.02
        const postH = Math.max(unit * 0.10, postTop - postBottom)
        const postY = (postTop + postBottom) / 2
        addPart(new THREE.CylinderGeometry(unit * 0.39, unit * 0.42, topH, 40), dark, 0, topY, 0)
        addPart(new THREE.CylinderGeometry(unit * 0.32, unit * 0.34, unit * 0.035, 40), steel, 0, topY + topH / 2 + unit * 0.0175, 0)
        addPart(new THREE.CylinderGeometry(unit * 0.12, unit * 0.14, postH, 24), steel, 0, postY, 0)
        addPart(new THREE.CylinderGeometry(unit * 0.18, unit * 0.18, unit * 0.045, 32), dark, 0, postBottom + unit * 0.02, 0)
        // The block frame is +X=Right, +Y=Up, +Z=Backward (Forward=-Z).
        // Match the rotor's BuildInfo zero-direction mark in the editor frame:
        // the stripe runs parallel to the Y spin axis and sits on local +Z.
        const zeroMaterial = new THREE.MeshStandardMaterial({ color: '#4b9cff', emissive: '#102e58', emissiveIntensity: 0.8, roughness: 0.38, metalness: 0.25 })
        const stripeLength = Math.max(unit * 0.3, unit * 0.42)
        const stripe = new THREE.Mesh(new RoundedBoxGeometry(unit * 0.045, stripeLength, unit * 0.045, 2, unit * 0.012), zeroMaterial)
        // Put the marker partly proud of the shaft surface; centering it at
        // 0.115u left it buried inside the 0.14u-radius post and invisible.
        // This position is radial +Z, while the stripe itself runs parallel
        // to the local Y spin axis.
        stripe.position.set(0, (stripeLength / 2) - unit * 0.02, unit * 0.155)
        stripe.castShadow = true; stripe.userData.blockId = block.id; stripe.userData.gridId = grid.id
        stripe.userData.rotorStripe=true
        stripe.raycast = () => {}; group.add(stripe)
      }

      for(const part of group.children)if(part instanceof THREE.Mesh&&part.userData.proxyGeometry)this.decorate(part)
      this.addCollisionBody(group,block,grid,unit)
      this.blocks.set(block.id, group)
      return
    }
    const dimensions = block.dimensions ?? [1,1,1]
    const wheel=this.lowDetail && block.type==='Wheel'
    const armor=(this.lowDetail||this.balanced)&&block.type==='CubeBlock'&&dimensions.every(n=>n===1)
    const key = [wheel?'wheel':armor?block.subtype:'box',unit,...dimensions].join(',')
    let geometry = this.proxyBoxes.get(key) ?? (armor?armorProxy(block.subtype,unit):undefined) ?? (wheel
      ? new THREE.CylinderGeometry(dimensions[0]*unit*.48,dimensions[0]*unit*.48,dimensions[1]*unit*.94,16)
      : new THREE.BoxGeometry(dimensions[0]*unit*.98,dimensions[1]*unit*.98,dimensions[2]*unit*.98))
    this.proxyBoxes.set(key,geometry)
    if(cells && this.lowDetail && dimensions.every(n=>n===1)){
      const mask=maskAt(block,cells,group.quaternion)
      if(mask===63 || armor){
        const box=geometry instanceof THREE.BoxGeometry
        if(solid(block)&&box){
          const k='flush'+unit
          geometry=this.proxyBoxes.get(k)??new THREE.BoxGeometry(unit,unit,unit)
          this.proxyBoxes.set(k,geometry)
        }
        if(mask===63){
          this.addCollisionBody(group,block,grid,unit)
          this.blocks.set(block.id,group)
          return
        }
        else if(mask)geometry=trimFaces(geometry,mask,unit*(box?.5:.495))
      }
    }
    const material = new THREE.MeshStandardMaterial({ color: hexForBlock(block, index), roughness: 0.68, metalness: 0.34 })
    material.userData.baseColor = material.color.clone()
    const mesh = new THREE.Mesh(geometry, material)
    mesh.castShadow = true; mesh.receiveShadow = true
    mesh.userData.blockId = block.id; mesh.userData.gridId = grid.id
    mesh.userData.proxyGeometry = true
    group.add(mesh)
    if(geometry.index?.count!==0){
      this.decorate(mesh)
      if(this.lowDetail&&cells&&dimensions.every(n=>n===1)&&!this.hiddenBlocks.has(block.id)){
        mesh.userData.columnPoints=[block.min]
        mesh.userData.visibilityGrid=grid.id
        mesh.userData.cover={mask:maskAt(block,cells),lo:block.min,hi:block.min}
        this.checks.set(mesh,mesh.userData.cover)
      }
    }else {group.remove(mesh); material.dispose()}

    this.addCollisionBody(group,block,grid,unit)
    this.blocks.set(block.id, group)
  }

  nativeCount=0
  skinMaps=new Map<string,string>()
  private patterned=new WeakMap<THREE.BufferGeometry,Map<string,THREE.BufferGeometry>>()
  private patternTile(base:THREE.BufferGeometry, q:THREE.Quaternion,block:Block,unit:number,pattern:number[],scale:number){
    const [w,h]=pattern.map(x=>Math.max(1,x*Math.max(1,scale)))
    const n=new THREE.Vector3(0,1,0).applyQuaternion(q)
    const pos=base.getAttribute('position'),uv=base.getAttribute('uv')
    if(!uv||w*h<=1)return base
    const normal=n.toArray().findIndex(x=>Math.abs(x)>.9999)
    const a=normal===1?2:normal===0?1:0,b=normal===1?0:normal===0?2:1
    const u=((block.min[a]%w)+w)%w,v=((block.min[b]%h)+h)%h
    const key=[...q.toArray().map(x=>x.toFixed(5)),w,h,u,v,unit,solid(block)].join()
    let cache=this.patterned.get(base)
    if(!cache)this.patterned.set(base,cache=new Map())
    const prev=cache.get(key)
    if(prev)return prev
    const geo=new THREE.BufferGeometry(),coords=new Float32Array(pos.count*2),p=new THREE.Vector3()
    for(const k in base.attributes)geo.setAttribute(k,base.attributes[k])
    geo.setIndex(base.index)
    for(let i=0;i<pos.count;i++){
      p.fromBufferAttribute(pos,i).applyQuaternion(q).divideScalar(unit).addScalar(.5)
      const flat=solid(block)&&normal>=0
      coords[2*i]=flat?(u+p.getComponent(a))/w:u/w+uv.getX(i)/scale
      coords[2*i+1]=flat?(v+p.getComponent(b))/h:v/h+uv.getY(i)/scale
    }
    geo.setAttribute('uv',new THREE.BufferAttribute(coords,2))
    cache.set(key,geo);return geo
  }
  private partGeometry = new WeakMap<Uint32Array, THREE.BufferGeometry>()
  private bodies=new Map<string,Body[]>()
  private ready=false
  private addCollisionBody(group:THREE.Group,block:Block,grid:Grid,unit:number){
    if(block.id.startsWith('preview:')||block.id==='placement-preview')return
    const definition=this.definitions.get([block.type,block.subtype,grid.size].join('/'))
    const native=!!definition?.collision?.length
    const shapes=collisionParts(block,definition,unit).map(part=>makeBody(part,native?definition?.modelOffset:undefined))
    if(native)this.nativeCount++
    this.bodies.set(block.id,shapes)
    group.userData.cells={min:block.min,size:extents(block)}
    group.userData.nativeCollision=native
    this.pendingWires.add(block.id)
  }

  private async loadNativeModel(block: Block, grid: Grid, group: THREE.Object3D, generation: number, cells?: Set<string>, fine=false) {
    const definition = this.definitions.get([block.type,block.subtype,grid.size].join('/'))
    if (this.lowDetail || !definition || (!definition.modelPath && !definition.sideModels?.length)) return
    try {
      const models: Array<{ model:NativeMwm; tile?:string; pattern?:number[]; drill?:number[]; frame?:THREE.Matrix4; path?:string }> = []
      if (definition.modelPath) {
        const model = await this.loadNativeGeometry(definition.modelPath,fine||/armor/i.test(block.subtype))
        if (model) models.push({ model })
        // Each dummy is relative to its immediate parent. Its marker scale
        // does not describe the size of the rendered model.
        const appendParts=async(parent:NativeMwm,path:string,frame:THREE.Matrix4,chain:string[]):Promise<void>=>{
          if(chain.length>=10 || generation!==this.modelGeneration)return
          for(const d of parent.subparts??[]){
            if(models.length>=64)return
            const file=d.file.replaceAll('\\','/')
            if(!/^[\w .\-/]+$/.test(file)||file.includes('..'))continue
            const childPath=normalizeNativeMwmPath(/^models\//i.test(file)?file:path.slice(0,path.lastIndexOf('/')+1)+file)
            if(chain.includes(childPath))continue
            const child=await this.loadNativeGeometry(childPath,fine).catch(()=>null)
            if(!child)continue
            const marker=new THREE.Matrix4().fromArray(d.matrix)
            // The two vanilla InteriorTurret pivots author the same +90° X dummy basis.
            // Its yaw and pitch controllers supply the neutral rotation at rest.
            const pivot=/\/interiorturretbase[12]\.mwm$/i.test(childPath)
            const relative=new THREE.Matrix4().copyPosition(marker)
            if(!pivot)relative.extractRotation(marker).copyPosition(marker)
            if(!relative.elements.every(Number.isFinite))continue
            const next=frame.clone().multiply(relative)
            models.push({model:child,frame:next,path:childPath})
            await appendParts(child,childPath,next,[...chain,childPath])
          }
        }
        if(model && /turret|gatling|missilelauncher|autocannon|shipgrinder|shipwelder/i.test(block.type+' '+block.subtype)){
          const path=normalizeNativeMwmPath(definition.modelPath)
          await appendParts(model,path,new THREE.Matrix4(),[path])
        }else for(const part of definition.drillParts??[]){
          const head=await this.loadNativeGeometry(part.path).catch(()=>null)
          if(head)models.push({model:head,drill:part.matrix})
        }
      } else {
        for (const [index,path] of (definition.sideModels ?? []).entries()) {
          if (!path) continue
          const tile = (tileTable as Record<string,string[]>)[definition.topology ?? 'Box']?.[index]
          if (!tile) return
          if (cells && solid(block) && definition.sideModels?.length === 6) {
            // Vanilla SquarePlate lies on local +Y. Matrix columns are stored consecutively.
            const t = tile.split(',').map(Number)
            const n = new THREE.Vector3(t[3],t[4],t[5]).applyQuaternion(group.quaternion).round()
            if (cells.has(n.add(vec(block.min)).toArray().join(','))) continue
          }
          const model = await this.loadNativeGeometry(path,true)
          if (!model) return
          if(cells&&!solid(block)&&!definition.modelOffset?.some(Boolean)&&(block.dimensions??[1,1,1]).every(n=>n===1)){
            // A whole plate may be dropped only if every vertex lies on a
            // covered cell boundary. Never guess normals of sloping tiles.
            const mask=maskAt(block,cells,group.quaternion)
            if(mask){
              const half=grid.size==='Small'?.25:1.25
              const rotation=new THREE.Matrix3().fromArray(tile.split(',').map(Number))
              const v=new THREE.Vector3()
              let planes=mask
              for(let i=0;i<model.positions.length&&planes;i+=3){
                v.fromArray(model.positions,i).applyMatrix3(rotation)
                let faces=0
                for(let j=0;j<3;j++){
                  const x=v.getComponent(j)
                  if(Math.abs(Math.abs(x)-half)<.0005)faces|=1<<(j*2+Number(x<0))
                }
                planes&=faces
              }
              if(planes)continue
            }
          }
          models.push({model,tile,pattern:definition.patterns?.[index]})
        }
      }
      if (generation !== this.modelGeneration || !group.parent) return
      if (!models.length) {
        if (cells && !definition.modelPath && definition.sideModels?.every(Boolean) && definition.sideModels.length) {
          for (const child of [...group.children]) if (child.userData.proxyGeometry) group.remove(child)
        }
        return
      }
      const nativeRoot = new THREE.Group()
      nativeRoot.name = `native-mwm:${block.subtype}`
      nativeRoot.userData.nativeModel = true
      nativeRoot.userData.blockId = block.id
      nativeRoot.userData.gridId = grid.id
      const offset = definition.modelOffset ?? [0,0,0]
      nativeRoot.position.set(...offset)
      // Keep moving subparts separate. Bake static tile transforms once per
      // shape and exposed-face combination, sharing the result across blocks.
      if(this.balanced && !models.some(m=>m.drill)){
        const cacheKey=(fine?'near/':this.fixedLod?'lod'+this.fixedLod+'/':this.adaptive&&this.largeScene&&!this.seams&&this.surfaceStyle!=='line'?'far/':'mid/')+block.type+'/'+block.subtype+'/'+grid.size+'/'+models.map(m=>m.tile??m.path??'').join('|')
        let geo=this.compact.get(cacheKey)
        if(!geo){
          geo=compactGeometry(models)
          this.compact.set(cacheKey,geo)
        }
        const mat=new THREE.MeshStandardMaterial({color:hexForBlock(block,0),side:THREE.DoubleSide,roughness:.75,metalness:.18})
        mat.userData.baseColor=mat.color.clone()
        if(!/armor/i.test(block.subtype)&&this.surfaceStyle!=='line'&&this.surfaceStyle!=='clay'&&geo.userData.layers.length&&geo.userData.layers.length<=256){
          const atlas=await this.paints.atlas(geo.userData.layers)
          if(generation!==this.modelGeneration||!group.parent)return
          bindPaint(mat,atlas,block.type==='Thrust'&&/^(Large|Small)Block(Large|Small)Thrust$/.test(block.subtype)?geo:undefined)
        }
        const mesh=new THREE.Mesh(geo,mat)
        mesh.userData={blockId:block.id,gridId:grid.id,nativeModel:true}
        nativeRoot.add(mesh)
        if(this.adaptive&&!fine&&definition.modelPath&&this.blocks.get(block.id)===group&&
            !this.seams&&this.surfaceStyle!=='line'&&!this.hiddenBlocks.has(block.id)&&!this.hiddenGrids.has(grid.id)){
          this.detail.add(block.id,{mesh,diameter:Math.max(...(block.dimensions??[1,1,1]))*(grid.size==='Small'?.5:2.5),build:async()=>{
            const temporary=new THREE.Group()
            new THREE.Group().add(temporary)
            await this.loadNativeModel(block,grid,temporary,generation,undefined,true)
            const child=temporary.children[0]?.children[0]
            return child instanceof THREE.Mesh?child:undefined
          }})
        }
      }else for (const entry of models) {
        const sideRoot = new THREE.Group()
        // VRage row basis vectors are Three.js matrix columns. Preserve in-plane rotation.
        if (entry.tile) sideRoot.quaternion.setFromRotationMatrix(new THREE.Matrix4().setFromMatrix3(
          new THREE.Matrix3().fromArray(entry.tile.split(',').map(Number))
        ))
        if(entry.frame){
          sideRoot.name=entry.path??''
          sideRoot.position.setFromMatrixPosition(entry.frame)
          sideRoot.quaternion.setFromRotationMatrix(entry.frame).normalize()
        }
        if(entry.drill){
          const frame=new THREE.Matrix4().fromArray(entry.drill)
          sideRoot.position.setFromMatrixPosition(frame)
          sideRoot.quaternion.setFromRotationMatrix(new THREE.Matrix4().extractRotation(frame))
        }
        nativeRoot.add(sideRoot)
        for (const part of entry.model.parts) {
          if (!part.indices.length) continue
          let geometry = this.partGeometry.get(part.indices)
          if (!geometry) {
          geometry = new THREE.BufferGeometry()
          geometry.setAttribute('position',new THREE.BufferAttribute(entry.model.positions,3))
          if (entry.model.normals.length) geometry.setAttribute('normal',new THREE.BufferAttribute(entry.model.normals,3))
          if (entry.model.uvs.length) geometry.setAttribute('uv',new THREE.BufferAttribute(entry.model.uvs,2))
          geometry.setIndex(new THREE.BufferAttribute(part.indices,1))
          geometry.computeBoundingSphere()
          this.partGeometry.set(part.indices,geometry)
          }
          if(entry.tile&&entry.pattern)geometry=this.patternTile(geometry,group.quaternion.clone().multiply(sideRoot.quaternion),block,grid.size==='Small'?.5:2.5,entry.pattern,entry.model.patternScale||1)
          const base = /chrome/i.test(part.material) ? '#66777c' : /dark|black/i.test(part.material) ? '#343c3f' : /glass/i.test(part.technique) ? '#78b5c7' : '#899699'
          const material = new THREE.MeshStandardMaterial({ color:base, roughness:/chrome/i.test(part.material) ? 0.28 : 0.67, metalness:/chrome|metal/i.test(part.material) ? 0.68 : 0.32, side:THREE.DoubleSide })
          if(part.technique==='GLASS'){
            material.transparent=true
            material.opacity=.19
            material.depthWrite=false
            material.forceSinglePass=true
          }
          material.userData.nativeMaterial = part.material
          material.userData.nativeTechnique = part.technique
          material.userData.nativeTextures = part.textures
          if (block.colorHex) material.color.set(block.colorHex)
          material.userData.baseColor=material.color.clone()
          if(this.balanced&&this.surfaceStyle!=='clay'&&this.surfaceStyle!=='line'){
            // Animated subparts keep their own transforms and material slots.
            const atlas=await this.paints.atlas([maps(part)])
            if(generation!==this.modelGeneration||!group.parent)return
            if(!geometry.hasAttribute('paintUV')){
              const uv=entry.model.uvs,attr=new Float32Array(entry.model.positions.length)
              for(let i=0;i<uv.length/2;i++){attr[3*i]=uv[2*i];attr[3*i+1]=uv[2*i+1]}
              geometry.setAttribute('paintUV',new THREE.BufferAttribute(attr,3))
            }
            material.color.set(hexForBlock(block,0))
            material.userData.baseColor=material.color.clone()
            bindPaint(material,atlas)
          }else if(this.surfaceStyle!=='textured'){
            material.color.set(hexForBlock(block,0))
            material.userData.baseColor=material.color.clone()
          }else{
            const skin=(type:string)=>block.skin?this.skinMaps.get([block.skin,part.material,type].join('|').toLowerCase()):undefined
            const colorPath = skin('ColorMetal')??part.textures.ColorMetalTexture ?? part.textures.DiffuseTexture
            const normalPath = skin("NormalGloss")??part.textures.NormalGlossTexture ?? part.textures.NormalTexture
            const extraPath = skin("Extensions")??part.textures.AddMapsTexture??part.textures.ExtensionsTexture ?? part.textures.ExtrasTexture
            const [colorTexture,normalTexture,extraTexture] = await Promise.all([
              colorPath ? this.loadNativeTexture(colorPath,true) : null,
              normalPath ? this.loadNativeTexture(normalPath,false) : null,
              extraPath ? this.loadNativeTexture(extraPath,false) : null,
            ])
            if (generation !== this.modelGeneration || !group.parent) return
            if (colorTexture) {
              material.map = colorTexture
              material.color.set('#ffffff')
              const [h,s,v] = block.color ?? [0,-0.8,0]
              const paint = new THREE.Vector3(h,Math.min(1,Math.max(0,s+0.8)),v)
              material.userData.nativePaintMask=true
              this.nativePaint.set(material,{paint,original:paint.clone()})
              material.customProgramCacheKey = () => extraTexture ? 'paint-mask' : 'paint-fallback'
              material.onBeforeCompile = shader => {
                shader.uniforms.sePaint = {value:paint}
                shader.uniforms.seExtras = {value:extraTexture}
                shader.fragmentShader = 'uniform vec3 sePaint; uniform sampler2D seExtras;\n' + shader.fragmentShader.replace('#include <map_fragment>',`
                  vec3 paintMask = sePaint;
                  vec4 cm = texture2D(map,vMapUv);
                  vec3 tex = sRGBTransferOETF(vec4(cm.rgb,1.)).rgb;
                  float value = clamp(max(max(tex.r,tex.g),tex.b)+paintMask.z,0.,1.);
                  vec3 hue = clamp(abs(fract(paintMask.x+vec3(0.,2./3.,1./3.))*6.-3.)-1.,0.,1.);
                  vec3 painted = sRGBTransferEOTF(vec4(value*mix(vec3(1.),hue,paintMask.y),1.)).rgb;
                  float mask = ${extraTexture ? 'texture2D(seExtras,vMapUv).a' : '1.0'} * clamp((0.7-cm.a)/0.3,0.,1.);
                  diffuseColor.rgb *= mix(cm.rgb,painted,mask);
                `)
              }
            }
            if (normalTexture) material.normalMap = normalTexture
            material.userData.baseColor = material.color.clone()
            material.needsUpdate = true
          }
          const mesh = new THREE.Mesh(geometry,material)
          mesh.castShadow = true; mesh.receiveShadow = true
          mesh.userData.blockId = block.id; mesh.userData.gridId = grid.id
          mesh.userData.nativeModel = true
          sideRoot.add(mesh)
        }
      }
      if (!nativeRoot.children.length) return
      for (const child of [...group.children]) if (child.userData.proxyGeometry) group.remove(child)
      if(this.blocks.get(block.id)===group){
        nativeRoot.children.forEach((node,i)=>{
          if(models[i]?.drill)this.drillHeads.add(node)
        })
      }
      const cover=cells&&solid(block)&&!definition.modelPath&&definition.sideModels?.length===6
        ?{mask:maskAt(block,cells),lo:block.min,hi:block.min}:undefined
      nativeRoot.traverse(n=>{
        if(!(n instanceof THREE.Mesh))return
        this.decorate(n)
        if(cover&&cover.mask&&this.blocks.get(block.id)===group){
          n.userData.visibilityGrid=grid.id
          n.userData.cover=cover
          this.checks.set(n,cover)
        }
      })
      group.add(nativeRoot)
      if(!fine&&this.balanced&&block.type==='MotorRotor'){
        const old=group.children.find(n=>n.userData.rotorStripe)
        const unit=grid.size==='Small'?.5:2.5
        // Probe the real LOD along local +Z. Follow changes in shaft radius.
        nativeRoot.updateWorldMatrix(true,true)
        const inverse=group.matrixWorld.clone().invert()
        const ray=new THREE.Raycaster(),pts:THREE.Vector3[]=[]
        const dir=new THREE.Vector3(0,0,-1).transformDirection(group.matrixWorld)
        for(let i=0;i<=64;i++){
          const y=unit*(i/64-.5)
          ray.set(new THREE.Vector3(0,y,unit).applyMatrix4(group.matrixWorld),dir)
          const hit=ray.intersectObject(nativeRoot,true)[0]
          if(!hit)continue
          const z=hit.point.applyMatrix4(inverse).z
          if(z>0)pts.push(new THREE.Vector3(0,y,z+unit*.004))
        }
        if(pts.length>1){
          old?.removeFromParent()
          // Continue onto the cap so the reference is visible from above.
          const top=pts.at(-1)!
          const down=new THREE.Vector3(0,-1,0).transformDirection(group.matrixWorld)
          for(let i=16;i>=3;i--){
            ray.set(new THREE.Vector3(0,unit,i*top.z/16).applyMatrix4(group.matrixWorld),down)
            const hit=ray.intersectObject(nativeRoot,true)[0]
            if(hit)pts.push(hit.point.applyMatrix4(inverse).add(new THREE.Vector3(0,unit*.004,0)))
          }
          const stripe=new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts),80,unit*.014,5,false),new THREE.MeshBasicMaterial({color:0x429aff}))
          stripe.userData.rotorStripe=true;stripe.raycast=()=>{}
          group.add(stripe)
        }
      }
      if (this.blocks.get(block.id) === group) this.styleBlock(block.id,group)
      group.updateWorldMatrix(true,true)
      // Loading a native mesh replaces its proxy under a stationary pointer.
      if(this.placementMode && this.lastPointer && this.blocks.get(block.id)===group)this.recheckHover=true
    } catch (error) {
      console.warn(`本机 MWM 读取失败：${definition.modelPath}`,error)
    }
  }

  private loadNativeGeometry(path: string,exactTile=false): Promise<NativeMwm | null> {
    const normalized = normalizeNativeMwmPath(path)
    const useLod=this.balanced&&!exactTile
    const distant=useLod&&this.adaptive&&this.largeScene&&!this.seams&&this.surfaceStyle!=='line'
    const level=this.fixedLod
    const key=useLod?(level?'lod'+level+':':distant?'far:':'lod:')+normalized:normalized
    const cached = this.nativeGeometryCache.get(key)
    if (cached) return cached
    const task = (async () => {
      if(useLod){
        const lod=await loadBalancedLod(normalized,this.nativeAssets,distant,level)
        if(lod)return lod
      }
      const file = this.nativeAssets.get(normalized) ?? this.nativeAssets.get(normalized.replace(/\.mwm$/i,'_lod0.mwm'))
      if (!file) return null
      const bytes=await file.arrayBuffer()
      let model = parseNativeMwm(bytes)
      if (!model.positions.length && model.geometryAsset) {
        const geometryPath = normalizeNativeMwmPath(model.geometryAsset)
        const geometryFile = this.nativeAssets.get(geometryPath) ?? this.nativeAssets.get(geometryPath.replace(/\.mwm$/i,'_lod0.mwm'))
        if (!geometryFile) return null
        model = parseNativeMwm(await geometryFile.arrayBuffer())
      }
      try{
        model.subparts=parseNativeDummies(bytes).filter(d=>/^subpart_/i.test(d.name)&&d.file)
      }catch{ /* A missing marker table should not hide valid geometry. */ }
      return model.positions.length ? model : null
    })()
    this.nativeGeometryCache.set(key,task)
    return task
  }

  private loadNativeTexture(path: string, srgb: boolean): Promise<THREE.Texture | null> {
    if(this.balanced||this.lowDetail)return Promise.resolve(null)
    const normalized = path.replaceAll('\\','/').replace(/\/{2,}/g,'/').replace(/^Content\//i,'').replace(/^\//,'').toLowerCase()
    const key = `${normalized}:${srgb}`
    const cached = this.nativeTextureCache.get(key)
    if (cached) return cached
    const file = this.nativeAssets.get(normalized)
    const task = (async (): Promise<THREE.Texture | null> => {
      if (!file) return null
      try {
      const parsed = parseModelDds(await file.arrayBuffer())
      let texture: THREE.Texture
      if (this.renderer.extensions.has(parsed.dxt5 ? 'WEBGL_compressed_texture_s3tc' : 'EXT_texture_compression_bptc')) {
        const compressed = new THREE.CompressedTexture(parsed.mipmaps,parsed.width,parsed.height,parsed.dxt5 ? THREE.RGBA_S3TC_DXT5_Format : THREE.RGBA_BPTC_Format)
        compressed.generateMipmaps = false
        compressed.minFilter = parsed.mipmaps.length > 1 ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter
        texture = compressed
      } else {
        // Decode a bounded mip when the GPU cannot sample BC7 directly.
        const mip = parsed.mipmaps.find((entry) => entry.width <= 2048 && entry.height <= 2048) ?? parsed.mipmaps.at(-1)!
        const decode = parsed.dxt5 ? (await import('tex-decoder/build/esm/dxt.js')).decodeBC3 : (await import('tex-decoder/build/esm/bc7.js')).decodeBC7
        const pixels = new Uint8Array(decode(mip.data,mip.width,mip.height))
        const decoded = new THREE.DataTexture(pixels,mip.width,mip.height,THREE.RGBAFormat)
        decoded.generateMipmaps = true
        decoded.minFilter = THREE.LinearMipmapLinearFilter
        texture = decoded
      }
      texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
      texture.flipY = false
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping
      texture.magFilter = THREE.LinearFilter
      texture.needsUpdate = true
      return texture
      } catch (error) {
      console.warn(`本机 DDS 读取失败：${path}`,error)
      return null
      }
    })()
    this.nativeTextureCache.set(key,task)
    return task
  }

  private createLocalAxes(unit: number): THREE.Group {
    const axes = new THREE.Group()
    axes.name = 'block-local-xyz'
    axes.userData.blockLocalAxes = true
    axes.visible = false
    const length = unit * 0.78
    const helper = new THREE.AxesHelper(length)
    helper.renderOrder = 5
    const materials = Array.isArray(helper.material) ? helper.material : [helper.material]
    for (const material of materials) {
      material.depthTest = false
      material.depthWrite = false
    }
    helper.raycast = () => {}
    axes.add(helper)
    for (const label of [
      { text:'X', color:'#ff5148', position:[length * 1.22,0,0] as Vec3 },
      { text:'Y', color:'#5be37a', position:[0,length * 1.22,0] as Vec3 },
      { text:'Z', color:'#4b9cff', position:[0,0,length * 1.22] as Vec3 },
    ]) {
      const canvas = document.createElement('canvas'); canvas.width = 96; canvas.height = 96
      const context = canvas.getContext('2d')!
      context.font = 'bold 64px Arial'; context.textAlign = 'center'; context.textBaseline = 'middle'
      context.fillStyle = label.color; context.shadowColor = '#101619'; context.shadowBlur = 10
      context.fillText(label.text,48,48)
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map:new THREE.CanvasTexture(canvas), transparent:true, depthTest:false, depthWrite:false }))
      sprite.position.set(...label.position); sprite.scale.set(unit * 0.28,unit * 0.28,1); sprite.renderOrder = 6; sprite.raycast = () => {}
      axes.add(sprite)
    }
    return axes
  }

  private addMountPointPatches(group: THREE.Group, block: Block, unit: number) {
    if (!this.placementMode) return
    const item = this.catalog.find((entry) => entry.type === block.type && entry.subtype === block.subtype)
    if (!item) return
    const points = item.mountPoints ?? (item.mountFaces ?? []).map((face) => {
      const dims = block.dimensions ?? item.dimensions ?? [1,1,1]
      const size = face === 'Up' || face === 'Down' ? [dims[0],dims[2]] : face === 'Forward' || face === 'Backward' ? [dims[0],dims[1]] : [dims[2],dims[1]]
      return { face,start:[0,0] as [number,number],end:size as [number,number],enabled:true,isDefault:false,propertiesMask:0,exclusionMask:0 }
    })
    const dims = block.dimensions ?? item.dimensions ?? [1,1,1]
    for (const point of points.filter((entry) => entry.enabled)) {
      const u=(point.start[0]+point.end[0])/2, v=(point.start[1]+point.end[1])/2
      let width: number, height: number
      switch (point.face as MountFace) {
        case 'Up': case 'Down': case 'Forward': case 'Backward': case 'Left': case 'Right':
          width=(point.end[0]-point.start[0])*unit; height=(point.end[1]-point.start[1])*unit; break
      }
      const frame=mountPointPlaneFrame(point.face,u,v,dims)
      const position = vec(frame.position).multiplyScalar(unit).addScaledVector(vec(frame.z),0.012)
      const quaternion = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(vec(frame.x),vec(frame.y),vec(frame.z)))
      const color = point.isDefault ? '#f3bd68' : '#57c8cc'
      const geometry = new THREE.PlaneGeometry(width,height)
      const patch = new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({color,transparent:true,opacity:0.08,side:THREE.DoubleSide,depthWrite:false}))
      patch.position.copy(position); patch.quaternion.copy(quaternion); patch.userData.mountPoint=true; patch.raycast=()=>{}
      group.add(patch)
      const outline = new THREE.LineSegments(new THREE.EdgesGeometry(geometry),new THREE.LineBasicMaterial({color,transparent:true,opacity:0.9}))
      outline.position.copy(position); outline.quaternion.copy(patch.quaternion); outline.renderOrder=2; outline.userData.mountPoint=true; outline.raycast=()=>{}
      group.add(outline)
    }
  }

  private applyPose(angles?: Record<string,number>) {
    this.detail.invalidate()
    if(this.plumes.length)this.showPlumes([])
    if (!this.project) return
    const pose = solvePose(this.project, angles)
    const projection = workspaceFromWorld(this.project,pose)
    for (const [id,world] of pose.world) {
      const node = this.gridNodes.get(id)!
      projection.clone().multiply(world).decompose(node.position,node.quaternion,node.scale)
    }
    const children=new Set(this.project.joints.map(j=>j.topGridId))
    const ref=this.project.grids.find(g=>g.id===this.project?.workFrame?.gridId)
      ?? this.project.grids.find(g=>!children.has(g.id)) ?? this.project.grids[0]
    if(ref){
      const unit=ref.size==='Small'?0.5:2.5
      const pos=this.gridNodes.get(ref.id)!.position
      // Keep the helper near the workspace origin, aligned to cell boundaries.
      const phase=(x:number)=>x-Math.round(x/unit)*unit
      this.ground.scale.setScalar(unit/2.5)
      this.ground.position.set(phase(pos.x),0,phase(pos.z))
    }
    const message = pose.issues.join('；')
    if (message !== this.poseIssue) {
      this.poseIssue = message
      this.onPoseIssue?.(message)
    }
  }

  setAngles(angles: Record<string, number>) {
    this.dirty = true
    if (!this.project) return
    this.applyPose(angles)
    this.scene.updateMatrixWorld(true)
    this.cachePickBounds()
    this.refreshCollisionCandidates()
  }

  private refreshCollisionCandidates(fresh?:Set<string>) {
    const directlyConnected = new Set(this.project?.joints.map((joint) => [joint.baseBlockId, joint.topBlockId].sort().join('|')) ?? [])
    if(!this.ready)return
    const entries=Array.from(this.bodies,([id,parts])=>{
      const node=this.blocks.get(id)!
      const position=node.getWorldPosition(new THREE.Vector3())
      const rotation=node.getWorldQuaternion(new THREE.Quaternion())
      const shapes=parts.map(p=>worldBody(p,position,rotation))
      const bounds=new THREE.Box3()
      for(const shape of shapes)bounds.union(shape.bounds)
      return {id,shapes,bounds,grid:node.userData.gridId,cells:node.userData.cells as {min:Vec3,size:Vec3}}
    }).sort((a,b)=>a.bounds.min.x-b.bounds.min.x)
    const colliding=new Set<string>(fresh?this.colliding:[]),pairIds=new Set<string>(fresh?this.collisionPairs:[])
    let pairs=pairIds.size
    const candidates=fresh?entries.filter(e=>fresh.has(e.id)):entries
    for(let i=0;i<candidates.length;i++)for(let j=fresh?0:i+1;j<entries.length;j++){
      const a=candidates[i],b=entries[j]
      if(b.bounds.min.x>=a.bounds.max.x-0.001)break
      if(fresh&&(a===b||fresh.has(b.id)&&a.id>b.id))continue
      // Rigid neighbours share one grid. Native collider margins may cross
      // the cell boundary, but only overlapping cells can conflict here.
      if(a.grid===b.grid && a.cells.min.some((x,k)=>x+a.cells.size[k]<=b.cells.min[k] || b.cells.min[k]+b.cells.size[k]<=x))continue
      if(!a.bounds.intersectsBox(b.bounds))continue
      const key=[a.id,b.id].sort().join('|')
      if(directlyConnected.has(key))continue
      if(!a.shapes.some(x=>b.shapes.some(y=>penetrates(x,y))))continue
      pairs++;colliding.add(a.id);colliding.add(b.id);pairIds.add(key)
    }
    this.colliding = colliding; this.collisionPairs = pairIds
    if(fresh){for(const id of colliding)this.styleBlock(id,this.blocks.get(id)!)}else this.syncSelection()
    this.onCollision(pairs)
  }

  private gridCellAtPoint(root: THREE.Group, point: THREE.Vector3, unit: number, faceNormal?: Vec3): Vec3 {
    const local = root.worldToLocal(point.clone())
    if (faceNormal) return gridCellFromFacePoint([local.x,local.y,local.z],unit,faceNormal)
    const coordinates = [local.x, local.y, local.z]
    return coordinates.map((value) => Math.floor((value + 1e-7) / unit)) as Vec3
  }

  /**
   * Convert a rendered hit into a cell on the block's logical grid bounds.
   * Mechanical models can be vertically offset from their grid origin (the
   * stator housing is lowered to its vanilla model origin), so using the raw
   * hit Y as the tangential anchor can place a side-mounted block a voxel too
   * low. Keep the cursor's tangential cell, but clamp it to the target block's
   * logical footprint and snap the face axis to the exact voxel boundary.
   */
  private gridCellAtBlockFace(root: THREE.Group, block: Block, point: THREE.Vector3, unit: number, normal: Vec3): Vec3 {
    const local = root.worldToLocal(point.clone())
    return logicalBlockFaceCell([local.x,local.y,local.z],unit,block.min,extents(block),normal)
  }

  private placementNormalAtHit(gridRoot: THREE.Group, block: Block, hit: THREE.Intersection, unit: number): Vec3 {
    const blockGroup = this.blocks.get(block.id)
    if (blockGroup) {
      blockGroup.updateWorldMatrix(true,false)
      const localPoint = blockGroup.worldToLocal(hit.point.clone())
      if (block.type !== 'CubeBlock') {
        const item = this.catalog.find((entry) => entry.type === block.type && entry.subtype === block.subtype)
        const dimensions = block.dimensions ?? item?.dimensions ?? [1,1,1]
        const points = item?.mountPoints ?? (item?.mountFaces ?? []).map((face) => {
          const size = face === 'Up' || face === 'Down' ? [dimensions[0],dimensions[2]]
            : face === 'Forward' || face === 'Backward' ? [dimensions[0],dimensions[1]] : [dimensions[2],dimensions[1]]
          return { face,start:[0,0] as [number,number],end:size as [number,number],enabled:true,isDefault:false,propertiesMask:0,exclusionMask:0 }
        })
        // SBC MountPoint coordinates are in grid cells; Three.js hits are in
        // metres (Large=2.5 m/cell, Small=0.5 m/cell).
        const mountFace = mountPointFaceAtLocalHit([localPoint.x,localPoint.y,localPoint.z],dimensions,points,0.22,unit)
        if (mountFace) {
          const localDirection: Record<string, Vec3> = {
            Forward:[0,0,-1], Backward:[0,0,1], Left:[-1,0,0], Right:[1,0,0], Up:[0,1,0], Down:[0,-1,0],
          }
          const direction = localDirection[mountFace]
          return blockLocalFaceNormal(block,direction.map((value,axis) => value * dimensions[axis]) as Vec3)
        }
      }
      // Classify the clicked location against the logical block bounds for all
      // block types. Triangle normals are unreliable on rounded rotor proxies.
      return blockLocalFaceNormal(block,[localPoint.x,localPoint.y,localPoint.z])
    }
    const worldNormal = hit.face!.normal.clone().transformDirection(hit.object.matrixWorld)
    const local = worldNormal.applyQuaternion(gridRoot.getWorldQuaternion(new THREE.Quaternion()).invert())
    const values = [local.x,local.y,local.z], axis = values.map(Math.abs).indexOf(Math.max(...values))
    const face: Vec3 = [0,0,0]; face[axis] = Math.sign(values[axis]) || 1
    return face
  }

  private cachePickBounds(){
    if(!this.largeScene)return
    for(const mesh of this.blocks.values()) this.pickBounds.set(mesh,new THREE.Box3().setFromObject(mesh))
  }
  private pickBounds = new Map<THREE.Object3D,THREE.Box3>()
  symmetryHit(event:MouseEvent){
    const rect=this.canvas.getBoundingClientRect()
    this.pointer.set(2*(event.clientX-rect.left)/rect.width-1,1-2*(event.clientY-rect.top)/rect.height)
    this.raycaster.setFromCamera(this.pointer,this.camera)
    const hit=this.raycaster.intersectObjects(this.pickTargets(),true).find(h=>h.face&&h.object.userData.blockId)
    if(!hit)return
    const grid=this.project?.grids.find(g=>g.id===hit.object.userData.gridId)
    const b=grid?.blocks.find(b=>b.id===hit.object.userData.blockId)
    const root=grid&&this.gridNodes.get(grid.id)
    if(!grid||!b||!root)return
    const unit=grid.size==='Large'?2.5:.5
    const normal=this.placementNormalAtHit(root,b,hit,unit)
    const cell=this.gridCellAtBlockFace(root,b,hit.point,unit,normal)
    return {grid,b,normal,cell:cell.map((v,i)=>v-normal[i]) as Vec3}
  }
  private mirrored:THREE.Group[]=[]
  showMirrorGhosts(grid?:Grid,blocks:Block[]=[],force=false){
    const previous=this.mirrored
    for(const mesh of previous)mesh.removeFromParent()
    this.mirrored=[]
    this.dirty=true
    const root=grid&&this.gridNodes.get(grid.id)
    if(!grid||!root||(!force&&!this.previewObject?.visible))return
    const unit=grid.size==='Large'?2.5:.5
    for(const b of blocks){
      const key=[grid.id,b.type,b.subtype,b.forward,b.up].join('/')
      const old=previous[this.mirrored.length]
      const mesh=old?.userData.mirrorKey===key?old:this.makeGhost(grid,b,true)
      mesh.userData.mirrorKey=key
      this.tintGhost(mesh)
      mesh.traverse(n=>{if(n.userData.blockLocalAxes)n.visible=false})
      const size=extents(b)
      mesh.position.copy(vec(b.min)).addScaledVector(vec(size),.5).multiplyScalar(unit)
      mesh.quaternion.copy(basis(b))
      this.mirrored.push(mesh)
      root.add(mesh)
    }
  }

  private pickTargets(){
    if(!this.largeScene || !this.pickBounds.size || this.spinDrills)return [...this.blocks.values()].filter(n=>!this.hiddenBlocks.has(n.userData.blockId)&&!this.hiddenGrids.has(n.userData.gridId))
    const targets:THREE.Object3D[]=[]
    for(const [mesh,box] of this.pickBounds)if(!this.hiddenBlocks.has(mesh.userData.blockId)&&!this.hiddenGrids.has(mesh.userData.gridId)&&this.raycaster.ray.intersectsBox(box))targets.push(mesh)
    return targets
  }

  private datumView=new DatumPreview()
  private datumPoint?:THREE.Vector3
  private datumFront?:THREE.Vector3
  private datumBasis=new THREE.Quaternion()
  private datumUnit=1
  private datumStep?: (step:number)=>void
  private clearDatumHover(){
    this.datumView.clearHover()
    if(this.datumPoint)this.datumView.anchor(this.datumPoint,this.datumFront)
    this.dirty=true
  }
  private snapPoint(hit:THREE.Intersection){
    const {blockId,gridId}=hit.object.userData
    const g=this.project?.grids.find(v=>v.id===gridId)
    const b=g?.blocks.find(v=>v.id===blockId)
    const root=g&&this.gridNodes.get(g.id)
    if(!b||!root||!g)return
    const unit=g.size==='Small' ? .5 : 2.5
    const lo=vec(b.min).multiplyScalar(unit)
    const hi=lo.clone().addScaledVector(vec(extents(b)),unit)
    const point=root.localToWorld(datum(root.worldToLocal(hit.point.clone()),lo,hi,this.snap))
    const center=root.localToWorld(lo.clone().lerp(hi,.5))
    const q=root.getWorldQuaternion(new THREE.Quaternion())
    this.datumView.showBlock(center,hi.sub(lo),q,point)
    this.dirty=true
    return point
  }
  private aimDatum(hit?:THREE.Intersection){
    const origin=this.datumPoint!
    const plane=new THREE.Plane().setFromNormalAndCoplanarPoint(this.camera.getWorldDirection(new THREE.Vector3()),origin)
    const cursor=this.raycaster.ray.intersectPlane(plane,new THREE.Vector3())??origin
    const delta=(hit?.point??cursor).clone().sub(origin)
    const axis=inferAxis(delta,this.datumBasis,this.datumFront)
    this.datumView.aim(origin,delta,axis,this.datumUnit,!!this.datumFront)
    this.dirty=true
    return axis
  }
  private snap:Snap="角点"
  private originPick?: (point:THREE.Vector3,front?:THREE.Vector3,up?:THREE.Vector3)=>void
  pickDirection(gridId:string,finish:(point:THREE.Vector3,front?:THREE.Vector3,up?:THREE.Vector3)=>void,guide:(step:number)=>void){
    const root=this.gridNodes.get(gridId)
    if(!root)return
    this.pickOrigin(finish,"角点",guide)
    this.datumPoint=new THREE.Vector3()
    root.getWorldQuaternion(this.datumBasis)
    this.datumUnit=this.project?.grids.find(g=>g.id===gridId)?.size==='Small'?.5:2.5
    this.clearDatumHover()
    this.datumStep?.(1)
  }
  pickOrigin(fn?: (point:THREE.Vector3,front?:THREE.Vector3,up?:THREE.Vector3)=>void,snap:Snap="角点",step?:(step:number)=>void){
    this.datumPoint=this.datumFront=undefined
    this.datumStep=step
    this.clearDatumHover()
    if(fn)this.scene.add(this.datumView)
    else this.datumView.removeFromParent()
    this.dirty=true
    this.snap=snap
    this.originPick=fn
    this.canvas.style.cursor=fn?'crosshair':''
  }
  // Store metres in the reference grid. A moving child must not become
  // the new reference just because its surface was used as a datum.
  workFrameAt(id:string,point:THREE.Vector3){
    const root=this.gridNodes.get(id)!
    return {gridId:id,origin:root.worldToLocal(point.clone()).toArray() as Vec3,
      rotation:root.getWorldQuaternion(new THREE.Quaternion()).toArray()}
  }
  assemblyCenter(){
    const bounds=new THREE.Box3()
    this.scene.updateMatrixWorld(true)
    for(const g of this.project?.grids??[]){
      const root=this.gridNodes.get(g.id)!
      const unit=g.size==='Large'?2.5:0.5
      for(const b of g.blocks){
        const lo=vec(b.min).multiplyScalar(unit)
        const hi=vec(extents(b)).multiplyScalar(unit).add(lo)
        bounds.union(new THREE.Box3(lo,hi).applyMatrix4(root.matrixWorld))
      }
    }
    return bounds.isEmpty()?null:bounds.getCenter(new THREE.Vector3())
  }
  private pick(event: MouseEvent) {
    if (event.button !== 0 || !this.project) return
    const rect = this.canvas.getBoundingClientRect()
    this.pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1)
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const hit = this.raycaster.intersectObjects(this.pickTargets(), true).find((candidate) => candidate.face && candidate.object.userData.blockId)
    const id = hit?.object.userData.blockId as string | undefined
    const gridId = hit?.object.userData.gridId as string | undefined
    if(this.originPick){
      if(!this.datumPoint){
        const choice=hit&&this.snapPoint(hit)
        if(!choice)return
        const finish=this.originPick
        this.pickOrigin()
        finish(choice)
        return
      }else if(!this.datumFront){
        this.datumFront=this.aimDatum(hit)
      }else{
        const fn=this.originPick,point=this.datumPoint,front=this.datumFront,up=this.aimDatum(hit)
        this.pickOrigin()
        fn(point,front,up)
        return
      }
      this.clearDatumHover()
      this.aimDatum(hit)
      this.datumStep?.(this.datumFront?2:1)
      return
    }
    if(this.onMultiSelect && (event.ctrlKey||event.metaKey||event.shiftKey)){
      if(id)this.onMultiSelect([id],true,true)
      return
    }
    if (this.placementMode && hit && id && gridId && hit.face) {
      const gridRoot = this.gridNodes.get(gridId)
      if (gridRoot) {
        const grid = this.project.grids.find((entry) => entry.id === gridId)
        const block = grid?.blocks.find((entry) => entry.id === id)
        if (!grid || !block) return
        const unit = grid.size === 'Large' ? 2.5 : 0.5
        const face = this.placementNormalAtHit(gridRoot,block,hit,unit)
        const cell = this.gridCellAtBlockFace(gridRoot,block,hit.point,unit,face)
        this.onPlace(gridId, id, face, cell)
        return
      }
    }
    if (this.placementMode && !hit && this.buildGrid) {
      const gridRoot = this.gridNodes.get(this.buildGrid)
      const grid = this.project.grids.find((entry) => entry.id === this.buildGrid)
      if (gridRoot?.visible && grid) {
        this.scene.updateMatrixWorld(true)
        const origin = gridRoot.getWorldPosition(new THREE.Vector3())
        const normal = new THREE.Vector3(0, 1, 0).applyQuaternion(gridRoot.getWorldQuaternion(new THREE.Quaternion())).normalize()
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, origin)
        const point = this.raycaster.ray.intersectPlane(plane, new THREE.Vector3())
        if (point) {
          const local = gridRoot.worldToLocal(point)
          const unit = grid.size === 'Large' ? 2.5 : 0.5
          const cell: Vec3 = [Math.floor((local.x + 1e-7) / unit), Math.floor((local.y + 1e-7) / unit), Math.floor((local.z + 1e-7) / unit)]
          this.onPlace(grid.id, null, [0,0,0], cell)
          return
        }
      }
    }
    this.onSelect(id ?? null)
  }

  hasOriginPick(){return !!this.originPick}
  refreshBuildHover(event:PointerEvent){
    this.hover({clientX:event.clientX,clientY:event.clientY,buttons:0})
  }
  private hover(event: Pick<PointerEvent,'clientX'|'clientY'|'buttons'>) {
    if (!this.project) return
    this.lastPointer = { x: event.clientX, y: event.clientY }
    if (!this.paintEnabled && !this.originPick && this.largeScene && (!this.placementMode || event.buttons)) return
    const rect = this.canvas.getBoundingClientRect()
    this.pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1)
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const hit = this.raycaster.intersectObjects(this.pickTargets(), true).find((candidate) => candidate.face && candidate.object.userData.blockId)
    if(this.originPick){
      this.clearDatumHover()
      if(this.datumPoint)this.aimDatum(hit)
      else if(hit)this.snapPoint(hit)
      return
    }
    this.onHover(hit?.object.userData.blockId as string | undefined ?? null)
    if (this.placementMode) {
      const id = hit?.object.userData.blockId as string | undefined
      const hitGridId = hit?.object.userData.gridId as string | undefined
      let sent = false
      if (hit?.face && id && hitGridId) {
        const root = this.gridNodes.get(hitGridId)
        if (root) {
          const grid = this.project.grids.find((entry) => entry.id === hitGridId)
          const block = grid?.blocks.find((entry) => entry.id === id)
          if (!grid || !block) return
          const unit = grid.size === 'Large' ? 2.5 : 0.5
          const face = this.placementNormalAtHit(root,block,hit,unit)
          const cell = this.gridCellAtBlockFace(root,block,hit.point,unit,face)
          this.onPlacementHover(hitGridId,id,face,cell); sent = true
        }
      }
      if (!sent && this.buildGrid) {
        const root = this.gridNodes.get(this.buildGrid), grid = this.project.grids.find((g) => g.id === this.buildGrid)
        if (root?.visible && grid) {
          const origin = root.getWorldPosition(new THREE.Vector3())
          const normal = new THREE.Vector3(0,1,0).applyQuaternion(root.getWorldQuaternion(new THREE.Quaternion())).normalize()
          const point = this.raycaster.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(normal,origin),new THREE.Vector3())
          if (point) {
            const local = root.worldToLocal(point), unit = grid.size === 'Large' ? 2.5 : 0.5
            const cell: Vec3 = [Math.floor((local.x+1e-7)/unit),Math.floor((local.y+1e-7)/unit),Math.floor((local.z+1e-7)/unit)]
            this.onPlacementHover(grid.id,null,[0,0,0],cell)
          }
        }
      }
    }
    this.refreshPlacementPreview()
  }

  refreshPlacementPreview() {
    this.dirty = true
    if (!this.project || !this.placementMode || !this.placementPreview || !this.previewGridId) {
      if (this.previewObject) this.previewObject.visible = false
      return
    }
    const gridId = this.previewGridId, root = this.gridNodes.get(gridId), grid = this.project.grids.find((g) => g.id === gridId)
    if (!root || !root.visible || !grid) { if (this.previewObject) this.previewObject.visible = false; return }
    const block = this.placementPreview.block, dimensions = block.dimensions ?? [1,1,1], size = extents(block), unit = grid.size === 'Large' ? 2.5 : 0.5
    const signature = `${block.type}/${block.subtype}/${dimensions.join(',')}/${block.forward}/${block.up}/${grid.size}`
    if (!this.previewObject || this.previewSignature !== signature) {
      this.previewObject?.parent?.remove(this.previewObject)
      this.previewObject=this.makeGhost(grid,block,false)
      root.add(this.previewObject)
      this.previewSignature=signature
    }
    this.previewObject.visible = true
    this.previewObject.position.set((block.min[0]+size[0]/2)*unit,(block.min[1]+size[1]/2)*unit,(block.min[2]+size[2]/2)*unit)
    this.previewObject.quaternion.copy(basis(block))
    this.tintGhost(this.previewObject)
  }
  private makeGhost(grid:Grid,block:Block,mirror:boolean){
    const dimensions=block.dimensions??[1,1,1], unit=grid.size==='Large'?2.5:.5
      const ghost = new THREE.Group()
      const source = structuredClone(block); source.id = `preview:${block.type}:${block.subtype}`; source.min = [0,0,0]
      const sourceRoot = new THREE.Group()
      this.addBlockMesh(grid,source,0,sourceRoot)
      const sourceModel = this.blocks.get(source.id)
      this.blocks.delete(source.id); this.pendingWires.delete(source.id)
      const mechanical = /stator|rotor|hinge|piston/i.test(source.subtype)
      if (sourceModel) for (const part of sourceModel.children) {
        if (part.userData.blockLocalAxes || part.userData.collisionEnvelope || part.userData.mountPoint) continue
        const clone = part.clone(true)
        clone.traverse((node) => {
          if (!(node as THREE.Mesh).isMesh) return
          const meshNode = node as THREE.Mesh
          const ghostMaterial = (material:THREE.Material) => {
            const copy = material.clone()
            copy.transparent = true; copy.opacity = material.transparent ? Math.min(material.opacity,0.76) : 0.58
            copy.depthWrite = false
            if ('color' in copy && copy.color instanceof THREE.Color) copy.userData.placementBaseColor = copy.color.clone()
            if (copy instanceof THREE.MeshStandardMaterial) {
              copy.emissive?.set(this.placementPreview?.valid ? '#12452f' : '#5c1c18')
              copy.emissiveIntensity = 0.28
            }
            return copy
          }
          meshNode.material = Array.isArray(meshNode.material) ? meshNode.material.map(ghostMaterial) : ghostMaterial(meshNode.material)
          meshNode.renderOrder = 3
        })
        ghost.add(clone)
      }
      // Show the actual definition MountPoint patches in the same oriented
      // frame as the ghost, so each legal contact face is visible before drop.
      this.addMountPointPatches(ghost,block,unit)
      if (!mechanical) {
        const outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(dimensions[0]*unit,dimensions[1]*unit,dimensions[2]*unit)),new THREE.LineBasicMaterial({color:'#d9e1e2',transparent:true,opacity:0.62}))
        ghost.add(outline)
      }
      const localAxes = this.createLocalAxes(unit); localAxes.visible = !mirror && this.localAxesEnabled; ghost.add(localAxes)
      ghost.userData.subtype=block.subtype
      if (sourceModel) void this.loadNativeModel(source,grid,sourceModel,this.modelGeneration).then(() => {
        if (!ghost.parent) { sourceRoot.clear(); return }
        const native = sourceModel.children.find((part) => part.userData.nativeModel)
        if (native) {
          for (const child of [...ghost.children]) if (child.userData.proxyGeometry) ghost.remove(child)
          const clone = native.clone(true)
          clone.traverse((node) => {
            if (!(node as THREE.Mesh).isMesh) return
            const mesh = node as THREE.Mesh
            const ghostMaterial = (material:THREE.Material) => {
              const copy = material.clone()
              copy.transparent = true; copy.opacity = material.transparent ? Math.min(material.opacity,0.76) : 0.58
              copy.depthWrite = false
              if ('color' in copy && copy.color instanceof THREE.Color) copy.userData.placementBaseColor = copy.color.clone()
              if (copy instanceof THREE.MeshStandardMaterial) { copy.emissive.set(this.placementPreview?.valid ? '#12452f' : '#5c1c18'); copy.emissiveIntensity = 0.28 }
              return copy
            }
            mesh.material = Array.isArray(mesh.material) ? mesh.material.map(ghostMaterial) : ghostMaterial(mesh.material)
            mesh.renderOrder = 3
          })
          ghost.add(clone)
          this.tintGhost(ghost);this.dirty=true
        }
        sourceRoot.clear()
      })
    return ghost
  }
  private tintGhost(ghost:THREE.Group){
    const tint = new THREE.Color(this.placementPreview?.valid ? '#63d3a2' : '#ef685d')
    ghost.traverse((node) => {
      if (!(node as THREE.Mesh).isMesh) return
      const materials = Array.isArray((node as THREE.Mesh).material) ? (node as THREE.Mesh).material as THREE.Material[] : [(node as THREE.Mesh).material as THREE.Material]
      for (const material of materials) {
        const base = material.userData.placementBaseColor as THREE.Color | undefined
        if (base && 'color' in material && material.color instanceof THREE.Color) material.color.copy(base).lerp(tint,0.18)
        if (material instanceof THREE.MeshStandardMaterial) { material.emissive.copy(tint); material.emissiveIntensity = 0.18 }
      }
    })
  }

  selectExisting(selected: string | undefined, gridId: string | undefined) {
    this.dirty = true
    const previous = this.selected
    const changedGrid = gridId !== this.selectedGrid
    this.selected = selected
    this.selectedGrid = gridId
    const node = selected && this.blocks.get(selected)
    if (node && !node.children.some(child => child.userData.blockLocalAxes)) {
      const grid = this.project?.grids.find(g => g.id === node.userData.gridId)
      node.add(this.createLocalAxes(grid?.size === 'Small' ? 0.5 : 2.5))
    }
    if (changedGrid) this.syncSelection()
    else for (const id of [previous,selected]) {
      const mesh = id && this.blocks.get(id)
      if (id && mesh) this.styleBlock(id,mesh)
    }
  }

  syncSelection() {
    this.dirty = true
    for (const [id, mesh] of this.blocks) this.styleBlock(id,mesh)
  }

  private styleBlock(id:string, mesh:THREE.Object3D) {
      mesh.traverse((part) => {
        // Show the block-local RGB triad only while that block is selected;
        // placement previews have their own own axes using the same preference.
        if (part.userData.blockLocalAxes) part.visible = this.localAxesEnabled && id === this.selected
      })
      mesh.traverse((part) => {
        if (!(part as THREE.Mesh).isMesh) return
        const mat = (part as THREE.Mesh).material as THREE.MeshStandardMaterial
        if (!mat.emissive) return
        const warning = this.showWarnings && this.colliding.has(id)
        const active=this.highlighted.has(id)||id===this.selected
        const inActiveGrid = mesh.userData.gridId === this.selectedGrid && !warning
        const baseColor = mat.userData.baseColor as THREE.Color | undefined
        if (baseColor) mat.color.copy(baseColor)
        if (!active && inActiveGrid) mat.color.lerp(new THREE.Color('#52cce3'), 0.46)
        else if (!active && warning) mat.color.lerp(new THREE.Color('#ec5d50'), 0.4)
        mat.emissive.set(active ? '#aa7540' : inActiveGrid ? '#08788b' : warning ? '#a83228' : '#000000')
        mat.emissiveIntensity = active ? 0.58 : inActiveGrid ? 0.26 : warning ? 0.4 : 0
        const native=this.nativePaint.get(mat)
        if(native)native.paint.copy(this.paintTargets.has(id)?this.brushMask:native.original)
        if(this.paintTargets.has(id)){
          if(native)mat.color.set(0xffffff)
          else mat.color.copy(this.brush)
          mat.emissiveIntensity=0
        }
        this.syncSlot(part as THREE.Mesh)
      })
  }

  private terminalOutline?:THREE.LineSegments<THREE.EdgesGeometry,THREE.LineBasicMaterial>
  markTerminal(id?:string){
    this.dirty=true
    const prev=this.terminalOutline
    if(prev){
      prev.removeFromParent();prev.geometry.dispose();prev.material.dispose()
      this.terminalOutline=undefined
    }
    const node=id&&this.blocks.get(id)
    if(!node||!this.project)return
    const g=this.project.grids.find(g=>g.id===node.userData.gridId)
    const b=g?.blocks.find(b=>b.id===id)
    if(!b||!g)return
    const box=new THREE.BoxGeometry(...(b.dimensions??[1,1,1]))
    const outline=new THREE.LineSegments(new THREE.EdgesGeometry(box),new THREE.LineBasicMaterial({
      color:'#ffcd51',transparent:true,depthTest:false,depthWrite:false
    }))
    box.dispose()
    outline.position.copy(node.position)
    outline.quaternion.copy(node.quaternion)
    outline.scale.setScalar(g.size==='Large'?2.5:.5)
    outline.renderOrder=125;outline.raycast=()=>{}
    this.gridNodes.get(g.id)?.add(outline)
    this.terminalOutline=outline
  }

  focusBlock(id:string) {
    const node=this.blocks.get(id)
    if(!node)return
    node.updateWorldMatrix(true,true)
    const center=new THREE.Box3().setFromObject(node).getCenter(new THREE.Vector3())
    this.camera.position.add(center.clone().sub(this.controls.target))
    this.controls.target.copy(center)
    this.controls.update()
    this.dirty=true
  }

  private navigation(){
    const controls=new OrbitControls(this.camera,this.canvas)
    controls.mouseButtons={LEFT:null,MIDDLE:THREE.MOUSE.ROTATE,RIGHT:null}
    return controls
  }
  focusOrigin(){
    this.camera.position.sub(this.controls.target)
    this.controls.target.set(0,0,0)
    this.controls.update()
    this.dirty=true
  }
  fit(ids?:Set<string>) {
    this.dirty=true
    this.scene.updateMatrixWorld(true)
    const box = new THREE.Box3()
    const direction = this.camera.position.clone().sub(this.controls.target).normalize()
    const small=this.project?.grids[0]?.size==='Small'
    const rotation=this.camera.quaternion.clone()
    const toView=new THREE.Matrix4().makeRotationFromQuaternion(rotation.clone().invert())
    const matrix=new THREE.Matrix4(), part=new THREE.Box3()
    // Use geometry in camera axes, ignoring labels, selection and collision helpers.
    for(const block of this.blocks.values()){
      if(ids&&!ids.has(block.userData.blockId))continue
      if(this.hiddenBlocks.has(block.userData.blockId)||this.hiddenGrids.has(block.userData.gridId))continue
      block.traverse(n=>{
        if(!(n instanceof THREE.Mesh)||!(n.userData.nativeModel||n.userData.proxyGeometry))return
        if(!n.geometry.boundingBox)n.geometry.computeBoundingBox()
        matrix.multiplyMatrices(toView,n.matrixWorld)
        box.union(part.copy(n.geometry.boundingBox!).applyMatrix4(matrix))
      })
    }
    if(box.isEmpty()){
      this.controls.target.set(0,0,0)
      this.camera.position.copy(direction).multiplyScalar(small?8:40)
      if(this.camera instanceof THREE.OrthographicCamera){
        this.orthoHalfHeight=small?3:15
        this.camera.zoom=1
        this.updateOrthographicFrustum()
      }
      if(this.camera instanceof THREE.PerspectiveCamera || this.camera instanceof THREE.OrthographicCamera){
        this.camera.near=0.01
        this.camera.far=small?240:1200
        this.camera.updateProjectionMatrix()
      }
      this.controls.update()
      return
    }
    const center=box.getCenter(new THREE.Vector3()).applyQuaternion(rotation)
    const half=box.getSize(new THREE.Vector3()).multiplyScalar(0.5)
    const aspect=Math.max(0.01,this.canvas.clientWidth/Math.max(1,this.canvas.clientHeight))
    const height=Math.max(half.y,half.x/aspect,0.05)*1.18
    const distance=half.z+height/Math.tan(THREE.MathUtils.degToRad(this.perspectiveCamera.getEffectiveFOV()/2))
    this.controls.target.copy(center)
    this.camera.position.copy(center).addScaledVector(direction,distance)
    if(this.camera instanceof THREE.OrthographicCamera){
      this.orthoHalfHeight=height
      this.camera.zoom=1
      this.updateOrthographicFrustum(aspect)
    }
    if(this.camera instanceof THREE.PerspectiveCamera || this.camera instanceof THREE.OrthographicCamera){
      this.camera.near=Math.max(0.001,(distance-half.z)/10000)
      this.camera.far=Math.max(1200,distance*120)
      this.camera.updateProjectionMatrix()
    }
    this.controls.update()
    if (this.lastPointer) this.refreshPlacementPreview()
  }

  private updateCube = viewCube(document.getElementById('view-cube')!,v=>this.setView(v),clockwise=>this.rollView(clockwise))
  private rollView(clockwise:boolean){
    const eye=this.camera.position.clone().sub(this.controls.target).normalize()
    // Rotate the camera basis opposite to the image. Recreate controls so
    // subsequent pan and orbit use the new screen-up direction.
    const up=new THREE.Vector3(0,1,0).applyQuaternion(this.camera.quaternion)
    up.applyAxisAngle(eye,clockwise?Math.PI/2:-Math.PI/2)
    this.setView(eye,up)
  }
  setView(direction: THREE.Vector3,screenUp?:THREE.Vector3) {
    const target = this.controls.target.clone()
    const d = this.camera.position.distanceTo(target) || 15
    this.dirty=true
    // OrbitControls retains damped angular deltas after a drag. Reusing that
    // instance lets old motion rotate a supposedly exact Front/Side/Top view.
    this.paints.dispose()
    this.controls.dispose()
    this.camera.position.copy(target).addScaledVector(direction.normalize(), d)
    // Keep the top view away from OrbitControls' polar singularity.
    if(screenUp)this.camera.up.copy(screenUp)
    else if (Math.abs(direction.y)>.999999) this.camera.up.set(0,0,-Math.sign(direction.y))
    else this.camera.up.set(0,1,0)
    this.camera.lookAt(target)
    this.controls = this.navigation()
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.08
    this.controls.target.copy(target); this.controls.update()
    if (this.lastPointer) this.refreshPlacementPreview()
  }

  private resize() {
    this.dirty = true
    const w = Math.max(1, this.canvas.clientWidth), h = Math.max(1, this.canvas.clientHeight)
    this.renderer.setSize(w, h, false)
    if (this.camera instanceof THREE.PerspectiveCamera) this.camera.aspect = w / h
    else if (this.camera instanceof THREE.OrthographicCamera) this.updateOrthographicFrustum(w / h)
    if (this.camera instanceof THREE.PerspectiveCamera || this.camera instanceof THREE.OrthographicCamera) this.camera.updateProjectionMatrix()
    if (this.lastPointer) this.refreshPlacementPreview()
  }

  private updateOrthographicFrustum(aspect = Math.max(1e-4, this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight))) {
    const halfWidth = this.orthoHalfHeight * aspect
    this.orthographicCamera.left = -halfWidth; this.orthographicCamera.right = halfWidth
    this.orthographicCamera.top = this.orthoHalfHeight; this.orthographicCamera.bottom = -this.orthoHalfHeight
    this.orthographicCamera.updateProjectionMatrix()
  }

  spinDrills=false
  private drillHeads=new Set<THREE.Object3D>()
  private drillTime=0
  // Orthographic zoom changes the frustum, not the eye position. Keep the
  // whole helper ahead of the eye so picking and rendering agree.
  private keepGridInDepthRange() {
    const camera=this.orthographicCamera
    const target=this.controls.target
    const labelRadius=125*(camera.top-camera.bottom)/camera.zoom/Math.max(1,this.canvas.clientHeight)
    const radius=Math.max(labelRadius,Math.SQRT2*60*this.ground.scale.x)
    const depth=target.distanceTo(this.ground.position)+radius+camera.near+1
    const distance=camera.position.distanceTo(target)
    if(distance<depth){
      camera.position.set(0,0,-1).applyQuaternion(camera.quaternion)
      camera.position.multiplyScalar(-depth).add(target)
      camera.updateMatrixWorld()
    }
    const far=Math.max(distance,depth)+depth
    if(camera.far<far){
      camera.far=far*1.25
      camera.updateProjectionMatrix()
    }
  }
  private animate = () => {
    const now=performance.now()
    if(this.spinDrills)for(const head of this.drillHeads)head.rotateOnWorldAxis(drillAxis,Math.min(60,now-this.drillTime)*0.003)
    this.drillTime=now
    requestAnimationFrame(this.animate)
    tick(now)
    this.controls.enableDamping = !this.largeScene
    this.controls.update()
    if(this.parallelProjection)this.keepGridInDepthRange()
    this.camera.updateMatrixWorld()
    this.updateCube(this.camera.quaternion)
    if(this.recheckHover){
      this.recheckHover=false
      const p=this.lastPointer
      if(p && (this.placementMode||this.paintEnabled) && document.elementFromPoint(p.x,p.y)===this.canvas)
        timed('hover',()=>this.hover({clientX:p.x,clientY:p.y,buttons:0}))
    }
    if(this.adaptive&&!this.assembling)this.detail.update(this.camera,this.canvas.clientHeight,now,this.selected)
    if(this.originPick)this.datumView.layout(this.camera,this.canvas.clientWidth,this.canvas.clientHeight)
    const axis = this.camera.matrix.elements
    this.ground.visible = this.groundEnabled && (!this.parallelProjection || Math.abs(axis[9]) > 1e-6)
    const cam=this.camera
    const depth=-cam.matrixWorldInverse.elements[14]
    const metres=cam instanceof THREE.OrthographicCamera?(cam.top-cam.bottom)/cam.zoom:2*Math.max(.01,depth)/cam.projectionMatrix.elements[5]
    const px=metres/Math.max(1,this.canvas.clientHeight)
    this.worldAxes.scale.setScalar(px*18)
    const placed:THREE.Vector3[]=[]
    this.worldLabels.forEach((label,i) => {
      label.position.set(0,0,0).setComponent(i%3,px*(i<3?116:-116))

      label.visible = this.worldAxes.visible && Math.abs(axis[8+i%3]) < .977
      if(!label.visible)return
      const pos=label.position.clone().applyMatrix4(cam.matrixWorldInverse)
      const size=cam instanceof THREE.OrthographicCamera?px:px*Math.max(.01,-pos.z)/Math.max(.01,depth)
      label.scale.set(size*63,size*27,1)
      // Two axes can project to the same line when looking along a diagonal.
      const screen=pos.clone().divideScalar(size)
      while(placed.some(p=>Math.abs(p.x-screen.x)<46&&Math.abs(p.y-screen.y)<18)){
        screen.y+=20
        pos.y+=20*size
      }
      placed.push(screen)
      label.position.copy(pos).applyMatrix4(cam.matrixWorld)
    })
    if(this.largeScene){
      const moved = this.orthographicCamera.zoom!==this.lastZoom || this.camera.matrix.elements.some((v,i)=>Math.abs(v-this.lastCamera.elements[i])>1e-7)
      if(moved){
        this.dirty=true
        this.lastZoom=this.orthographicCamera.zoom
        this.lastMotion=now
        this.lastCamera.copy(this.camera.matrix)
      }
      this.setCoarse(this.assembling || (!this.lowDetail && !this.balanced && now-this.lastMotion<180))
      if(!this.dirty && !this.spinDrills && !this.placementMode) return
      this.dirty=false
    }
    // Camera-only motion needs only the fixed overview matrices.
    this.scene.matrixWorldAutoUpdate = !this.coarse
    this.updateVisibility()
    const started=performance.now()
    this.renderer.render(this.scene, this.camera)
    submitted(started)
    this.scene.matrixWorldAutoUpdate = true
  }
}





