import type {Project,Block,Vec3} from './types.ts'
type RecordKit={id:string,name:string,category:string,version:string,favorite:boolean,used:number,thumb:string,data:Project}
async function store<T>(action:(s:IDBObjectStore)=>IDBRequest<T>){
  return new Promise<T>((resolve,reject)=>{
    const open=indexedDB.open('sede-kits',1)
    open.onupgradeneeded=()=>open.result.createObjectStore('kits',{keyPath:'id'})
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction('kits','readwrite')
      const request=action(tx.objectStore('kits'))
      tx.oncomplete=()=>resolve(request.result)
      tx.onabort=()=>reject(tx.error)
      db.close()
    }
  })
}
function thumbnail(p:Project,extent:(b:Block)=>Vec3){
  const canvas=document.createElement('canvas')
  canvas.width=168;canvas.height=100
  const ctx=canvas.getContext('2d')!
  const grid=p.grids.reduce((a,b)=>a.blocks.length>b.blocks.length?a:b)
  const shapes=grid.blocks.map(b=>{
    const [x,y,z]=b.min,[w,h,d]=extent(b)
    return {x,y,z,w,h,d,color:b.colorHex??'#84949f'}
  }).sort((a,b)=>a.x+a.y+a.z-b.x-b.y-b.z)
  let l=Infinity,r=-Infinity,t=Infinity,u=-Infinity
  const proj=(x:number,y:number,z:number)=>[x-z,(x+z)*.5-y]
  for(const {x,y,z,w,h,d} of shapes){
    l=Math.min(l,x-z-d);r=Math.max(r,x+w-z)
    t=Math.min(t,(x+z)*.5-y-h);u=Math.max(u,(x+z+w+d)*.5-y)
  }
  const scale=Math.min(158/(r-l),90/(u-t))
  ctx.translate(84-scale*(l+r)/2,50-scale*(t+u)/2);ctx.scale(scale,scale)
  for(const {x,y,z,w,h,d,color} of shapes){
    const v=Array.from({length:8},(_,i)=>proj(x+(i&1?w:0),y+(i&2?h:0),z+(i&4?d:0)))
    for(const [k,face] of [[4,5,7,6],[1,3,7,5],[2,6,7,3]].entries()){
      ctx.beginPath();for(const i of face)ctx.lineTo(v[i][0],v[i][1])
      ctx.fillStyle=color;ctx.fill();ctx.fillStyle=['#0002','#0005','#fff3'][k];ctx.fill()
    }
  }
  return canvas.toDataURL()
}
export async function saveKit(data:Project,category:string,version:string,extent:(b:Block)=>Vec3){
  const entry:RecordKit={id:crypto.randomUUID(),name:data.name,category,version,favorite:false,used:Date.now(),thumb:thumbnail(data,extent),data}
  await store(s=>s.put(entry))
}
export async function library(use:(p:Project,merge:boolean)=>void,notify:(s:string)=>void){
  const rows:RecordKit[]=await store(s=>s.getAll())
  const dialog=document.createElement('dialog')
  dialog.className='kit-shelf'
  dialog.innerHTML='<header><strong>我的零件库</strong><button>关闭</button></header><input placeholder="搜索名称、分类、版本"><select><option>最近使用</option><option>收藏</option></select><section></section>'
  const input=dialog.querySelector('input')!,filter=dialog.querySelector('select')!,list=dialog.querySelector('section')!
  dialog.onclose=()=>dialog.remove()
  dialog.querySelector('button')!.onclick=()=>dialog.close()
  function draw(){
    list.replaceChildren()
    for(const row of rows.sort((a,b)=>b.used-a.used)){
      if(filter.selectedIndex&&!row.favorite||![row.name,row.category,row.version].join(' ').toLowerCase().includes(input.value.trim().toLowerCase()))continue
      const card=document.createElement('article'),img=new Image(),label=document.createElement('strong'),meta=document.createElement('small')
      img.src=row.thumb;img.alt='最大网格占格示意'
      label.textContent=row.name
      meta.textContent=[row.category,row.version,row.data.grids.length+' 网格',row.data.grids.reduce((s,g)=>s+g.blocks.length,0)+' 块'].join(' · ')
      card.append(img,label,meta)
      const button=(text:string,fn:()=>Promise<void>)=>{
        const b=document.createElement('button');b.textContent=text;b.onclick=()=>fn().catch(e=>notify(String(e)));card.append(b);return b
      }
      button(row.favorite?'★':'☆',async()=>{row.favorite=!row.favorite;await store(s=>s.put(row));draw()})
      for(const merge of [true,false])button(merge?'吸附安装':'独立导入',async()=>{
        row.used=Date.now();await store(s=>s.put(row));dialog.close();use(row.data,merge)
      }).disabled=merge&&(row.data.grids.length!==1||!!row.data.joints.length)
      button('删除',async()=>{
        if(!confirm('从零件库删除「'+row.name+'」？'))return
        await store(s=>s.delete(row.id));rows.splice(rows.indexOf(row),1);draw()
      })
      list.append(card)
    }
    if(!list.children.length)list.textContent=rows.length?'没有匹配的零件':'选中组件或方块，点击「存入库」保存第一件零件。'
  }
  input.oninput=filter.onchange=draw
  draw();document.body.append(dialog);dialog.showModal()
}
