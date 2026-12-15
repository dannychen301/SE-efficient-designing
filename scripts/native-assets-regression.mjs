import assert from 'node:assert/strict'
import { access, readFile } from 'node:fs/promises'
import { nativeCubeSideDirections, normalizeNativeMwmPath, parseNativeMwm } from '../src/native-mwm.ts'
import { parseBptcDds } from '../src/native-dds.ts'
import { decodeBC7 } from 'tex-decoder/build/esm/bc7.js'

const content = process.env.SE_CONTENT_ROOT
if (!content) { console.log('SKIP: set SE_CONTENT_ROOT to your local Content directory.'); process.exit(0) }
const readBuffer = async (relative) => {
  const bytes = await readFile(`${content}/${relative}`)
  return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset + bytes.byteLength)
}
try { await access(`${content}/Models/Cubes/large/MotorStator.mwm`) }
catch { console.log('SKIP: 未发现默认 Space Engineers Content 路径；将原版资产回归脚本放到安装了游戏的机器运行。'); process.exit(0) }

const statorWrapper = parseNativeMwm(await readBuffer('Models/Cubes/large/MotorStator.mwm'))
assert.equal(statorWrapper.version,1157002)
assert.match(statorWrapper.geometryAsset ?? '',/MotorStator_LOD0(?:\.mwm)?$/i)
assert.equal(normalizeNativeMwmPath(statorWrapper.geometryAsset ?? ''),'models/cubes/large/motorstator_lod0.mwm')
const stator = parseNativeMwm(await readBuffer('Models/Cubes/large/MotorStator_LOD0.mwm'))
assert.equal(stator.positions.length / 3,13939)
assert.equal(stator.normals.length,stator.positions.length)
assert.equal(stator.uvs.length / 2,stator.positions.length / 3)
assert.equal(stator.parts.length,8)
assert.ok(stator.parts.some((part) => part.textures.ColorMetalTexture?.endsWith('Chrome_cm.dds')))

const rotor = parseNativeMwm(await readBuffer('Models/Cubes/large/MotorRotor_LOD0.mwm'))
assert.equal(rotor.positions.length / 3,1944)
assert.equal(rotor.parts.length,6)
const plate = parseNativeMwm(await readBuffer('Models/Cubes/large/Armor/SquarePlate_LOD0.mwm'))
assert.equal(plate.positions.length / 3,9)
assert.deepEqual(nativeCubeSideDirections,[[1,0,0],[0,1,0],[0,0,-1],[-1,0,0],[0,-1,0],[0,0,1]])
const armorSbc = (await readFile(`${content}/Data/CubeBlocks/CubeBlocks_Armor.sbc`)).toString()
const armorDefinition = armorSbc.match(/<Definition>[\s\S]*?<SubtypeId>LargeBlockArmorBlock<\/SubtypeId>[\s\S]*?<\/Definition>/)?.[0] ?? ''
assert.equal([...armorDefinition.matchAll(/<Side\s+Model=/g)].length,6)
assert.ok(armorDefinition.includes('Models\\Cubes\\Large\\Armor\\SquarePlate.mwm'))
const dds = parseBptcDds(await readBuffer('Textures/Models/Cubes/Chrome_cm.dds'))
assert.equal(dds.width,4096)
assert.equal(dds.height,4096)
assert.equal(dds.srgb,true)
assert.equal(dds.mipmaps.length,13)
// First vanilla BC7 block, checked against Pillow's independent DDS decoder.
const firstBlock = new Uint8Array(dds.mipmaps[0].data.subarray(0,16))
const rgba = decodeBC7(firstBlock,4,4)
assert.equal(rgba.length,64)
assert.deepEqual(Array.from(rgba.slice(0,16)),[228,229,230,255,229,230,231,255,231,233,233,255,233,235,235,255])
console.log(`PASS: stator ${stator.positions.length/3} vertices/${stator.parts.length} parts, rotor ${rotor.positions.length/3}/${rotor.parts.length}, armor side plate ${plate.positions.length/3}; six official side entries; BC7 DDS ${dds.width}×${dds.height}/${dds.mipmaps.length} mip levels.`)
