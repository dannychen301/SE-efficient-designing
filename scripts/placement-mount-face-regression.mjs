import { DIRECTIONS } from '../src/core/document.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sourcePath = path.join(root, 'src', 'main.ts')
const source = readFileSync(sourcePath, 'utf8')
const sourceFile = ts.createSourceFile(sourcePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
const geometryPath = path.join(root, 'src', 'placement-geometry.ts')
const geometrySource = readFileSync(geometryPath, 'utf8')
const geometryFile = ts.createSourceFile(geometryPath, geometrySource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)

// Compile the production geometry helpers verbatim. This keeps this regression
// tied to the same resolver used by hover preview and click-to-place.
const required = new Set([
  'MOUNT_FACE_LABEL', 'cross', 'dot', 'faceForDirection', 'spinDirection', 'jointPivot',
  'blockExtents', 'vectorForBlockFace', 'faceLabelForGridNormal', 'mountFacesFor', 'mountFaceFacing',
  'fullMountPoint', 'mountPointsFor', 'defaultMountFace', 'oppositeMountFace', 'orientationsForMountFace',
  'mountPointCorners', 'mountAreasOverlap', 'mountAreaOverlapScore', 'blockCells', 'gridFaceContactNormals', 'transformPlacementDirection',
  'applyPlacementAxisFrame', 'candidateBesideTarget', 'candidatePlacementsBesideTarget', 'resolvePlacementCandidate',
])
const snippets = []
for (const statement of sourceFile.statements) {
  if (ts.isFunctionDeclaration(statement) && statement.name && required.has(statement.name.text)) {
    snippets.push(statement.getText(sourceFile))
  } else if (ts.isVariableStatement(statement)) {
    const declarations = statement.declarationList.declarations.filter((decl) => ts.isIdentifier(decl.name) && required.has(decl.name.text))
    if (declarations.length) {
      snippets.push(`${statement.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword) ? 'export ' : ''}const ${declarations.map((decl) => decl.getText(sourceFile)).join(', ')}`)
    }
  }
}
for (const name of required) {
  if (!snippets.some((snippet) => snippet.includes(name))) throw new Error(`Production helper not found in main.ts: ${name}`)
}

const compiled = ts.transpileModule(snippets.join('\n'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText
const context = vm.createContext({ console, DIRECTIONS })
// The extracted functions read the production lookup, including after fixture changes.
Object.defineProperty(context,'mountIndex',{get:()=>new Map(context.catalog.map(b=>[b.type+'/'+b.subtype,b]))})
vm.runInContext(compiled, context, { filename: sourcePath })
const visualFrameDeclaration = geometryFile.statements.find((statement) => ts.isFunctionDeclaration(statement) && statement.name?.text === 'mountPointPlaneFrame')
assert.ok(visualFrameDeclaration, 'viewport mount patch frame helper exists')
const visualFrameCode = ts.transpileModule(visualFrameDeclaration.getText(geometryFile).replace(/^export\s+/, ''), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText
vm.runInContext(visualFrameCode, context, { filename: geometryPath })

const faces = ['Forward', 'Backward', 'Left', 'Right', 'Up', 'Down']
const faceVectors = {
  Forward: [0, 0, -1], Backward: [0, 0, 1], Left: [-1, 0, 0],
  Right: [1, 0, 0], Up: [0, 1, 0], Down: [0, -1, 0],
}
const negate = (vector) => vector.map((n) => n === 0 ? 0 : -n)
const cube = {
  label: 'Test armor cube', type: 'CubeBlock', subtype: 'LargeBlockArmorBlock',
  size: 'Large', dimensions: [1, 1, 1], mountFaces: faces,
}
const statorFaces = ['Down', 'Left', 'Right', 'Forward', 'Backward']
const statorPoints = [
  { face: 'Down', start: [0.2, 0.2], end: [0.8, 0.8], enabled: true, isDefault: true, propertiesMask: 0, exclusionMask: 0 },
  ...['Left', 'Right', 'Forward', 'Backward'].map((face) => ({ face, start: [0.25, 0], end: [0.75, 0.61], enabled: true, isDefault: false, propertiesMask: 0, exclusionMask: 0 })),
]
const stator = {
  label: 'Test large stator', type: 'MotorStator', subtype: 'LargeStator',
  size: 'Large', dimensions: [1, 2, 1], mountFaces: statorFaces, mountPoints: statorPoints,
}
const statorTarget = {...stator,type:'MotorStator',subtype:'LargeStator',mountPoints:statorPoints}
const target = {
  id: 'target', type: cube.type, subtype: cube.subtype, name: cube.label,
  min: [0, 0, 0], forward: 'Forward', up: 'Up', dimensions: [1, 1, 1],
}
const grid = { id: 'grid', name: 'Test grid', size: 'Large', blocks: [target] }
const catalog = [cube, stator]
Object.assign(context, {
  catalog,
  project: { grids: [grid] },
  activeCatalog: cube,
  placementMountFace: 'Down',
  placementMountFaceAuto: false,
  placementRotationSteps: 0,
  placementAxisFrame: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] },
})

function testCandidate(item, contactFace, targetFace, spin, axisRotation) {
  context.activeCatalog = item
  context.placementMountFace = contactFace
  context.placementRotationSteps = spin
  context.placementAxisFrame = axisRotation.frame
  const result = context.resolvePlacementCandidate('grid', 'target', faceVectors[targetFace], [0, 0, 0])
  return result
}

function testEmptyCellCandidate(item, contactFace, cell, spin = 0) {
  context.activeCatalog = item
  context.placementMountFace = contactFace
  context.placementRotationSteps = spin
  context.placementAxisFrame = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }
  return context.resolvePlacementCandidate('grid', null, [0, 0, 0], cell)
}

let checked = 0
// The same asymmetric face-local rectangles must produce the same corners in
// the resolver and the visible ghost patches. This catches visual-only mirror
// errors that a placement-validity matrix cannot see.
const rectBlock = {id:'visual-rect',type:'CubeBlock',subtype:'Rect',name:'Rect',min:[0,0,0],forward:'Forward',up:'Up',dimensions:[2,3,4]}
const rectPoint = {start:[0.2,0.3],end:[0.7,0.8],enabled:true,isDefault:false,propertiesMask:0,exclusionMask:0}
for (const face of faces) {
  const u=(rectPoint.start[0]+rectPoint.end[0])/2, v=(rectPoint.start[1]+rectPoint.end[1])/2
  const frame=context.mountPointPlaneFrame(face,u,v,rectBlock.dimensions)
  const visualCorners=[
    [rectPoint.start[0],rectPoint.start[1]],[rectPoint.end[0],rectPoint.start[1]],
    [rectPoint.end[0],rectPoint.end[1]],[rectPoint.start[0],rectPoint.end[1]],
  ].map(([x,y])=>[0,1,2].map(axis=>frame.position[axis]+frame.x[axis]*(x-u)+frame.y[axis]*(y-v)))
  const resolverCorners=context.mountPointCorners(rectBlock,{...rectPoint,face})
  for(let corner=0;corner<4;corner++) for(let axis=0;axis<3;axis++) {
    const resolverLocal=resolverCorners[corner][axis]-rectBlock.dimensions[axis]/2
    assert.ok(Math.abs(visualCorners[corner][axis]-resolverLocal)<1e-8,`${face} visual patch corner ${corner}, axis ${axis} matches resolver`)
  }
  checked++
}
for (const item of [cube, stator]) {
  for (const contactFace of item.mountFaces) {
    for (const targetFace of faces) {
      for (let spin = 0; spin < 4; spin++) {
        const result = testCandidate(item, contactFace, targetFace, spin, { frame: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] } })
        assert.equal(result.valid, true, `${item.subtype} ${contactFace} -> target ${targetFace}, R=${spin * 90}: ${result.reason}`)
        assert.ok(result.candidate, 'valid result includes the exact candidate that will be committed')
        const normal = faceVectors[targetFace]
        const actualContact = context.vectorForBlockFace(result.candidate, contactFace)
        assert.deepEqual(Array.from(actualContact, (n) => n === 0 ? 0 : n), negate(normal), `${item.subtype} contact face remains opposite target face`)
        checked++
      }
    }
  }
}

