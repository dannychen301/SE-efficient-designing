import { chromium } from '../.bench/node_modules/playwright-core/index.mjs'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
const stage=process.argv[2] || 'check'
assert.match(stage,/^[a-z0-9-]+$/)
const dir='.bench/'+stage
mkdirSync(dir,{recursive:true})
process.env.TEMP=process.env.TMP=process.cwd()+'/'+dir
const browser=await chromium.launch({channel:'msedge',args:['--enable-unsafe-swiftshader']})
try {
 const p=await browser.newPage({deviceScaleFactor:Number(process.env.UI_DPR||1)})
 p.setDefaultTimeout(4000)
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
 const key=k=>p.keyboard.press(k)
 const shot=name=>p.screenshot({path:dir+'/'+name+'.png'})
 if(process.argv.includes('--fixture')){
  await p.route('**/api/se-content/catalog',r=>r.fulfill({json:{
   assets:[],documents:[],root:'fixture',categoryXml:'',labelsXml:''
  }}))
  await p.route('**/favicon.ico',r=>r.fulfill({status:204}))
 }
 await p.goto('http://127.0.0.1:5210/')
 await p.waitForSelector('.build-slot')
 for(const [width,height] of [[1366,768],[1600,900],[1920,1080],[2560,1440],[3840,2160],[1366,768]]){
  await p.setViewportSize({width,height})
  await p.waitForTimeout(380)
  const metrics=await p.evaluate(()=>{
   const canvas=document.querySelector('#viewport')
   return [+(100*canvas.clientWidth*canvas.clientHeight/innerWidth/innerHeight).toFixed(1),
    ...['.view-toolbar','.key-strip','.left','.right','.topbar'].map(s=>{
     const e=document.querySelector(s)
     return e.scrollWidth-e.clientWidth
    })]
  })
  console.log(width,metrics)
  assert.deepEqual(metrics.slice(1),[0,0,0,0,0])
  await shot(width)
 }
 await key('g')
 const field=p.locator('#build-menu input')
 assert.ok(await field.evaluate(e=>e===document.activeElement))
 await p.locator('#build-menu aside button').last().click()
 const times=[]
 for(let i=0;i<10;i++){
  const start=performance.now()
  await field.fill(i%2?'装甲':'转子')
  await p.locator('.build-items button').first().waitFor()
  times.push(Math.round(performance.now()-start))
 }
 console.log('search ms',times.sort((a,b)=>a-b))
 await shot('search')
 await key('Enter')
 await key('1')
 await key('Escape')
 await p.locator('.leftDock .fold').click()
 await p.locator('.leftDock .fold').click()
 await p.locator('.tree-row.component button').first().click()
 await p.fill('#tree-filter','主网格')
 assert.equal(await p.locator('.tree-row:visible').count(),2)
 await key('Escape')
 assert.equal(await p.locator('.tree-row:visible').count(),1)
 await key('Escape')
 await key('F8')
 const area=await p.locator('#viewport').evaluate(c=>100*c.clientWidth*c.clientHeight/innerWidth/innerHeight)
 console.log('focus %',area)
 assert.ok(area>70)
 await shot('focus')
 await key('F8')
 assert.ok(await p.locator('.left').isVisible())
 await p.locator('.rightDock .fold').click()
 for(let i=0;i<4;i++)await key('F8')
 assert.ok(await p.locator('.right').isHidden())
 assert.ok(await p.locator('.left').isVisible())
 await p.getByText('重置布局',{exact:true}).click()
 assert.ok(await p.locator('.right').isVisible())
 await key('g')
 await field.fill('装甲')
 await key('Control+Enter')
 await p.locator('.view-toolbar.placing').waitFor()
 assert.equal(await p.locator('.view-toolbar').evaluate(el=>el.scrollWidth-el.clientWidth),0)
 await shot('place')
 console.log(errors)
 assert.deepEqual(errors,[])
} finally {await browser.close()}
