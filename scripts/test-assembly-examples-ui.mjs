import {pathToFileURL} from 'node:url'
import {readFileSync} from 'node:fs'
const {chromium}=await import(pathToFileURL(process.env.SEDE_PLAYWRIGHT||'.bench/node_modules/playwright-core/index.mjs').href)
import {createServer} from 'vite'
import assert from 'node:assert/strict'
process.env.TMP=process.env.TEMP=process.cwd()+'/.bench'
const server=await createServer({server:{host:'127.0.0.1',port:5266,strictPort:true,hmr:false},cacheDir:'node_modules/.vite-sample'})
await server.listen()
const browser=await chromium.launch({channel:'msedge',args:['--enable-unsafe-swiftshader']})
try{
const p=await browser.newPage({viewport:{width:1600,height:950}})
p.setDefaultTimeout(4500)
p.on('pageerror',e=>console.log(e.message))
await p.goto('http://127.0.0.1:5266')
async function saved(){
 const download=p.waitForEvent('download')
 await p.click('#save-project')
 return JSON.parse(readFileSync(await (await download).path(),'utf8'))
}
for(const name of ['01-rail','02-ring','03-stop']){
 await p.setInputFiles('#file-project','examples/assembly/'+name+'.sede.json')
 await p.waitForTimeout(900)
 const before=await saved()
 await p.locator('.assembly-name').filter({hasText:'模块 A'}).first().click()
 await p.getByText('同步结构',{exact:true}).click()
 if(name==='03-stop'){
  assert.match(await p.locator('#toast').textContent(),/10,2,0/)
 }else{
  await p.getByText('同步',{exact:true}).click()
  await p.waitForTimeout(350)
  const after=await saved()
  assert.equal(after.definitions[0].revision,2)
  assert.equal(after.grids[0].blocks.length,before.grids[0].blocks.length+3)
  await p.keyboard.press('Control+z')
 }
 const restored=await saved()
 assert.equal(restored.definitions[0].revision,1)
 assert.deepEqual(restored.components,before.components)
 assert.deepEqual(restored.grids[0].blocks.map(b=>b.id),before.grids[0].blocks.map(b=>b.id))
 console.log(name,'UI passed')
}
}finally{await browser.close();await server.close()}
