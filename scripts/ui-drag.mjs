import {chromium} from '../.bench/node_modules/playwright-core/index.mjs'
import {mkdirSync,readFileSync,mkdtempSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'

mkdirSync('.bench/drag',{recursive:true})
const dir=mkdtempSync(resolve('.bench/drag/run-'))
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
  await click('#view-cube [aria-label=前视图]')
  const canvas=page.locator('#viewport')
  await canvas.hover()
  for(let i=0;i<5;i++)await page.mouse.wheel(0,150)
  await page.waitForTimeout(450)
  for(const area of [false,true]){
    await armor()
    await canvas.hover()
    const box=await canvas.boundingBox()
    await page.keyboard.down('Control')
    if(area)await page.keyboard.down('Shift')
    await page.mouse.down()
    await page.mouse.move(box.x+box.width*.78,box.y+box.height*(area ? .8 : .5),{steps:8})
    const readout=await page.innerText('#placement-readout')
    console.log(readout)
    await shot(area?'area':'line')
    await page.mouse.up()
    await page.keyboard.up('Control')
    if(area)await page.keyboard.up('Shift')
    const match=readout.match(/(面建|线建) (\d+) × (\d+) · (\d+) 块/)
    assert.ok(match)
    assert.equal(match[1],area?'面建':'线建')
    assert.ok(Number(match[2])>=2)
    assert.equal(Number(match[3])>=2,area)
    assert.equal((await snapshot(area?'area':'line')).cells.length,Number(match[4])+1)
    await press('Escape')
    await click('#undo')
    assert.deepEqual((await snapshot('undo')).cells,['0,0,0'])
  }
  assert.deepEqual(errors,[])
}finally{await browser.close()}