// X/Y/Z placement rotations may rotate the initially selected contact face
// away from the target. The resolver must then use another legal MountPoint
// on the rotated rotor base if that face now points into the target.
for (const targetFace of faces) {
  const normal = faceVectors[targetFace]
  const contactNormal = negate(normal)
  for (const axisName of ['x', 'y', 'z']) {
    const axis = axisName === 'x' ? [1, 0, 0] : axisName === 'y' ? [0, 1, 0] : [0, 0, 1]
    const frame = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }
    for (const key of ['x', 'y', 'z']) frame[key] = context.spinDirection(frame[key], axis, 1)
    for (const item of [cube, stator]) {
      for (const contactFace of item.mountFaces) {
        const result = testCandidate(item, contactFace, targetFace, 0, { frame })
        if (result.valid) {
          assert.deepEqual(Array.from(context.vectorForBlockFace(result.candidate, result.contactFace), (n) => n === 0 ? 0 : n), contactNormal)
          assert.ok(item.mountFaces.includes(result.contactFace), `${item.subtype} uses an installed MountPoint after ${axisName} rotation`)
          assert.ok(context.mountAreasOverlap(target, targetFace, result.candidate, result.contactFace, normal), `${item.subtype} rotated contact region overlaps`)
        }
        if (item === cube) assert.equal(result.valid, true, `six-face cube remains placeable after ${axisName} rotation`)
        checked++
      }
    }
  }
}

