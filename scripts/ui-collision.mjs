import {chromium} from '../.bench/node_modules/playwright-core/index.mjs'
import {mkdirSync,mkdtempSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
mkdirSync('.bench/collision-ui',{recursive:true})
const dir=mkdtempSync(resolve('.bench/collision-ui/run-'))
console.log(dir)
process.env.TEMP=process.env.TMP=dir
const browser=await chromium.launch({channel:'msedge'})
try{
 const p=await browser.newPage({viewport:{width:1366,height:768}})
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 await p.goto('http://127.0.0.1:5210/')
 await p.waitForFunction(()=>document.querySelector('#asset-library-status').textContent.includes('MWM/DDS'),null,{timeout:45000})
 for(const distance of [0,5]){
  const grids=[0,1].map(i=>({
   id:'grid'+i,entityId:String(120+i),name:'安装框架 '+i,size:'Large',position:[distance*i,0,0],quaternion:[0,0,0,1],
   blocks:[{id:String(200+i),type:'CubeBlock',subtype:'LargeBlockArmorBlock',min:[0,0,0],forward:'Forward',up:'Up',name:'轻甲',dimensions:[1,1,1]}]
  }))
  const components=[{id:'root',parentId:null,name:'干涉测试',gridIds:grids.map(g=>g.id),blockIds:grids.map(g=>g.blocks[0].id)}]
  const data={schemaVersion:1,name:'间距 '+distance,grids,components,joints:[],poses:[]}
  await p.setInputFiles('#file-project',{name:'overlap.sede.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
  await p.waitForFunction(name=>document.querySelector('#project-name').value===name,data.name)
  const status=p.locator('#collision-status')
  console.log(await status.textContent(),await status.boundingBox())
  assert.equal(await status.evaluate(el=>el.classList.contains('collision-warning')),distance===0)
  assert.ok((await status.textContent()).includes(distance?'0 对':'1 对'))
  const warning=p.locator('#collision-notice')
  assert.equal(await warning.isVisible(),distance===0)
  if(!distance){
   await warning.click()
   await p.waitForSelector('#collision-info[open]')
   assert.match(await p.innerText('#collision-info'),/LargeBlockArmorBlock/)
   await p.screenshot({path:dir+'/detail.png'})
   await p.keyboard.press('Escape')
  }
  await p.screenshot({path:dir+'/'+distance+'.png'})
 }
 assert.deepEqual(errors,[])
}finally{await browser.close()}
