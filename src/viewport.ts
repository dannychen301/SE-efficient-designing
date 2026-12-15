import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import type { Block, CatalogItem, Grid, Joint, MountFace, MountPoint, Project, Vec3 } from './types.ts'
import { blockLocalFaceAxis, gridCellFromFacePoint, logicalBlockFaceCell, mountPointFaceAtLocalHit, mountPointPlaneFrame } from './placement-geometry.ts'
import { nativeCubeSideDirections, normalizeNativeMwmPath, parseNativeMwm, type NativeMwm } from './native-mwm.ts'
import { parseBptcDds } from './native-dds.ts'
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

export class DesignViewport {
  readonly renderer: THREE.WebGLRenderer
  readonly scene = new THREE.Scene()
  private readonly perspectiveCamera = new THREE.PerspectiveCamera(44, 1, 0.1, 50000)
  private readonly orthographicCamera = new THREE.OrthographicCamera(-20, 20, 20, -20, 0.1, 50000)
  camera: THREE.Camera = this.perspectiveCamera
  controls: OrbitControls
  private parallelProjection = false
  private orthoHalfHeight = 20
  private gridNodes = new Map<string, THREE.Group>()
  private blocks = new Map<string, THREE.Object3D>()
  private jointPivots = new Map<string, THREE.Group>()
  private jointOffsets = new Map<string, THREE.Group>()
  private project?: Project
  private catalog: CatalogItem[] = []
  private nativeAssets = new Map<string, NativeAssetReader>()
  private nativeGeometryCache = new Map<string, Promise<NativeMwm | null>>()
  private nativeTextureCache = new Map<string, Promise<THREE.Texture | null>>()
  private modelGeneration = 0
  private raycaster = new THREE.Raycaster()
  private pointer = new THREE.Vector2()
  private pointerDown?: { x: number; y: number; pointerId: number }
  private suppressClickAfterDrag = false
  private suppressClickTimer?: number
  private selected?: string
  private selectedGrid?: string
  private placementMode = false
  private onSelect: (id: string | null) => void = () => {}
  private onPlace: (gridId: string, blockId: string | null, face: Vec3, cell?: Vec3) => void = () => {}
  private onPlacementHover: (gridId: string, blockId: string | null, face: Vec3, cell?: Vec3) => void = () => {}
  private onCollision: (pairs: number) => void = () => {}
  private onHover: (id: string | null) => void = () => {}
  private colliding = new Set<string>()
  private collisionPairs = new Set<string>()
  private placementPreview: { block: Block; valid: boolean } | null = null
  private previewObject?: THREE.Group
  private previewGridId?: string
  private previewSignature = ''
  private lastPointer?: { x: number; y: number }
  private envelopeVisible = false
  private envelopes = new Map<string, THREE.Object3D>()