// Simulate clicking an empty grid cell beside an existing block. The hover
// callback supplies blockId=null, so this specifically exercises the dead-end
// path seen in the user video, while keeping the candidate at the hovered cell.
for (const targetFace of faces) {
  const normal = faceVectors[targetFace]
  const axis = normal.findIndex((n) => n !== 0)
  const cell = [0, 0, 0]
  cell[axis] += normal[axis] > 0 ? 1 : -1
  for (let spin = 0; spin < 4; spin++) {
    const result = testEmptyCellCandidate(cube, 'Down', cell, spin)
    assert.equal(result.valid, true, `empty-cell cube attach on target ${targetFace}, R=${spin * 90}: ${result.reason}`)
    assert.equal(result.contactFace, context.mountFaceFacing(result.candidate, negate(faceVectors[targetFace])))
    assert.equal(result.targetFace, targetFace)
    assert.deepEqual(Array.from(result.candidate.min), cell)
    checked++
  }
}

// A stator can also be placed from an empty cell on the armor cube's upper
// face; its default bottom MountPoint must stay connected and respect height.
const statorTop = testEmptyCellCandidate(stator, 'Down', [0, 1, 0])
assert.equal(statorTop.valid, true, `empty-cell stator attach above cube: ${statorTop.reason}`)
assert.equal(statorTop.contactFace, 'Down')
assert.equal(statorTop.targetFace, 'Up')
checked++

// Regression for the user's actual failure: rotate a bottom-mounted stator
// around X while previewing on the cube top. Down no longer faces the cube,
// but the vanilla Backward MountPoint does and must be accepted.
const xQuarterTurn = { x:[1,0,0], y:[0,0,1], z:[0,-1,0] }
const rotatedRotor = testCandidate(stator,'Down','Up',0,{frame:xQuarterTurn})
assert.equal(rotatedRotor.valid,true,`X-rotated stator reselects a legal side MountPoint: ${rotatedRotor.reason}`)
assert.equal(rotatedRotor.contactFace,'Backward')
checked++
const quarterTurns = {
  x:xQuarterTurn,
  y:{x:[0,0,-1],y:[0,1,0],z:[1,0,0]},
  z:{x:[0,1,0],y:[-1,0,0],z:[0,0,1]},
}
for (const [axis,frame] of Object.entries(quarterTurns)) {
  const result=testCandidate(stator,'Down','Up',0,{frame})
  assert.equal(result.valid,true,`mouse-selected top face remains mountable after ${axis.toUpperCase()} quarter turn: ${result.reason}`)
  assert.ok(context.mountAreasOverlap(target,'Up',result.candidate,result.contactFace,[0,1,0]),`${axis} turn resolves an actual overlapping mount patch`)
  assert.ok(context.gridFaceContactNormals(result.candidate,target).some(normal=>normal[1]===1),`${axis} turn remains flush against the top surface`)
  checked++
}

// Side-mounted stators should choose their side MountPoint automatically so
// their rotor axis remains vertical instead of inheriting the bottom contact.
for (const targetFace of ['Forward','Backward','Left','Right']) {
  context.placementMountFaceAuto = true
  const result = testCandidate(stator,'Down',targetFace,0,{frame:{x:[1,0,0],y:[0,1,0],z:[0,0,1]}})
  context.placementMountFaceAuto = false
  assert.equal(result.valid,true,`side-mounted rotor on ${targetFace}: ${result.reason}`)
  assert.equal(result.candidate.up,'Up',`side-mounted rotor shaft remains vertical on ${targetFace}`)
  assert.equal(result.contactFace,context.faceForDirection(negate(faceVectors[targetFace])),`side-mount contact matches ${targetFace}`)
  checked++
}

