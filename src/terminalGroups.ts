import type { Grid } from './types.ts'
import type { Entry } from './terminal-index.ts'

// Group membership in the editor follows IDs. Only SBC uses cell addresses.
export function readGroups(grid:Grid){
  const map=new Map<string,string[]>()
  if(grid.nativeXml){
    const doc=new DOMParser().parseFromString(grid.nativeXml,'application/xml')
    const ids=new Map<string,string>()
    for(const b of doc.querySelectorAll('CubeGrid > CubeBlocks > *')){
      const min=b.querySelector(':scope > Min')
      const key=['x','y','z'].map(k=>Number(min?.getAttribute(k)??0)).join(',')
      const id=b.querySelector(':scope > EntityId')?.textContent?.trim()
      if(id&&id!=='0')ids.set(key,id)
    }
    for(const g of doc.querySelectorAll('CubeGrid > BlockGroups > *')){
      const name=g.querySelector('Name')?.textContent
      if(!name)continue
      const cells=Array.from(g.querySelectorAll('Blocks > *'),e=>['X','Y','Z'].map(k=>Number(e.querySelector(k)?.textContent??0)).join(','))
      map.set(name,cells.flatMap(k=>ids.get(k)??[]))
    }
  }
  for(const {name,ids} of grid.groupEdits??[]){
    if(ids.length)map.set(name,ids)
    else map.delete(name)
  }
  return map
}
export function groupPanel(pane:HTMLElement,grid:Grid,rows:Entry[],change:(fn:()=>void)=>void,back:()=>void){
  pane.innerHTML=`<div class="term-grid-form"><strong></strong>
    <select aria-label="现有方块组"></select>
    <input placeholder="方块组名称" maxlength="100">
    <input type="search" placeholder="筛选本格功能方块">
    <div><button class="btn quiet">选中匹配</button> <button class="btn quiet">清空选择</button></div>
    <div class="group-members" style="overflow:auto;max-height:32vh"></div>
    <small></small>
    <div><button class="btn quiet">全部启用</button> <button class="btn quiet">全部关闭</button></div>
    <div><button class="btn primary">保存组</button> <button class="btn quiet">删除组</button> <button class="btn quiet">返回</button></div></div>`
  const groups=readGroups(grid)
  const selected=new Set<string>()
  const list=pane.querySelector<HTMLElement>('.group-members')!
  const select=pane.querySelector('select')!
  const [name,search]=pane.querySelectorAll('input')
  const [all,clear,on,off,save,remove,exit]=pane.querySelectorAll('button')
  const status=pane.querySelector('small')!
  pane.querySelector('strong')!.textContent='终端方块组 · '+grid.name
  const members=rows.filter(r=>r.functional&&r.grid===grid)
  function options(active=''){
    select.replaceChildren(new Option('新建方块组',''),...Array.from(groups.keys(),n=>new Option(n,n)))
    select.value=active
  }
  function filtered(){
    const q=search.value.trim().toLowerCase()
    return members.filter(r=>r.tokens.includes(q)||r.block.name.toLowerCase().includes(q))
  }
  function count(){status.textContent='已选 '+selected.size+' 块 · 开关立即生效，保存组写入本物理网格'}
  function draw(){
    const offset=list.scrollTop
    list.replaceChildren()
    for(const {block} of filtered()){
      const row=document.createElement('label'),box=document.createElement('input')
      box.type='checkbox';box.checked=selected.has(block.id)
      box.onchange=()=>{if(box.checked)selected.add(block.id);else selected.delete(block.id);count()}
      row.append(box,block.name+'  ('+block.min.join(',')+')'+(block.enabled===false?' · 关':''))
      list.append(row)
    }
    count();list.scrollTop=offset
  }
  select.onchange=()=>{
    selected.clear();name.value=select.value
    for(const id of groups.get(select.value)??[])selected.add(id)
    search.value='';draw()
  }
  search.oninput=draw
  all.onclick=()=>{filtered().forEach(r=>selected.add(r.block.id));draw()}
  clear.onclick=()=>{selected.clear();draw()}
  function toggle(value:boolean){
    const targets=members.filter(r=>r.switchable&&selected.has(r.block.id))
    if(targets.length)change(()=>targets.forEach(r=>{r.block.enabled=value}))
    draw();status.textContent='已设置 '+targets.length+' 个可开关方块'
  }
  on.onclick=()=>toggle(true);off.onclick=()=>toggle(false)
  function update(key:string,ids:string[]){
    change(()=>{grid.groupEdits=[...(grid.groupEdits??[]).filter(g=>g.name!==key),{name:key,ids}]})
    if(ids.length)groups.set(key,ids)
    else groups.delete(key)
    options(ids.length?key:'');status.textContent=ids.length?'已保存 '+key:'已删除 '+key
  }
  save.onclick=()=>{
    const key=name.value.trim()
    if(!key||!selected.size){status.textContent='请输入名称并选择成员';return}
    if(groups.has(key)&&select.value!==key){status.textContent='名称已存在，请先在上方选择要修改的组';return}
    update(key,[...selected])
  }
  remove.onclick=()=>{
    if(!select.value)return
    update(select.value,[]);selected.clear();name.value='';draw()
  }
  exit.onclick=back
  options();draw()
}