  constructor(private canvas: HTMLCanvasElement) {
    canvas.title = '拖动鼠标旋转视角；滚轮缩放。放置模式下：单击安装面放置，拖动仍可旋转视角。'
    canvas.setAttribute('aria-label', '三维设计视口。拖动旋转视角，滚轮缩放。')
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.renderer.setClearColor('#171d20', 1)
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    this.perspectiveCamera.position.set(25, 22, 28)
    this.orthographicCamera.position.copy(this.perspectiveCamera.position)
    this.controls = new OrbitControls(this.camera, canvas)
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
    const ground = new THREE.GridHelper(120, 48, '#4a5b61', '#29363a')
    ground.position.y = -0.03; this.scene.add(ground)
    const axes = new THREE.AxesHelper(5); axes.position.set(0, 0.05, 0); this.scene.add(axes)
    // Match Space Engineers grid coordinates: +X right (red), +Y up (green),
    // +Z backward (blue); the ship's Forward direction is -Z.
    const axisLabels = [
      { text:'X', color:'#ff5148', position:[5.65,0.05,0] as Vec3 },
      { text:'Y', color:'#5be37a', position:[0,5.7,0] as Vec3 },
      { text:'Z', color:'#4b9cff', position:[0,0.05,5.65] as Vec3 },
    ]
    for (const label of axisLabels) {
      const canvas = document.createElement('canvas'); canvas.width = 96; canvas.height = 96
      const context = canvas.getContext('2d')!
      context.font = 'bold 64px Arial'; context.textAlign = 'center'; context.textBaseline = 'middle'
      context.fillStyle = label.color; context.shadowColor = '#101619'; context.shadowBlur = 10
      context.fillText(label.text,48,48)
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map:new THREE.CanvasTexture(canvas), transparent:true, depthTest:false }))
      sprite.position.set(...label.position); sprite.scale.set(0.9,0.9,1); this.scene.add(sprite)
    }
    canvas.addEventListener('click', (e) => this.pick(e))
    // OrbitControls rotates on a left-button drag. Browsers may still emit a
    // click after a drag that begins on empty canvas; suppress that click so
    // orbiting in placement mode cannot accidentally place a starter block.
    canvas.addEventListener('pointerdown', (event) => {
      if (event.button === 0) this.pointerDown = { x:event.clientX, y:event.clientY, pointerId:event.pointerId }
    })
    window.addEventListener('pointerup', (event) => {
      const start = this.pointerDown
      if (!start || start.pointerId !== event.pointerId) return
      this.pointerDown = undefined
      if ((event.clientX - start.x) ** 2 + (event.clientY - start.y) ** 2 <= 25) return
      this.suppressClickAfterDrag = true
      if (this.suppressClickTimer) window.clearTimeout(this.suppressClickTimer)
      this.suppressClickTimer = window.setTimeout(() => { this.suppressClickAfterDrag = false }, 120)
    })
    window.addEventListener('pointercancel', () => { this.pointerDown = undefined })
    canvas.addEventListener('pointermove', (e) => this.hover(e))
    window.addEventListener('resize', () => this.resize())
    this.resize()
    this.animate()
  }

  setOnSelect(fn: (id: string | null) => void) { this.onSelect = fn }
  setOnHover(fn: (id: string | null) => void) { this.onHover = fn }
  setOnPlace(fn: (gridId: string, blockId: string | null, face: Vec3, cell?: Vec3) => void) { this.onPlace = fn }
  setOnPlacementHover(fn: (gridId: string, blockId: string | null, face: Vec3, cell?: Vec3) => void) { this.onPlacementHover = fn }
  setCatalog(items: CatalogItem[]) { this.catalog = items }
  setNativeAssets(files: Map<string, NativeAssetReader>) {
    if (files === this.nativeAssets) return
    for (const texture of this.nativeTextureCache.values()) void texture.then((value) => value?.dispose())
    this.nativeAssets = files
    this.nativeGeometryCache.clear()
    this.nativeTextureCache.clear()
  }
  getNativeTextureStatus() {
    return this.renderer.extensions.has('EXT_texture_compression_bptc') ? 'GPU BC7/BPTC' : 'CPU BC7 解码'
  }
  setPlacementMode(value: boolean) {
    this.placementMode = value
    this.canvas.title = value
      ? '放置模式：单击安装面放置方块；按住鼠标拖动旋转视角，滚轮缩放。'
      : '拖动鼠标旋转视角；滚轮缩放。'
    this.canvas.setAttribute('aria-label', value
      ? '三维设计视口。单击安装面放置方块；拖动旋转视角，滚轮缩放。'
      : '三维设计视口。拖动旋转视角，滚轮缩放。')
    if (!value && this.previewObject) this.previewObject.visible = false
    else if (value) this.refreshPlacementPreview()
  }
  setOnCollision(fn: (pairs: number) => void) { this.onCollision = fn }
  getCollisionPairIds() { return new Set(this.collisionPairs) }
  setPlacementPreview(block: Block | null, valid = true, gridId?: string) {
    this.placementPreview = block ? { block: structuredClone(block), valid } : null
    this.previewGridId = gridId ?? this.selectedGrid
    this.refreshPlacementPreview()
  }
  setCollisionEnvelopeVisible(value: boolean) {
    this.envelopeVisible = value
    for (const envelope of this.envelopes.values()) envelope.visible = value
  }
  setParallelProjection(value: boolean) {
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
    this.controls = new OrbitControls(this.camera, this.canvas)
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.08
    this.controls.target.copy(target); this.controls.update()
    this.resize()
  }

  setModel(project: Project, selected: string | undefined, selectedGrid: string | undefined, refit = false) {
    const generation = ++this.modelGeneration
    this.project = project
    this.selected = selected
    this.selectedGrid = selectedGrid
    this.blocks.clear(); this.gridNodes.clear(); this.jointPivots.clear(); this.jointOffsets.clear(); this.envelopes.clear()
    if (this.previewObject) {
      this.previewObject.traverse((node) => {
        const mesh = node as THREE.Mesh
        const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []
        for (const material of materials) material.dispose()
      })
      this.previewObject.parent?.remove(this.previewObject); this.previewObject = undefined
    }
    for (const child of [...this.scene.children]) if (child.userData.editorGrid) {
      child.traverse((node) => {
        const resource = node as THREE.Mesh
        resource.geometry?.dispose()
        const materials = Array.isArray(resource.material) ? resource.material : resource.material ? [resource.material] : []
        for (const material of materials) material.dispose()
      })
      this.scene.remove(child)
    }
    const natives = new Map<string, THREE.Matrix4>()
    // SE blueprints store world-space P&O coordinates, which can be very far
    // from zero. Shift the whole assembly so the first grid is the viewport
    // origin; relative transforms stay identical while GPU float precision is
    // preserved for small blocks and joint offsets.
    const viewportOrigin = vec(project.grids[0]?.position ?? [0, 0, 0])
    for (const grid of project.grids) {
      const matrix = new THREE.Matrix4().compose(vec(grid.position).sub(viewportOrigin), new THREE.Quaternion(...grid.quaternion), new THREE.Vector3(1, 1, 1))
      natives.set(grid.id, matrix)
    }
    const parentJoint = new Map(project.joints.map((j) => [j.topGridId, j]))
    const visiting = new Set<string>()
    const built = new Set<string>()
    const build = (grid: Grid, parent?: THREE.Group, via?: Joint) => {
      if (built.has(grid.id) || visiting.has(grid.id)) return
      visiting.add(grid.id)
      const root = new THREE.Group(); root.userData.editorGrid = true; root.userData.gridId = grid.id
      const native = natives.get(grid.id)!
      if (parent && via) {
        const base = natives.get(via.baseGridId)!
        const relative = base.clone().invert().multiply(native)
        const pivot = new THREE.Group(); pivot.position.copy(vec(via.pivot))
        const angle = (via.angle - via.referenceAngle) * Math.PI / 180
        if (via.kind === 'piston') {
          pivot.position.add(vec(via.axis).normalize().multiplyScalar((via.angle - via.referenceAngle) / 1000))
        } else {
          pivot.quaternion.setFromAxisAngle(vec(via.axis).normalize(), angle)
        }
        this.jointPivots.set(via.id, pivot)
        const offset = new THREE.Group(); offset.position.copy(vec(via.pivot).negate())
        if (via.kind !== 'piston') offset.position.add(vec(via.axis).normalize().multiplyScalar(via.displacement - via.referenceDisplacement))
        this.jointOffsets.set(via.id, offset)
        root.matrixAutoUpdate = false
        root.matrix.copy(relative)
        root.matrix.decompose(root.position, root.quaternion, root.scale)
        root.matrixAutoUpdate = true
        parent.add(pivot); pivot.add(offset); offset.add(root)
      } else {
        native.decompose(root.position, root.quaternion, root.scale)
        this.scene.add(root)
      }
      this.gridNodes.set(grid.id, root)
      for (const [i, block] of grid.blocks.entries()) {
        this.addBlockMesh(grid, block, i, root)
        const blockNode = this.blocks.get(block.id)
        if (blockNode) void this.loadNativeModel(block, grid, blockNode, generation)
      }
      built.add(grid.id); visiting.delete(grid.id)
      for (const joint of project.joints.filter((j) => j.baseGridId === grid.id)) {
        const child = project.grids.find((g) => g.id === joint.topGridId)
        if (child) build(child, root, joint)
      }
    }
    for (const grid of project.grids) if (!parentJoint.has(grid.id)) build(grid)
    for (const grid of project.grids) if (!built.has(grid.id)) build(grid)
    this.syncSelection()
    if (refit) this.fit()
    this.scene.updateMatrixWorld(true)
    this.refreshCollisionCandidates()
    if (this.lastPointer) this.refreshPlacementPreview()
  }

  private addBlockMesh(grid: Grid, block: Block, index: number, root: THREE.Group) {
    const unit = grid.size === 'Large' ? 2.5 : 0.5
    const size = extents(block)
    const group = new THREE.Group()
    group.position.set((block.min[0] + size[0] / 2) * unit, (block.min[1] + size[1] / 2) * unit, (block.min[2] + size[2] / 2) * unit)
    group.quaternion.copy(basis(block))
    group.userData.blockId = block.id; group.userData.gridId = grid.id
    const blockAxes = this.createLocalAxes(unit)
    blockAxes.visible = block.id === this.selected
    group.add(blockAxes)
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
        stripe.raycast = () => {}; group.add(stripe)
      }
      this.addMountPointPatches(group,block,unit)
      const envelopeGroup = new THREE.Group()
      envelopeGroup.userData.collisionEnvelope = true
      envelopeGroup.userData.envelopeKind = rotorBase ? 'proxy-approximation' : 'occupied-bounds'
      envelopeGroup.visible = this.envelopeVisible
      const addEnvelopeBox = (center: Vec3, half: Vec3) => {
        const box = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(half[0]*2,half[1]*2,half[2]*2)),
          new THREE.LineBasicMaterial({ color: '#f0b65d', transparent: true, opacity: 0.55 }))
        box.position.set(...center); box.userData.collisionEnvelope = true; envelopeGroup.add(box)
      }
      if (rotorBase) {
        const housingH=unit*0.28, housingTop=modelOffsetY+housingH/2, pivotY=modelOffsetY+dummyY
        const shaftH=Math.max(pivotY-housingTop,unit*0.06)
        addEnvelopeBox([0,modelOffsetY,0],[unit*0.34,housingH/2,unit*0.34])
        addEnvelopeBox([0,pivotY-shaftH/2,0],[unit*0.29,shaftH/2,unit*0.29])
        addEnvelopeBox([0,pivotY-unit*0.04,0],[unit*0.32,unit*0.04,unit*0.32])
      } else addEnvelopeBox([0,0,0],[size[0]*unit/2,size[1]*unit/2,size[2]*unit/2])
      group.add(envelopeGroup); this.envelopes.set(block.id, envelopeGroup)
      this.blocks.set(block.id, group)
      return
    }
    const dimensions = block.dimensions ?? [1,1,1]
    const geometry = new THREE.BoxGeometry(dimensions[0] * unit * 0.94, dimensions[1] * unit * 0.94, dimensions[2] * unit * 0.94)
    const material = new THREE.MeshStandardMaterial({ color: hexForBlock(block, index), roughness: 0.68, metalness: 0.34 })
    material.userData.baseColor = material.color.clone()
    const mesh = new THREE.Mesh(geometry, material)
    mesh.castShadow = true; mesh.receiveShadow = true
    mesh.userData.blockId = block.id; mesh.userData.gridId = grid.id
    mesh.userData.proxyGeometry = true
    group.add(mesh)
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry), new THREE.LineBasicMaterial({ color: '#20282b', transparent: true, opacity: 0.72 }))
    mesh.add(edges)
    this.addMountPointPatches(group,block,unit)
    const envelope = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(dimensions[0] * unit, dimensions[1] * unit, dimensions[2] * unit)),
      new THREE.LineBasicMaterial({ color: '#f0b65d', transparent: true, opacity: 0.55 }))
    envelope.userData.collisionEnvelope = true; envelope.visible = this.envelopeVisible
    group.add(envelope); this.envelopes.set(block.id, envelope)
    this.blocks.set(block.id, group)
  }

  private async loadNativeModel(block: Block, grid: Grid, group: THREE.Object3D, generation: number) {
    const definition = this.catalog.find((entry) => entry.type === block.type && entry.subtype === block.subtype && entry.size === grid.size)
    if (!definition || (!definition.modelPath && !definition.sideModels?.length)) return
    try {
      const models: Array<{ model:NativeMwm; direction?:Vec3 }> = []
      if (definition.modelPath) {
        const model = await this.loadNativeGeometry(definition.modelPath)
        if (model) models.push({ model })
      } else {
        for (const [index,path] of (definition.sideModels ?? []).entries()) {
          if (!path) continue
          const model = await this.loadNativeGeometry(path)
          if (model && nativeCubeSideDirections[index]) models.push({model,direction:nativeCubeSideDirections[index]})
        }
      }
      if (generation !== this.modelGeneration || !group.parent || !models.length) return
      const nativeRoot = new THREE.Group()
      nativeRoot.name = `native-mwm:${block.subtype}`
      nativeRoot.userData.nativeModel = true
      nativeRoot.userData.blockId = block.id
      nativeRoot.userData.gridId = grid.id
      const offset = definition.modelOffset ?? [0,0,0]
      nativeRoot.position.set(...offset)
      for (const entry of models) {
        const sideRoot = new THREE.Group()
        if (entry.direction) sideRoot.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),vec(entry.direction))
        nativeRoot.add(sideRoot)
        for (const part of entry.model.parts) {
          if (!part.indices.length) continue
          const geometry = new THREE.BufferGeometry()
          geometry.setAttribute('position',new THREE.BufferAttribute(entry.model.positions,3))
          if (entry.model.normals.length) geometry.setAttribute('normal',new THREE.BufferAttribute(entry.model.normals,3))
          if (entry.model.uvs.length) geometry.setAttribute('uv',new THREE.BufferAttribute(entry.model.uvs,2))
          geometry.setIndex(new THREE.BufferAttribute(part.indices,1))
          geometry.computeBoundingSphere()
          const base = /chrome/i.test(part.material) ? '#66777c' : /dark|black/i.test(part.material) ? '#343c3f' : /glass/i.test(part.technique) ? '#78b5c7' : '#899699'
          const material = new THREE.MeshStandardMaterial({ color:base, roughness:/chrome/i.test(part.material) ? 0.28 : 0.67, metalness:/chrome|metal/i.test(part.material) ? 0.68 : 0.32, side:THREE.DoubleSide })
          material.userData.nativeMaterial = part.material
          material.userData.nativeTechnique = part.technique
          material.userData.nativeTextures = part.textures
          if (block.colorHex) material.color.set(block.colorHex)
          {
            const colorPath = part.textures.ColorMetalTexture ?? part.textures.DiffuseTexture
            const normalPath = part.textures.NormalGlossTexture ?? part.textures.NormalTexture
            const [colorTexture,normalTexture] = await Promise.all([
              colorPath ? this.loadNativeTexture(colorPath,true) : null,
              normalPath ? this.loadNativeTexture(normalPath,false) : null,
            ])
            if (generation !== this.modelGeneration || !group.parent) return
            if (colorTexture) { material.map = colorTexture; material.color.set(block.colorHex ?? '#ffffff') }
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
      group.add(nativeRoot)
      if (this.blocks.get(block.id) === group) this.syncSelection()
      this.scene.updateMatrixWorld(true)
    } catch (error) {
      console.warn(`本机 MWM 读取失败：${definition.modelPath}`,error)
    }
  }

  private loadNativeGeometry(path: string): Promise<NativeMwm | null> {
    const normalized = normalizeNativeMwmPath(path)
    const cached = this.nativeGeometryCache.get(normalized)
    if (cached) return cached
    const task = (async () => {
      const file = this.nativeAssets.get(normalized) ?? this.nativeAssets.get(normalized.replace(/\.mwm$/i,'_LOD0.mwm'))
      if (!file) return null
      let model = parseNativeMwm(await file.arrayBuffer())
      if (!model.positions.length && model.geometryAsset) {
        const geometryPath = normalizeNativeMwmPath(model.geometryAsset)
        const geometryFile = this.nativeAssets.get(geometryPath) ?? this.nativeAssets.get(geometryPath.replace(/\.mwm$/i,'_LOD0.mwm'))
        if (!geometryFile) return null
        model = parseNativeMwm(await geometryFile.arrayBuffer())
      }
      return model.positions.length ? model : null
    })()
    this.nativeGeometryCache.set(normalized,task)
    return task
  }

  private loadNativeTexture(path: string, srgb: boolean): Promise<THREE.Texture | null> {
    const normalized = path.replaceAll('\\','/').replace(/^Content\//i,'').replace(/^\//,'').toLowerCase()
    const key = `${normalized}:${srgb}`
    const cached = this.nativeTextureCache.get(key)
    if (cached) return cached
    const file = this.nativeAssets.get(normalized)
    const task = (async (): Promise<THREE.Texture | null> => {
      if (!file) return null
      try {
      const parsed = parseBptcDds(await file.arrayBuffer())
      let texture: THREE.Texture
      if (this.renderer.extensions.has('EXT_texture_compression_bptc')) {
        const compressed = new THREE.CompressedTexture(parsed.mipmaps,parsed.width,parsed.height,THREE.RGBA_BPTC_Format)
        compressed.generateMipmaps = false
        compressed.minFilter = parsed.mipmaps.length > 1 ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter
        texture = compressed
      } else {
        // Decode a bounded mip when the GPU cannot sample BC7 directly.
        const mip = parsed.mipmaps.find((entry) => entry.width <= 2048 && entry.height <= 2048) ?? parsed.mipmaps.at(-1)!
        const { decodeBC7 } = await import('tex-decoder/build/esm/bc7.js')
        const pixels = new Uint8Array(decodeBC7(mip.data,mip.width,mip.height))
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
    if (!this.placementMode || (block.type === 'CubeBlock' && block.id !== this.selected)) return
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

  setAngles(angles: Record<string, number>) {
    if (!this.project) return
    for (const joint of this.project.joints) {
      const pivot = this.jointPivots.get(joint.id)
      if (!pivot) continue
      const offset = this.jointOffsets.get(joint.id)
      const value = angles[joint.id] ?? joint.angle
      if (joint.kind === 'piston') {
        pivot.position.copy(vec(joint.pivot)).add(vec(joint.axis).normalize().multiplyScalar((value - joint.referenceAngle) / 1000))
        pivot.quaternion.identity()
      } else {
        pivot.position.copy(vec(joint.pivot))
        pivot.quaternion.setFromAxisAngle(vec(joint.axis).normalize(), (value - joint.referenceAngle) * Math.PI / 180)
        offset?.position.copy(vec(joint.pivot).negate()).add(vec(joint.axis).normalize().multiplyScalar(joint.displacement - joint.referenceDisplacement))
      }
    }
    this.scene.updateMatrixWorld(true)
    this.refreshCollisionCandidates()
  }

  private refreshCollisionCandidates() {
    const directlyConnected = new Set(this.project?.joints.map((joint) => [joint.baseBlockId, joint.topBlockId].sort().join('|')) ?? [])
    type Shape = { position: THREE.Vector3; axes: THREE.Vector3[]; half: number[] }
    type Entry = { id: string; gridId: string; shapes: Shape[] }
    const entries: Entry[] = (this.project?.grids ?? []).flatMap((grid) => grid.blocks.map((block) => {
      const node = this.gridNodes.get(grid.id)!
      const unit = grid.size === 'Large' ? 2.5 : 0.5
      const size = extents(block)
      const position = new THREE.Vector3((block.min[0] + size[0] / 2) * unit, (block.min[1] + size[1] / 2) * unit, (block.min[2] + size[2] / 2) * unit).applyMatrix4(node.matrixWorld)
      const gridRotation = node.getWorldQuaternion(new THREE.Quaternion())
      const quaternion = gridRotation.multiply(basis(block))
      const axes = [new THREE.Vector3(1,0,0), new THREE.Vector3(0,1,0), new THREE.Vector3(0,0,1)].map((axis) => axis.applyQuaternion(quaternion).normalize())
      const makeShape = (offset: Vec3, half: number[]): Shape => ({
        position:position.clone().add(new THREE.Vector3(...offset).applyQuaternion(quaternion)), axes, half,
      })
      const low = block.subtype.toLowerCase()
      if (low === 'largestator' || low === 'smallstator') {
        // Stators are triangular-mesh blocks and do not fill their full 1x2x1
        // voxel envelope. Use the visible housing/shaft proxy for collision
        // candidates so a valid top-mounted grid is not reported as embedded.
        const modelOffset = low === 'largestator' ? -1.25 : -0.25
        const dummyY = low === 'largestator' ? 0.4208642244 : 0.0360398926
        const housingH = unit * 0.28, housingTop = modelOffset + housingH / 2
        const pivotY = modelOffset + dummyY, shaftH = Math.max(pivotY - housingTop, unit * 0.06)
        return { id:block.id, gridId:grid.id, shapes:[
          makeShape([0,modelOffset,0], [unit*0.34,housingH/2,unit*0.34]),
          makeShape([0,pivotY-shaftH/2,0], [unit*0.29,shaftH/2,unit*0.29]),
          makeShape([0,pivotY-unit*0.04,0], [unit*0.32,unit*0.04,unit*0.32]),
        ] }
      }
      const dimensions = block.dimensions ?? [1,1,1]
      const half = dimensions.map((value) => value * unit * 0.47)
      return { id:block.id, gridId:grid.id, shapes:[{ position, axes, half }] }
    }))
    const colliding = new Set<string>()
    const pairIds = new Set<string>()
    let pairs = 0
    const separated = (a: Shape, b: Shape) => {
      const delta = b.position.clone().sub(a.position)
      const axes = [...a.axes, ...b.axes]
      for (const x of a.axes) for (const y of b.axes) {
        const cross = new THREE.Vector3().crossVectors(x, y)
        if (cross.lengthSq() > 1e-8) axes.push(cross.normalize())
      }
      for (const axis of axes) {
        const distance = Math.abs(delta.dot(axis))
        const ra = a.axes.reduce((sum, direction, i) => sum + a.half[i] * Math.abs(axis.dot(direction)), 0)
        const rb = b.axes.reduce((sum, direction, i) => sum + b.half[i] * Math.abs(axis.dot(direction)), 0)
        if (distance >= ra + rb - 1e-4) return true
      }
      return false
    }
    for (let i = 0; i < entries.length; i++) for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i], b = entries[j]
      if (a.gridId !== b.gridId && directlyConnected.has([a.id, b.id].sort().join('|'))) continue
      if (!a.shapes.some((shapeA) => b.shapes.some((shapeB) => !separated(shapeA,shapeB)))) continue
      pairs++; colliding.add(a.id); colliding.add(b.id); pairIds.add([a.id,b.id].sort().join('|'))
    }
    this.colliding = colliding; this.collisionPairs = pairIds
    this.syncSelection()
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

  private pick(event: MouseEvent) {
    if (this.suppressClickAfterDrag) {
      this.suppressClickAfterDrag = false
      if (this.suppressClickTimer) window.clearTimeout(this.suppressClickTimer)
      this.suppressClickTimer = undefined
      return
    }
    if (event.button !== 0 || !this.project) return
    const rect = this.canvas.getBoundingClientRect()
    this.pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1)
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const hit = this.raycaster.intersectObjects([...this.blocks.values()], true).find((candidate) => candidate.face && candidate.object.userData.blockId)
    const id = hit?.object.userData.blockId as string | undefined
    const gridId = hit?.object.userData.gridId as string | undefined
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
    if (this.placementMode && !hit && this.selectedGrid) {
      const gridRoot = this.gridNodes.get(this.selectedGrid)
      const grid = this.project.grids.find((entry) => entry.id === this.selectedGrid)
      if (gridRoot && grid) {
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

  private hover(event: PointerEvent) {
    if (!this.project) return
    this.lastPointer = { x: event.clientX, y: event.clientY }
    const rect = this.canvas.getBoundingClientRect()
    this.pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1)
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const hit = this.raycaster.intersectObjects([...this.blocks.values()], true).find((candidate) => candidate.face && candidate.object.userData.blockId)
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
      if (!sent && this.selectedGrid) {
        const root = this.gridNodes.get(this.selectedGrid), grid = this.project.grids.find((g) => g.id === this.selectedGrid)
        if (root && grid) {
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

  private refreshPlacementPreview() {
    if (!this.project || !this.placementMode || !this.placementPreview || !this.previewGridId) {
      if (this.previewObject) this.previewObject.visible = false
      return
    }
    const gridId = this.previewGridId, root = this.gridNodes.get(gridId), grid = this.project.grids.find((g) => g.id === gridId)
    if (!root || !grid) { if (this.previewObject) this.previewObject.visible = false; return }
    const block = this.placementPreview.block, dimensions = block.dimensions ?? [1,1,1], size = extents(block), unit = grid.size === 'Large' ? 2.5 : 0.5
    const signature = `${block.type}/${block.subtype}/${dimensions.join(',')}/${block.forward}/${block.up}/${grid.size}`
    if (!this.previewObject || this.previewSignature !== signature) {
      this.previewObject?.parent?.remove(this.previewObject)
      const ghost = new THREE.Group()
      const source = structuredClone(block); source.id = `preview:${block.type}:${block.subtype}`; source.min = [0,0,0]
      const sourceRoot = new THREE.Group()
      this.addBlockMesh(grid,source,0,sourceRoot)
      const sourceModel = this.blocks.get(source.id)
      this.blocks.delete(source.id); this.envelopes.delete(source.id)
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
      const localAxes = this.createLocalAxes(unit); localAxes.visible = true; ghost.add(localAxes)
      root.add(ghost); this.previewObject = ghost; this.previewSignature = signature
      if (sourceModel) void this.loadNativeModel(source,grid,sourceModel,this.modelGeneration).then(() => {
        if (this.previewObject !== ghost || this.previewSignature !== signature) { sourceRoot.clear(); return }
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
          this.refreshPlacementPreview()
        }
        sourceRoot.clear()
      })
    }
    this.previewObject.visible = true
    this.previewObject.position.set((block.min[0]+size[0]/2)*unit,(block.min[1]+size[1]/2)*unit,(block.min[2]+size[2]/2)*unit)
    this.previewObject.quaternion.copy(basis(block))
    const tint = new THREE.Color(this.placementPreview.valid ? '#63d3a2' : '#ef685d')
    this.previewObject.traverse((node) => {
      if (!(node as THREE.Mesh).isMesh) return
      const materials = Array.isArray((node as THREE.Mesh).material) ? (node as THREE.Mesh).material as THREE.Material[] : [(node as THREE.Mesh).material as THREE.Material]
      for (const material of materials) {
        const base = material.userData.placementBaseColor as THREE.Color | undefined
        if (base && 'color' in material && material.color instanceof THREE.Color) material.color.copy(base).lerp(tint,0.18)
        if (material instanceof THREE.MeshStandardMaterial) { material.emissive.copy(tint); material.emissiveIntensity = 0.18 }
      }
    })
  }

  syncSelection() {
    for (const [id, mesh] of this.blocks) {
      mesh.traverse((part) => {
        // Show the block-local RGB triad only while that block is selected;
        // placement previews have their own independent, always-visible axes.
        if (part.userData.blockLocalAxes) part.visible = id === this.selected
      })
      mesh.traverse((part) => {
        if (!(part as THREE.Mesh).isMesh) return
        const mat = (part as THREE.Mesh).material as THREE.MeshStandardMaterial
        if (!mat.emissive) return
        const inActiveGrid = this.project?.grids.some((grid) => grid.id === this.selectedGrid && grid.blocks.some((block) => block.id === id)) ?? false
        const baseColor = mat.userData.baseColor as THREE.Color | undefined
        if (baseColor) mat.color.copy(baseColor)
        if (id !== this.selected && inActiveGrid) mat.color.lerp(new THREE.Color('#52cce3'), 0.46)
        else if (id !== this.selected && this.colliding.has(id)) mat.color.lerp(new THREE.Color('#ec5d50'), 0.4)
        mat.emissive.set(id === this.selected ? '#aa7540' : inActiveGrid ? '#08788b' : this.colliding.has(id) ? '#a83228' : '#000000')
        mat.emissiveIntensity = id === this.selected ? 0.58 : inActiveGrid ? 0.26 : this.colliding.has(id) ? 0.4 : 0
      })
    }
  }

  fit() {
    this.scene.updateMatrixWorld(true)
    const box = new THREE.Box3()
    for (const mesh of this.blocks.values()) box.expandByObject(mesh)
    if (box.isEmpty()) { this.controls.target.set(0, 0, 0); this.camera.position.set(24, 20, 24); return }
    const center = box.getCenter(new THREE.Vector3())
    const radius = Math.max(box.getSize(new THREE.Vector3()).length() * 0.58, 5)
    this.controls.target.copy(center)
    this.camera.position.copy(center).add(new THREE.Vector3(radius * 1.25, radius * 0.9, radius * 1.35))
    if (this.camera instanceof THREE.PerspectiveCamera) {
      this.camera.near = Math.max(0.01, radius / 1000); this.camera.far = radius * 120
    } else if (this.camera instanceof THREE.OrthographicCamera) {
      this.orthoHalfHeight = radius * 0.9; this.camera.zoom = 1; this.updateOrthographicFrustum()
      this.camera.near = Math.max(0.01, radius / 1000); this.camera.far = radius * 120
    }
    if (this.camera instanceof THREE.PerspectiveCamera || this.camera instanceof THREE.OrthographicCamera) this.camera.updateProjectionMatrix()
    this.controls.update()
    if (this.lastPointer) this.refreshPlacementPreview()
  }

  setView(view: 'iso' | 'front' | 'side' | 'top') {
    const target = this.controls.target.clone()
    const d = Math.max(this.camera.position.distanceTo(target), 15)
    const direction = view === 'front' ? new THREE.Vector3(0, 0.05, -1)
      : view === 'side' ? new THREE.Vector3(1, 0.05, 0)
      : view === 'top' ? new THREE.Vector3(0, 1, 0.001)
      : new THREE.Vector3(1, 0.8, 1)
    // OrbitControls retains damped angular deltas after a drag. Reusing that
    // instance lets old motion rotate a supposedly exact Front/Side/Top view.
    this.controls.dispose()
    this.camera.position.copy(target).addScaledVector(direction.normalize(), d)
    this.camera.up.set(0, 1, 0); this.camera.lookAt(target)
    this.controls = new OrbitControls(this.camera, this.canvas)
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.08
    this.controls.target.copy(target); this.controls.update()
    if (this.lastPointer) this.refreshPlacementPreview()
  }

  private resize() {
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

  private animate = () => {
    requestAnimationFrame(this.animate)
    this.controls.update(); this.renderer.render(this.scene, this.camera)
  }
}