const sidewaysStator = {id:'stator',type:'MotorStator',subtype:'LargeStator',name:'Sideways stator',min:[0,0,0],forward:'Forward',up:'Right',dimensions:[1,2,1]}
assert.ok(Array.from(context.jointPivot(grid,sidewaysStator)).every((n,i)=>Math.abs(n-[1.6708642244,1.25,1.25][i])<1e-8),'sideways stator pivot uses the rotated 2×1×1 AABB center')
checked++

// Verify that armor can be attached to each of the stator's five defined
// MountPoint faces, including the four narrow side regions.
const statorBlock = {id:'stator-target',type:stator.type,subtype:stator.subtype,name:stator.label,min:[0,0,0],forward:'Forward',up:'Up',dimensions:[1,2,1]}
context.project.grids[0].blocks = [statorBlock]
context.catalog = [cube,statorTarget]
context.activeCatalog = cube
context.placementMountFace = 'Down'
context.placementMountFaceAuto = false
for (const mountFace of statorFaces) {
  const normal = faceVectors[mountFace]
  const result = context.resolvePlacementCandidate('grid','stator-target',normal,[0,0,0])
  assert.equal(result.valid,true,`armor attaches to stator ${mountFace}: ${result.reason}`)
  assert.equal(result.targetFace,mountFace)
  checked++
}

// Match Keen's six face-local MountPoint coordinate transforms. The test
// uses a non-cubic block and off-center rectangle so mirrored faces cannot
// accidentally pass by symmetry.
const faceRectBlock = {id:'face-rect',type:'CubeBlock',subtype:'Rect',name:'Rect',min:[0,0,0],forward:'Forward',up:'Up',dimensions:[2,3,4]}
const rect = {face:'Up',start:[0.2,0.3],end:[0.4,0.6],enabled:true,isDefault:false,propertiesMask:0,exclusionMask:0}
const range = (points,axis) => [Math.min(...points.map(p=>p[axis])),Math.max(...points.map(p=>p[axis]))]
const expectedFaceRanges = {
  Up:[[0.2,0.4],[3,3],[3.4,3.7]], Down:[[0.2,0.4],[0,0],[0.3,0.6]],
  Forward:[[1.6,1.8],[0.3,0.6],[0,0]], Backward:[[0.2,0.4],[0.3,0.6],[4,4]],
  Left:[[0,0],[0.3,0.6],[0.2,0.4]], Right:[[2,2],[0.3,0.6],[3.6,3.8]],
}
for (const face of faces) {
  const corners = context.mountPointCorners(faceRectBlock,{...rect,face})
  for (let axis=0;axis<3;axis++) {
    const actual=range(corners,axis), expected=expectedFaceRanges[face][axis]
    assert.ok(Math.abs(actual[0]-expected[0])<1e-8 && Math.abs(actual[1]-expected[1])<1e-8,`${face} MountPoint local coordinate transform axis ${axis}`)
  }
  checked++
}

// Exercise every legal Forward/Up orientation of the target block. A stator
// must snap to every target face after block rotation, across all five of its
// own MountPoint faces. This catches transforms that a six-face upright cube
// cannot reveal.
context.project.grids[0].blocks = [target]
context.catalog = [cube,stator]
context.activeCatalog = stator
context.placementMountFaceAuto = false
let targetOrientations = 0
for (const forward of faces) for (const up of faces) {
  if (context.dot(faceVectors[forward],faceVectors[up]) !== 0) continue
  targetOrientations++
  Object.assign(target,{forward,up,min:[0,0,0]})
  for (const targetFace of faces) for (const contactFace of statorFaces) {
    context.placementMountFace = contactFace
    const normal = context.vectorForBlockFace(target,targetFace)
    const result = context.resolvePlacementCandidate('grid','target',normal,[0,0,0])
    assert.equal(result.valid,true,`rotated target F=${forward}/U=${up}, ${targetFace}, stator ${contactFace}: ${result.reason}`)
    assert.equal(result.targetFace,targetFace)
    assert.equal(result.contactFace,contactFace)
    checked++
  }
}
assert.equal(targetOrientations,24,'there are exactly 24 cardinal block orientations')

const detached = testEmptyCellCandidate(cube, 'Down', [5, 0, 0])
assert.equal(detached.valid, false, 'a non-adjacent empty cell remains invalid')
assert.match(detached.reason, /没有与现有方块格面相邻/)
checked++

console.log(`PASS: ${checked} production-resolver cases across six target faces, MountFaces, four R spins, X/Y/Z turns, and empty-cell adjacency.`)
