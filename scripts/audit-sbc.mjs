import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { DOMParser, Document, Element, XMLSerializer } from '@xmldom/xmldom'
import { exportBlueprint, importBlueprint } from '../src/blueprint.ts'

// Adapt xmldom to the small browser DOM surface used by SEDE's XML adapter.
const serializer = new XMLSerializer()
Object.defineProperty(Element.prototype, 'parentElement', {
  configurable: true,
  get() { return this.parentNode?.nodeType === 1 ? this.parentNode : null },
})
Object.defineProperty(Element.prototype, 'outerHTML', {
  configurable: true,
  get() { return serializer.serializeToString(this) },
})
Element.prototype.append = function (...nodes) {
  for (const node of nodes) this.appendChild(typeof node === 'string' ? this.ownerDocument.createTextNode(node) : node)
}
Element.prototype.remove = function () { this.parentNode?.removeChild(this) }
Document.prototype.querySelector = function (selector) {
  return selector === 'parsererror' ? this.getElementsByTagName('parsererror')[0] ?? null : null
}
globalThis.DOMParser = DOMParser
globalThis.XMLSerializer = XMLSerializer
import {decodeProject} from '../src/core/document.ts'
import {readdir,stat} from 'node:fs/promises'
const p=importBlueprint(await readFile('fixtures/rotor-pair-4block/bp.sbc','utf8'))
const j=p.joints[0]
const b=p.grids.flatMap(g=>g.blocks).find(b=>b.id===j.baseBlockId)
p.name='Test Ship'
p.grids[0].name='Hull'
p.grids[0].symmetry={X:-1.5,Y:0,Z:2.5}
Object.assign(b,{name:'Shoulder L',enabled:false,showInTerminal:false,showOnHUD:true,color:[.3,-.4,.1],skin:'Clean_Armor'})
Object.assign(j,{fixed:true,angle:35,displacement:.08})
const out=exportBlueprint(p)
const back=importBlueprint(out)
assert.equal(back.name,p.name)
assert.equal(back.grids[0].name,'Hull')
assert.deepEqual(back.grids[0].symmetry,p.grids[0].symmetry)
const bb=back.grids.flatMap(g=>g.blocks).find(x=>x.id===b.id)
for(const k of ['name','enabled','showInTerminal','showOnHUD','skin','color','min','forward','up'])assert.deepEqual(bb[k],b[k],k)
assert.ok(back.joints[0].fixed&&Math.abs(back.joints[0].angle-35)<1e-6&&back.joints[0].displacement===.08)
console.log('fixture OK',out.match(/<[XYZ]Mirrox[^>]+>/g))
const root=process.argv[2]
if(root){
let failed=0
const rows=[] // Local input is read only. Never write generated XML into the library.
const tags=(s,t)=>[...s.matchAll(new RegExp('<'+t+'>([^<]+)</'+t+'>','g'))].map(m=>m[1])
for(const name of (await readdir(root)).sort()){
 const path=resolve(root,name,'bp.sbc')
 const info=await stat(path).catch(()=>null)
 if(!info||info.size>1500000)continue
 const xml=await readFile(path,'utf8')
 const speeds=s=>tags(s,'TargetVelocity').filter(x=>+x!==0).length
 if(!speeds(xml)&&!/<[XYZ]MirroxPlane [^>]*x="/.test(xml)&&!/CurrentPosition>/.test(xml))continue
 try{
 const a=importBlueprint(xml),s=exportBlueprint(decodeProject(JSON.parse(JSON.stringify(a)))),c=importBlueprint(s)
 if(xml!==s){
 const x=serializer.serializeToString(new DOMParser().parseFromString(xml,'application/xml'))
 let i=0;while(i<x.length&&x[i]===s[i])i++
 console.log('difference at offset',i)
 }
 const renamed=decodeProject(JSON.parse(JSON.stringify(a)))
 renamed.grids[0].name='SEDE_AUDIT'
 const normalized=(data)=>{
   const doc=new DOMParser().parseFromString(data,'application/xml')
   const grid=doc.getElementsByTagName('CubeGrid')[0]
   Array.from(grid.children).find(n=>n.localName==='DisplayName')?.remove()
   return serializer.serializeToString(doc)
 }
 const edited=exportBlueprint(renamed)
 const onlyName=Number(edited.includes('<DisplayName>SEDE_AUDIT</DisplayName>')&&normalized(xml)===normalized(edited))
 const blocks=q=>q.grids.flatMap(g=>g.blocks)
 const after=blocks(c)
 const supplied=blocks(a).filter(b=>!/<CustomName[^>]*>[^<]+</.test(b.nativeXml)&&b.name&&b.type!=='CubeBlock').length
 const diff=blocks(a).filter((b,i)=>['min','forward','up','type','subtype','name','color','skin','enabled','showInTerminal','showOnHUD'].some(k=>JSON.stringify(b[k])!==JSON.stringify(after[i]?.[k]))).length
 rows.push({onlyName,identical:Number(xml===s),supplied,velocityDelta:tags(xml,'Velocity').filter((v,i)=>v!==tags(s,'Velocity')[i]).length,speedFiles:Number(speeds(xml)>speeds(s)),grids:a.grids.length,blocks:after.length,delta:after.length-blocks(a).length,diff,joints:a.joints.length,jdelta:c.joints.length-a.joints.length,planes:a.grids.filter(g=>Object.keys(g.symmetry??{}).length).length,planeDiff:a.grids.filter((g,i)=>JSON.stringify(g.symmetry)!==JSON.stringify(c.grids[i]?.symmetry)).length,speedLoss:speeds(xml)-speeds(s),nameAdd:tags(s,'CustomName').length-tags(xml,'CustomName').length,pistons:tags(xml,'CurrentPosition').length})
 }catch(e){failed++;console.log('failed',e.message.slice(0,80))}
 if(rows.length+failed===Number(process.argv[3]||20))break
}
console.log({failed})
console.log(rows.length,Object.fromEntries(Object.keys(rows[0]).map(k=>[k,rows.reduce((n,r)=>n+r[k],0)])))
assert.equal(failed,0)
assert.ok(rows.every(r=>r.identical&&r.onlyName))
}
