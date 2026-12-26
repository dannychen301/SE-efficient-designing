import {chromium} from '../.bench/node_modules/playwright-core/index.mjs'
import {mkdirSync,readFileSync,mkdtempSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'

mkdirSync('.bench/six-faces',{recursive:true})
const dir=mkdtempSync(resolve('.bench/six-faces/run-'))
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
const armor='LargeBlockArmorBlock'
const canvas=page.locator('#viewport')
async function choose(type){
  await press('g')
  await page.getByLabel('搜索建造方块').fill(type)
  await page.locator('.build-items button').filter({visible:true}).first().dblclick()
}
async function grids(name){
  const path=await download('#save-project',name+'.json')
  return JSON.parse(readFileSync(path,'utf8')).grids
}
const failures=[]
try{
  await page.goto('http://127.0.0.1:5210/')
  await page.locator('#asset-library-title').filter({hasText:'已选择本机游戏文件'}).waitFor({state:'attached',timeout:60000})
  // Hold only the stator mesh, letting the rotor head replace its proxy first.
  const delayed=process.argv.includes('--delay-stator')
  let release,intercepted=false
  const gate=new Promise(resolve=>{release=resolve})
  if(delayed)await page.route('**/api/se-content/file?*',async route=>{
    const file=new URL(route.request().url()).searchParams.get('path')
    if(/MotorStator[.]mwm$/i.test(file)){
      intercepted=true
      await gate
    }
    await route.continue()
  })
  for(const type of [armor,'LargeStator']){
    await click('#new-project')
    await page.getByText('开始设计',{exact:true}).click()
    if(await page.getAttribute('#toggle-projection','aria-checked')==='false')await click('#toggle-projection')
    await choose(type)
    await canvas.click()
    await press('Escape')
    await click('#fit-view')
    const base=await grids(type)
    assert.equal(base[0].blocks[0].subtype,type)
    console.log(type,base.map(g=>g.blocks.map(b=>b.subtype)))
    for(const [face,axis,sign] of [['右',0,1],['左',0,-1],['前',2,-1],['后',2,1],['上',1,1],['下',1,-1]]){
      const name=type+'-'+face
      if('右前上'.includes(face)){
        await click('#view-cube [aria-label=等轴测]')
        await click('#view-cube [aria-label='+face+'视图]')
      }else await click('#view-cube [aria-label=查看对面]')
      await page.locator('#view-cube [aria-label='+face+'视图]').waitFor()
      await choose(armor)
      await canvas.hover()
      await page.waitForTimeout(180)
      const first=await page.textContent('#placement-readout')
      if(delayed&&name==='LargeStator-右'){
        release()
        assert.ok(intercepted)
        await page.waitForFunction(()=>document.querySelector('#placement-readout').classList.contains('valid'))
      }
      await page.waitForTimeout(350)
      const readout=await page.textContent('#placement-readout')
      if(first!==readout)console.log('early',name,first)
      await shot(name+'-hover')
      await page.mouse.down()
      await page.mouse.up()
      const toast=await page.textContent('#toast')
      const pos=await page.locator('[data-pos]').evaluateAll(inputs=>inputs.map(i=>Number(i.value)))
      const saved=await grids(name)
      const placed=saved.flatMap((g,i)=>g.blocks.slice(base[i].blocks.length).map(b=>[i,b.min]))
      console.log(name,readout,toast,pos,JSON.stringify(placed))
      const expected=[0,0,0]
      expected[axis]=sign
      // In the top view the rotor head occludes the stator. Its own grid receives the new block.
      const index=type==='LargeStator' && face==='上'?1:0
      if(index)assert.equal(base[index].blocks[0].subtype,'LargeRotor')
      const key=JSON.stringify(expected)
      if(JSON.stringify(placed)!==JSON.stringify([[index,expected]]) ||
        JSON.stringify(pos)!==key || !readout.includes('Grid ('+expected.join(', ')+')') ||
        !readout.includes('· 有效：') || !toast.includes('已吸附放置'))failures.push(name)
      await press('Escape')
      if(placed.length)await click('#undo')
      await click('#fit-view')
    }
  }
  assert.deepEqual(errors,[])
  assert.deepEqual(failures,[])
}finally{await browser.close()}
