import {chromium} from '../.bench/node_modules/playwright-core/index.mjs'
import {mkdirSync,mkdtempSync,readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
mkdirSync('.bench/tree',{recursive:true})
const dir=mkdtempSync(resolve('.bench/tree/test-'))
process.env.TEMP=process.env.TMP=dir
const browser=await chromium.launch({channel:'msedge'})
try{
 const p=await browser.newPage({viewport:{width:1366,height:768}})
 await p.goto('http://127.0.0.1:5210/')
 await p.waitForFunction(()=>document.querySelector('#asset-library-status').textContent.includes('MWM/DDS'))
 const [d]=await Promise.all([p.waitForEvent('download'),p.click('#save-project')])
 const project=JSON.parse(readFileSync(await d.path(),'utf8'))
 const base=project.components[0]
 for(let i=0;i<400;i++)project.components.push({...base,name:'Assembly-'+i+'-机械支架子组件',id:'test-'+i,parentId:base.id,gridIds:[]})
 await p.setInputFiles('#file-project',{name:'tree.sede.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))})
 await p.waitForFunction(()=>document.querySelectorAll('.tree-row.component').length===401)
 const field=p.locator('#tree-filter')
 const times=[]
 for(const str of ['A','As','Ass','Asse','Assem','Assemb','Assembl','Assembly','Assembly-3','Assembly-39','Assembly-399']){
  const start=performance.now()
  await field.fill(str)
  times.push(Math.round(performance.now()-start))
 }
 console.log('fill ms',times)
 assert.equal(await p.locator('.tree-row:visible').count(),2)
 await p.click('#new-project')
 await p.getByText('开始设计',{exact:true}).click()
 await p.waitForFunction(()=>document.querySelectorAll('.tree-row.component').length===1)
 console.log('filter after new',await field.inputValue())
 assert.equal(await field.inputValue(),'')
}finally{await browser.close()}
