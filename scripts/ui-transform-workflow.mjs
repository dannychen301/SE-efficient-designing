import {chromium} from '../.bench/node_modules/playwright-core/index.mjs'
import {mkdirSync,readFileSync,mkdtempSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'

mkdirSync('.bench/transform-workflow',{recursive:true})
const dir=mkdtempSync(resolve('.bench/transform-workflow/run-'))
console.log(dir)
process.env.TEMP=process.env.TMP=dir
const browser=await chromium.launch({channel:'msedge',headless:true,downloadsPath:dir,args:['--enable-unsafe-swiftshader']})
const page=await browser.newPage({viewport:{width:1600,height:900}})
page.setDefaultTimeout(10000)
const errors=[]
page.on('pageerror',e=>errors.push(e.message))
const click=s=>page.locator(s).click()
const press=k=>page.keyboard.press(k)
const shot=name=>page.screenshot({path:dir+'/'+name+'.png'})
async function download(button,name){
  const [d]=await Promise.all([page.waitForEvent('download'),click(button)])
  await d.saveAs(dir+'/'+name)
  return dir+'/'+name
}
async function snapshot(name){
  const path=await download('#save-project',name+'.json')
  const {grids}=JSON.parse(readFileSync(path,'utf8'))
  assert.equal(grids.length,1)
  const [{symmetry,blocks}]=grids
  const cells=blocks.map(b=>b.min.join(',')).sort()
  console.log(name,cells,symmetry)
  assert.ok(blocks.every(b=>b.subtype==='LargeBlockArmorBlock'))
  return {cells,symmetry}
}
async function armor(){
  await press('g')
  await page.getByLabel('搜索建造方块').fill('LargeBlockArmorBlock')
  await page.locator('.build-items button').first().dblclick()
}
try{
  await page.goto('http://127.0.0.1:5210/')
  await page.locator('#asset-library-title').filter({hasText:'已选择本机游戏文件'}).waitFor({state:'attached',timeout:60000})
  await click('#new-project')
  await page.getByText('开始设计',{exact:true}).click()
  await click('#toggle-projection')
  await armor()
  await click('#viewport')
  await press('Escape')
  await click('#fit-view')
  await click('#viewport')
  await click('#copy-block')
  await page.fill('.transform-dock [name=X]','1')
  await click('.transform-dock button[type=submit]')
  await page.locator('.transform-dock').waitFor({state:'hidden'})
  await shot('copy')
  const copy=await snapshot('copy')
  assert.deepEqual(copy.cells,['0,0,0','1,0,0'])
  await click('#undo')
  const single=await snapshot('copy-undo')
  assert.deepEqual(single.cells,['0,0,0'])
  await click('#redo')
  assert.deepEqual(await snapshot('copy-redo'),copy)
  const copyPath=await download('#export-blueprint','copy.sbc')
  await click('#undo')
  await click('#fit-view')
  for(const count of [2,4]){
    for(let i=0;i<count;i++)await press('m')
    await click('#viewport')
    console.log(await page.innerText('#toast'))
  }
  const planes=await snapshot('planes')
  assert.deepEqual(planes.symmetry,{X:-0.5,Y:-0.5})
  await armor()
  await click('#viewport')
  console.log(await page.innerText('#toast'))
  await press('Escape')
  await click('#fit-view')
  await shot('mirror')
  const mirror=await snapshot('mirror')
  assert.deepEqual(mirror.cells,['0,0,0','0,0,-1','-1,0,-1','0,-1,-1','-1,-1,-1'].sort())
  await click('#undo')
  assert.deepEqual(await snapshot('mirror-undo'),planes)
  await click('#redo')
  assert.deepEqual(await snapshot('mirror-redo'),mirror)
  const path=await download('#export-blueprint','mirror.sbc')
  await click('#new-project')
  await page.getByText('开始设计',{exact:true}).click()
  await page.setInputFiles('#file-blueprint',path)
  await page.locator('#toast').filter({hasText:'蓝图已导入'}).waitFor()
  assert.deepEqual(await snapshot('reimport'),mirror)
  await shot('reimport')
  await page.setInputFiles('#file-blueprint',copyPath)
  await page.locator('#selection-status').filter({hasText:'2 方块'}).waitFor()
  const copyRead=await snapshot('copy-reimport')
  assert.deepEqual(copyRead.cells,copy.cells)
  assert.deepEqual(copyRead.symmetry??{},{})
  assert.deepEqual(errors,[])
} catch(error){
  console.error(await page.locator('#toast,.transform-dock output,#asset-library-title').allTextContents(),errors)
  await shot('failure')
  throw error
} finally {await browser.close()}
