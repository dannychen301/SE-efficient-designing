import { DIRECTIONS } from '../src/core/document.ts'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'
import { DOMParser } from '@xmldom/xmldom'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sourcePath = path.join(root, 'src', 'main.ts')
const source = readFileSync(sourcePath, 'utf8')
const gameSbc = process.env.SE_MECHANICAL_SBC ?? 'D:/SteamLibrary/steamapps/common/SpaceEngineers/Content/Data/CubeBlocks/CubeBlocks_Mechanical.sbc'
if (!existsSync(gameSbc)) {
  console.log(`SKIP: local Space Engineers mechanical definitions not found: ${gameSbc}`)
  process.exit(0)
}

const sourceFile = ts.createSourceFile(sourcePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
const required = new Set([
  'MOUNT_FACE_LABEL', 'cross', 'dot', 'faceForDirection', 'spinDirection', 'jointPivot',
  'blockExtents', 'vectorForBlockFace', 'faceLabelForGridNormal', 'mountFacesFor', 'mountFaceFacing', 'fullMountPoint',
  'mountPointsFor', 'defaultMountFace', 'oppositeMountFace', 'orientationsForMountFace',
  'mountPointCorners', 'mountAreasOverlap', 'mountAreaOverlapScore', 'blockCells', 'gridFaceContactNormals', 'transformPlacementDirection',
  'applyPlacementAxisFrame', 'candidateBesideTarget', 'candidatePlacementsBesideTarget', 'resolvePlacementCandidate',
])
const snippets = []
for (const statement of sourceFile.statements) {
  if (ts.isFunctionDeclaration(statement) && statement.name && required.has(statement.name.text)) snippets.push(statement.getText(sourceFile))
  else if (ts.isVariableStatement(statement)) {
    const declarations = statement.declarationList.declarations.filter((decl) => ts.isIdentifier(decl.name) && required.has(decl.name.text))
    if (declarations.length) snippets.push(`const ${declarations.map((decl) => decl.getText(sourceFile)).join(', ')}`)
  }
}
for (const name of required) assert.ok(snippets.some((snippet) => snippet.includes(name)), `production helper exists: ${name}`)
const compiled = ts.transpileModule(snippets.join('\n'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText
const context = vm.createContext({ console, DIRECTIONS })
// The extracted functions read the production lookup, including after fixture changes.
Object.defineProperty(context,'mountIndex',{get:()=>new Map(context.catalog.map(b=>[b.type+'/'+b.subtype,b]))})
vm.runInContext(compiled, context, { filename: sourcePath })

const doc = new DOMParser().parseFromString(readFileSync(gameSbc, 'utf8'), 'application/xml')
const direct = (parent, name) => Array.from(parent.childNodes).find((node) => node.nodeType === 1 && node.localName === name) ?? null
const definitions = Array.from(doc.getElementsByTagName('Definition'))
const statorDefinition = definitions.find((definition) => direct(direct(definition, 'Id') ?? definition, 'SubtypeId')?.textContent?.trim() === 'LargeStator')
assert.ok(statorDefinition, 'the installed game definitions contain LargeStator')
const size = direct(statorDefinition, 'Size')
const dimensions = ['x', 'y', 'z'].map((axis) => Number(size?.getAttribute(axis) ?? '1'))
assert.deepEqual(dimensions, [1, 2, 1], 'LargeStator uses the vanilla 1×2×1 grid dimensions')
const faceNames = { Bottom: 'Down', Left: 'Left', Right: 'Right', Front: 'Forward', Back: 'Backward', Top: 'Up' }
const mountPoints = Array.from(direct(statorDefinition, 'MountPoints')?.childNodes ?? [])
  .filter((node) => node.nodeType === 1 && node.localName === 'MountPoint')
  .map((node) => ({
    face: faceNames[node.getAttribute('Side')],
    start: [Number(node.getAttribute('StartX') ?? 0), Number(node.getAttribute('StartY') ?? 0)],
    end: [Number(node.getAttribute('EndX') ?? 1), Number(node.getAttribute('EndY') ?? 1)],
    enabled: node.getAttribute('Enabled')?.toLowerCase() !== 'false',
    isDefault: node.getAttribute('Default')?.toLowerCase() === 'true',
    propertiesMask: Number(node.getAttribute('PropertiesMask') ?? 0),
    exclusionMask: Number(node.getAttribute('ExclusionMask') ?? 0),
  }))
  .filter((point) => point.face)
assert.deepEqual(mountPoints.map((point) => point.face).sort(), ['Backward', 'Down', 'Forward', 'Left', 'Right'].sort(), 'LargeStator has the exact five vanilla mount surfaces')

const directions = { Forward: [0, 0, -1], Backward: [0, 0, 1], Left: [-1, 0, 0], Right: [1, 0, 0], Up: [0, 1, 0], Down: [0, -1, 0] }
const faces = Object.keys(directions)
const cubeFaces = faces.map((face) => ({ face, start: [0, 0], end: [1, 1], enabled: true, isDefault: false, propertiesMask: 0, exclusionMask: 0 }))
const cube = { label: 'Armor cube', type: 'CubeBlock', subtype: 'LargeBlockArmorBlock', size: 'Large', dimensions: [1, 1, 1], mountFaces: faces, mountPoints: cubeFaces }
const stator = { label: 'Large Stator', type: 'MotorStator', subtype: 'LargeStator', size: 'Large', dimensions, mountFaces: mountPoints.map((point) => point.face), mountPoints }
const target = { id: 'target', type: cube.type, subtype: cube.subtype, name: cube.label, min: [0, 0, 0], forward: 'Forward', up: 'Up', dimensions: [1, 1, 1], mountPoints: cubeFaces }
const grid = { id: 'grid', name: 'test', size: 'Large', blocks: [target] }
Object.assign(context, {
  catalog: [cube, stator], project: { grids: [grid] }, activeCatalog: stator,
  placementMountFace: 'Down', placementMountFaceAuto: false, placementRotationSteps: 0,
  placementAxisFrame: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] },
})

let checked = 0
let orientations = 0
for (const forward of faces) for (const up of faces) {
  if (context.dot(directions[forward], directions[up]) !== 0) continue
  orientations++
  Object.assign(target, { forward, up, min: [0, 0, 0] })
  for (const targetFace of faces) for (const contactFace of stator.mountFaces) {
    context.placementMountFace = contactFace
    const normal = context.vectorForBlockFace(target, targetFace)
    const result = context.resolvePlacementCandidate('grid', 'target', normal, [0, 0, 0])
    assert.equal(result.valid, true, `vanilla LargeStator ${contactFace} on rotated armor ${forward}/${up} ${targetFace}: ${result.reason}`)
    assert.equal(result.contactFace, contactFace)
    assert.equal(result.targetFace, targetFace)
    checked++
  }
}
assert.equal(orientations, 24)
context.placementMountFace = 'Down'
context.placementAxisFrame = { x: [1, 0, 0], y: [0, 0, 1], z: [0, -1, 0] }
const xRotated = context.resolvePlacementCandidate('grid', 'target', directions.Up, [0, 0, 0])
assert.equal(xRotated.valid, true, `X-rotated vanilla stator should place via another MountPoint: ${xRotated.reason}`)
assert.equal(xRotated.contactFace, 'Backward', 'rotated stator selects its now-downward Backward MountPoint')
checked++
console.log(`PASS: ${checked} live-vanilla MountPoint placements from ${gameSbc}; 24 target orientations × six target faces × five stator contacts.`)
