export type Vec3 = [number, number, number]
export type GridSize = 'Large' | 'Small'
export type JointKind = 'wheel' | 'rotor' | 'hinge' | 'piston'
export type MountFace = 'Forward' | 'Backward' | 'Left' | 'Right' | 'Up' | 'Down'
export type MountPoint = {
  face: MountFace
  start: [number, number]
  end: [number, number]
  enabled: boolean
  isDefault: boolean
  propertiesMask: number
  exclusionMask: number
}

export type Block = {
  link?:string
  settings?:Record<string,string>
  enabled?: boolean
  showInTerminal?: boolean
  showOnHUD?: boolean
  id: string
  type: string
  subtype: string
  min: Vec3
  forward: string
  up: string
  name: string
  nativeXml?: string
  /** Space Engineers ColorMaskHSV modifier values (H, S-0.8, V-0.45). */
  color?: Vec3
  /** UI/display colour chosen by the designer; converted to ColorMaskHSV on export. */
  colorHex?: string
  /** Space Engineers SkinSubtypeId, kept as an ID so modded skins remain usable. */
  skin?: string
  dimensions?: Vec3
}

export function colorMaskToHex(mask: Vec3): string {
  const hue = ((mask[0] % 1) + 1) % 1
  const saturation = Math.max(0, Math.min(1, mask[1] + 0.8))
  const value = Math.max(0, Math.min(1, mask[2] + 0.45))
  const h = hue * 6, c = value * saturation, x = c * (1 - Math.abs(h % 2 - 1)), m = value - c
  const rgb = h < 1 ? [c,x,0] : h < 2 ? [x,c,0] : h < 3 ? [0,c,x] : h < 4 ? [0,x,c] : h < 5 ? [x,0,c] : [c,0,x]
  return `#${rgb.map((v) => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('')}`
}

export function hexToColorMask(hex: string): Vec3 {
  const normalized = hex.replace('#', '')
  const values = [0,2,4].map((i) => Number.parseInt(normalized.slice(i, i + 2), 16) / 255)
  const [r,g,b] = values
  const max = Math.max(r,g,b), min = Math.min(r,g,b), delta = max - min
  let hue = 0
  if (delta > 0) {
    if (max === r) hue = ((g - b) / delta) % 6
    else if (max === g) hue = (b - r) / delta + 2
    else hue = (r - g) / delta + 4
    hue = (hue / 6 + 1) % 1
  }
  const saturation = max === 0 ? 0 : delta / max
  return [hue, saturation - 0.8, max - 0.45]
}

export type Grid = {
  groupEdits?:Array<{name:string,ids:string[]}>
  isStatic?:boolean
  symmetry?: Partial<Record<'X'|'Y'|'Z',number>>
  viewAnchor?: Vec3
  id: string
  entityId: string
  name: string
  size: GridSize
  position: Vec3
  quaternion: [number, number, number, number]
  blocks: Block[]
  nativeXml?: string
}

export type PartDefinition = {
  id:string
  revision:number
  slots:Array<{key:string;type:string;subtype:string;center:Vec3;forward:string;up:string}>
}
export type Component = {
  definitionId?:string
  id: string
  name: string
  parentId: string | null
  /** Tree shortcuts only. Membership is independent of physical grids. */
  gridIds: string[]
  blockIds?: string[]
  frame?: {gridId:string;origin:Vec3;forward:string;up:string}
}

export type Joint = {
  id: string
  name: string
  kind: JointKind
  baseGridId: string
  topGridId: string
  baseBlockId: string
  topBlockId?: string
  axis: Vec3
  pivot: Vec3
  min: number
  max: number
  angle: number
  referenceAngle: number
  displacement: number
  referenceDisplacement: number
  preserveLimits?: boolean
  drive?: boolean
  travel?: boolean
  autoPart?: boolean
  fixed?: boolean
}

export type Pose = { offsets?: Record<string, number>; name: string; frame: number; joints: Record<string, number> }

export type Project = {
  definitions?:PartDefinition[]
  workFrame?: { gridId: string; origin?: Vec3; rotation: [number,number,number,number] }
  schemaVersion: 1
  name: string
  grids: Grid[]
  components: Component[]
  joints: Joint[]
  poses: Pose[]
  sourceXml?: string
  sourceName?: string
}

export type CatalogItem = { spec?:ReturnType<typeof import('./flight.ts').readSpecs>; mirroring?: Partial<Record<'X'|'Y'|'Z'|'Block',string>>; label: string; type: string; subtype: string; size: GridSize; dimensions?: Vec3; mountFaces?: MountFace[]; mountPoints?: MountPoint[]; modelPath?: string; modelOffset?: Vec3; patterns?:number[][]; sideModels?: string[]; topology?:string; collision?:import('./collision.ts').Part[]; icon?:string; dlcs?:string[]; pair?:string; rotorPart?:string; travelRange?:[number,number]; smallTravelRange?:[number,number]; heightRange?:[number,number]; motorAnchor?:Vec3; drillParts?:Array<{path:string;matrix:number[]}> }

const statorMountPoints: MountPoint[] = [
  { face: 'Down', start: [0.2, 0.2], end: [0.8, 0.8], enabled: true, isDefault: true, propertiesMask:0, exclusionMask:0 },
  ...(['Left', 'Right', 'Forward', 'Backward'] as MountFace[]).map((face) => ({ face, start: [0.25, 0] as [number, number], end: [0.75, 0.61] as [number, number], enabled: true, isDefault: false, propertiesMask:0, exclusionMask:0 })),
]
const smallStatorMountPoints: MountPoint[] = [
  { face: 'Down', start: [0, 0], end: [1, 1], enabled: true, isDefault: true, propertiesMask:0, exclusionMask:0 },
  ...(['Left', 'Right', 'Forward', 'Backward'] as MountFace[]).map((face) => ({ face, start: [0.25, 0] as [number, number], end: [0.75, 0.61] as [number, number], enabled: true, isDefault: false, propertiesMask:0, exclusionMask:0 })),
]

export const STARTER_CATALOG: CatalogItem[] = [
  { label: '轻型装甲方块', type: 'CubeBlock', subtype: 'LargeBlockArmorBlock', size: 'Large', dimensions: [1,1,1], mountFaces: ['Forward','Backward','Left','Right','Up','Down'] },
  { label: '重型装甲方块', type: 'CubeBlock', subtype: 'LargeHeavyBlockArmorBlock', size: 'Large', dimensions: [1,1,1], mountFaces: ['Forward','Backward','Left','Right','Up','Down'] },
  { label: '轻型装甲方块（小型）', type: 'CubeBlock', subtype: 'SmallBlockArmorBlock', size: 'Small', dimensions: [1,1,1], mountFaces: ['Forward','Backward','Left','Right','Up','Down'] },
  { label: '重型装甲方块（小型）', type: 'CubeBlock', subtype: 'SmallHeavyBlockArmorBlock', size: 'Small', dimensions: [1,1,1], mountFaces: ['Forward','Backward','Left','Right','Up','Down'] },
  { label: '转子基座', type: 'MotorStator', subtype: 'LargeStator', size: 'Large', dimensions: [1,2,1], mountFaces: ['Forward','Backward','Left','Right','Down'], mountPoints: statorMountPoints },
  { label: '转子顶部件', type: 'MotorRotor', subtype: 'LargeRotor', size: 'Large', dimensions: [1,1,1], mountFaces: ['Up'], mountPoints: [{ face: 'Up', start: [0,0], end: [1,1], enabled: true, isDefault: true, propertiesMask:0, exclusionMask:0 }] },
  { label: '铰链基座', type: 'MotorAdvancedStator', subtype: 'LargeHinge', size: 'Large', dimensions: [1,1,1], mountFaces: ['Right'], mountPoints: [{ face: 'Right', start: [0.2,0.2], end: [0.8,0.8], enabled: true, isDefault: false, propertiesMask:0, exclusionMask:0 }] },
  { label: '铰链头', type: 'MotorAdvancedRotor', subtype: 'LargeHingeHead', size: 'Large', dimensions: [1,1,1], mountFaces: ['Left'], mountPoints: [{ face: 'Left', start: [0.2,0.2], end: [0.8,0.8], enabled: true, isDefault: false, propertiesMask:0, exclusionMask:0 }] },
  { label: '活塞基座', type: 'PistonBase', subtype: 'LargePistonBase', size: 'Large', dimensions: [1,2,1], mountFaces: ['Forward','Backward','Left','Right','Down'] },
  { label: '活塞顶部件', type: 'PistonTop', subtype: 'LargePistonTop', size: 'Large', dimensions: [1,1,1], mountFaces: ['Up'] },
  { label: '转子基座（小型）', type: 'MotorStator', subtype: 'SmallStator', size: 'Small', dimensions: [1,2,1], mountFaces: ['Forward','Backward','Left','Right','Down'], mountPoints: smallStatorMountPoints },
  { label: '转子顶部件（小型）', type: 'MotorRotor', subtype: 'SmallRotor', size: 'Small', dimensions: [1,1,1], mountFaces: ['Up'], mountPoints: [{ face: 'Up', start: [0,0], end: [1,1], enabled: true, isDefault: true, propertiesMask:0, exclusionMask:0 }] },
]

export const newProject = (size:GridSize='Large'): Project => {
  const gridId = crypto.randomUUID()
  return {
    schemaVersion: 1,
    name: '未命名设计',
    grids: [{
      id: gridId, entityId: String(Date.now()), name: '主网格', size,
      position: [0, 0, 0], quaternion: [0, 0, 0, 1], blocks: [],
    }],
    components: [{ id: crypto.randomUUID(), name: '主装配体', parentId: null, gridIds: [gridId] }],
    joints: [], poses: [],
  }
}

