import type {CatalogItem,GridSize} from './types.ts'
import type {NativeAssetReader} from './local-content.ts'
import {thumbnail} from './thumb.ts'
import {searchBlocks} from './catalog-search.ts'
import './buildMenu.css'

type Library={
  forGrid:(item:CatalogItem,size:GridSize)=>CatalogItem|undefined
  favorites:Set<string>;recent:string[];toggleFavorite:(key:string)=>void
  variants:Map<string,string[]>;cycle:(item:CatalogItem)=>void
  groups:Map<string,CatalogItem[]>;byKey:Map<string,CatalogItem>;assets:Map<string,NativeAssetReader>
  allowed:(item:CatalogItem)=>boolean;size:GridSize;active:string;choose:(item:CatalogItem)=>void
  badge:(id:string)=>HTMLElement;toast:(message:string)=>void
}
const key=(b:CatalogItem)=>[b.type,b.subtype,b.size].join('/')
const storage='sede.buildToolbar.1'
const dragType='application/x-sede-build'
function button(text:string,title:string,click:()=>void){
  const b=document.createElement('button')
  b.type='button';b.textContent=text;b.title=title;b.onclick=click
  return b
}
export function installBuildMenu(lib:()=>Library){
  const dialog=document.createElement('dialog')
  dialog.id='build-menu'
  dialog.setAttribute('aria-label','配置建造工具栏')
  dialog.innerHTML=`<header><strong>配置工具栏　/　方块</strong><input type="search" placeholder="搜索名称、型号…" aria-label="搜索建造方块"><select aria-label="方块尺寸"><option value="">跟随网格</option><option value="Large">大网格</option><option value="Small">小网格</option></select><button title="关闭">×</button></header>
    <section><aside></aside><div class="build-items"></div></section>
    <div class="build-detail"></div>
    <footer>Esc 退出 · 方向键浏览 · Enter 选择 · 1–9 分配 · Ctrl+Enter 直接建造 · 可拖放换位 · 双击立即建造 · 右键清空槽位 · 悬停滚轮换变体 · Shift + 滚轮翻页</footer>`
  document.body.append(dialog)
  const search=dialog.querySelector('input')!,size=dialog.querySelector('select')!
  const items=dialog.querySelector<HTMLElement>('.build-items')!,categories=dialog.querySelector('aside')!
  const detail=dialog.querySelector<HTMLElement>('.build-detail')!
  detail.setAttribute('role','status')
  const makeBar=()=>{
    const bar=document.createElement('div')
    bar.className='build-bar'
    bar.title='Alt + 滚轮切换变体 · Shift + 滚轮翻页'
    return bar
  }
  const bar=makeBar(),config=makeBar()
  document.querySelector('.key-strip')!.before(bar)
  dialog.append(config)
  const pages:string[]=Array(81).fill('')
  let page=0,group='全部方块',pending='',signature='',lastMap:Library['byKey']|undefined
  try{
    const obj=JSON.parse(localStorage.getItem(storage)||'null')
    if(Array.isArray(obj?.pages)&&obj.pages.length===81&&obj.pages.every((s:unknown)=>typeof s==='string')){
      pages.splice(0,81,...obj.pages)
      if(Number.isInteger(obj.page)&&obj.page>=0&&obj.page<9)page=obj.page
    }
  }catch{}
  function save(){
    try{localStorage.setItem(storage,JSON.stringify({page,pages}))}catch{lib().toast('无法保存快捷栏，本次会话仍可用')}
    bars(true)
  }
  function show(){
    if(document.querySelector('dialog[open]:not(#terminal),.modal-backdrop,.transform-dock'))return
    pending='';search.value='';dialog.showModal();render();search.focus()
  }
  // Resolve at use time; the stored key survives switching grids and missing counterparts.
  function resolved(id:string,l=lib()){
    const source=l.byKey.get(id)
    const item=source&&l.forGrid(source,l.size)
    return item?key(item):id
  }
  function use(id:string){
    const l=lib(),b=l.byKey.get(id)
    if(!b||!l.allowed(b)||b.size!==l.size){
      if(dialog.open)detail.textContent='此方块与当前网格尺寸或 DLC 设置不匹配'
      else l.toast('槽内方块不可用，请确认尺寸、DLC 或本机 Content')
      return
    }
    dialog.close();l.choose(b)
  }
  function assign(i:number,id:string){
    const b=lib().byKey.get(id)
    if(!b||!lib().allowed(b))return
    pages[page*9+i]=id;pending='';save()
    detail.textContent='已分配到 '+(i+1)+' · '+b.label
    items.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false')
  }
  function activate(i:number){
    if(dialog.open&&pending)return assign(i,pending)
    const id=pages[page*9+i]
    if(id){activeSlot=page*9+i;use(resolved(id))}
    else if(!dialog.open)show()
    else detail.textContent='请先选择方块，再点击空槽'
  }
  function turn(n:number){page=(n+9)%9;save()}
  const queued=new WeakMap<Element,NativeAssetReader>()
  const visibleIcons=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      if(!isIntersecting||!(target instanceof HTMLImageElement)||!items.contains(target))continue
      const reader=queued.get(target)
      if(reader)thumbnail(reader,target)
      visibleIcons.unobserve(target)
    }
  },{root:items,rootMargin:'80px 0px'})
  dialog.addEventListener('close',()=>{if(!dialog.open)visibleIcons.disconnect()})
  function icon(b:CatalogItem,btn:HTMLButtonElement,defer=false){
    const asset=b.icon&&lib().assets.get(b.icon)
    const label=document.createElement('span')
    label.textContent=b.label;btn.append(label)
    if(asset){
      const img=document.createElement('img')
      img.alt='';img.draggable=false;btn.prepend(img)
      if(defer){
        queued.set(img,asset)
        visibleIcons.observe(img)
      }else thumbnail(asset,img)
    }
  }
  const strip=document.createElement('div')
  strip.className='variant-strip'
  strip.hidden=true
  strip.setAttribute('aria-live','polite')
  document.getElementById('viewport')!.after(strip)
  let timer=0,activeSlot=-1
  function family(id:string){
    const l=lib()
    if(l.byKey.get(id)?.size!==l.size)return []
    const list=l.variants.get(id.slice(0,id.lastIndexOf('/')))??[]
    return list.flatMap(k=>{
      const b=l.byKey.get(k+'/'+l.size)
      return b&&l.allowed(b)?[b]:[]
    })
  }
  function hide(){strip.hidden=true;clearTimeout(timer)}
  function preview(list:CatalogItem[],index:number){
    hide()
    const label=document.createElement('strong')
    label.textContent=list[index].label+'   '+(index+1)+' / '+list.length
    strip.replaceChildren(label)
    const start=Math.max(0,Math.min(index-3,list.length-7))
    list.slice(start,start+7).forEach((b,i)=>{
      const tile=button('',b.label,()=>{})
      tile.className='build-slot';tile.tabIndex=-1
      tile.setAttribute('aria-pressed',String(start+i===index))
      icon(b,tile);strip.append(tile)
    })
    strip.hidden=false
  }
  function cycle(id:string,dir:number,slot:number){
    const l=lib(),list=family(id),i=list.findIndex(b=>key(b)===id)
    if(i<0||list.length<2){hide();if(id)l.toast('当前方块没有可用变体');return}
    const next=(i+dir+list.length)%list.length,b=list[next]
    if(slot>=0){pages[slot]=key(b);save()}
    if(!dialog.open){
      if(slot<0||l.active===id){activeSlot=slot;l.cycle(b)}
      preview(list,next)
      timer=window.setTimeout(hide,slot<0?3000:1300)
    }else detail.textContent=b.label+' · '+(next+1)+' / '+list.length
  }
  window.addEventListener('wheel',e=>{
    if(e.ctrlKey||e.metaKey||!(e.target instanceof Element))return
    const row=e.target.closest('.build-bar'),canvas=e.target.id==='viewport'
    if(!row&&!canvas || document.querySelector('.transform-dock,.modal-backdrop,dialog[open]:not(#terminal):not(#build-menu)'))return
    const tile=e.target.closest('.build-slot')
    if(!e.shiftKey&&!tile&&!(canvas&&e.altKey))return
    const delta=e.deltaY||e.deltaX
    if(!delta)return
    e.preventDefault();e.stopImmediatePropagation()
    const dir=Math.sign(delta)
    if(e.shiftKey){hide();turn(page+dir);return}
    if(tile&&row){
      const slot=page*9+Array.from(row.querySelectorAll('.build-slot')).indexOf(tile)
      if(pages[slot])cycle(resolved(pages[slot]),dir,slot)
    }else{
      const id=lib().active
      if(id)cycle(id,dir,activeSlot>=0&&resolved(pages[activeSlot])===id?activeSlot:-1)
    }
  },{capture:true,passive:false})
  window.addEventListener('blur',hide)
  window.addEventListener('keyup',e=>{if(e.key==='Alt')hide()},true)
  window.addEventListener('keydown',e=>{
    if(e.key!=='Alt'){if(!e.altKey)hide();return}
    if(dialog.open||e.repeat||e.ctrlKey||e.target instanceof Element&&e.target.closest('input,textarea,select,[contenteditable=true]'))return
    const id=lib().active,list=family(id),i=list.findIndex(b=>key(b)===id)
    if(i>=0&&list.length>1){e.preventDefault();preview(list,i)}
  },true)
  function bars(force=false){
    const l=lib()
    const ids=pages.slice(page*9,page*9+9).map(id=>resolved(id,l))
    const local=activeSlot-page*9
    const pressed=l.active&&ids[local]===l.active?local:ids.indexOf(l.active)
    const state=JSON.stringify([l.active,l.size,pressed,ids.map(id=>{const b=l.byKey.get(id);return b&&l.allowed(b)})])
    if(!force&&lastMap===l.byKey&&signature===state)return
    signature=state;lastMap=l.byKey
    for(const row of [bar,config]){
      row.replaceChildren()
      if(row===bar)row.append(button('G 方块','配置建造工具栏',show))
      row.append(button('‹','上一栏',()=>turn(page-1)),document.createTextNode((page+1)+'/9'),button('›','下一栏',()=>turn(page+1)))
      ids.forEach((id,i)=>{
        const b=l.byKey.get(id),slot=button('',b?b.label+' · '+b.size+' · '+b.subtype:id||'空槽',()=>activate(i))
        slot.className='build-slot'
        if(id&&family(id).length>1){
          slot.classList.add('has-variants')
          slot.title+=' · 滚轮切换变体'
        }
        slot.setAttribute('aria-pressed',String(!!id&&i===pressed))
        if(b)icon(b,slot)
        if(id&&(!b||!l.allowed(b)||l.size!==b.size)){
          slot.classList.add('unavailable')
          slot.title+=' · '+(!b?'未加载':l.size!==b.size?'当前网格没有对应尺寸':'DLC 未启用')
        }
        slot.setAttribute('aria-label',(i+1)+' '+slot.title)
        const num=document.createElement('b')
        num.textContent=String(i+1);slot.append(num)
        slot.oncontextmenu=e=>{e.preventDefault();pages[page*9+i]='';save()}
        slot.draggable=!!id
        slot.ondragstart=e=>e.dataTransfer?.setData(dragType,'@'+i)
        slot.ondragover=e=>{if(e.dataTransfer?.types.includes(dragType))e.preventDefault()}
        slot.ondrop=e=>{
          e.preventDefault()
          const from=e.dataTransfer?.getData(dragType)
          if(!from)return
          if(/^@[0-8]$/.test(from)){
            const a=page*9+i,c=page*9+Number(from.slice(1))
            ;[pages[a],pages[c]]=[pages[c],pages[a]];save()
          }else assign(i,from)
        }
        row.append(slot)
      })
      row.append(button('0','取消放置',()=>{dialog.close();document.getElementById('cancel-placement')?.click()}))
    }
  }
  function render(refreshGroups=true){
    const l=lib(),grid=size.value||l.size
    size.options[0].text='跟随 · '+(grid==='Large'?'大':'小')
    const groups=new Map(l.groups)
    for(const [label,keys] of [['收藏',Array.from(l.favorites)],['最近',l.recent]] as const){
      groups.set(label,keys.flatMap(id=>l.byKey.get(id)??[]))
    }
    if(!groups.has(group))group='全部方块'
    if(refreshGroups){
      categories.replaceChildren()
      for(const [name,list] of groups){
        const count=list.filter(b=>b.size===grid&&l.allowed(b)).length
        if(!count&&name!=='收藏'&&name!=='最近')continue
        const short=name.replace('原版 · ','')
        const label=short!==name&&groups.has(short)?name:short
        const btn=button(label,name,()=>{group=name;render(false)})
        const total=document.createElement('small')
        total.textContent=String(count)
        total.setAttribute('aria-hidden','true')
        btn.append(total)
        categories.append(btn)
      }
      if(!Array.from(categories.children).some(b=>b.getAttribute('title')===group))group='全部方块'
    }
    for(const btn of categories.children)btn.setAttribute('aria-pressed',String(btn.getAttribute('title')===group))
    const result=searchBlocks((groups.get(group)||[]).filter(b=>b.size===grid&&l.allowed(b)),search.value)
    visibleIcons.disconnect()
    pending='';items.replaceChildren();items.scrollTop=0
    detail.textContent=group+' · '+result.length+' 项'
    if(!result.length){
      const empty=document.createElement('div')
      empty.className='build-empty'
      empty.textContent='未找到匹配方块，请检查分类、尺寸或 DLC 设置。'
      empty.append(button('重置筛选','清除搜索并跟随当前网格',()=>{
        search.value='';size.value='';group='全部方块';render();search.focus()
      }))
      items.append(empty)
    }
    let index=0
    function more(){
      const end=Math.min(index+96,result.length)
      while(index<end){
        const b=result[index++],id=key(b)
        const info=b.label+' · '+b.subtype+' · '+(b.dimensions||[1,1,1]).join('×')
        const btn=button('',info,()=>{
          pending=id
          items.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false')
          btn.setAttribute('aria-pressed','true')
          detail.textContent=info+' · 点击槽位或按数字键分配'
          const favorite=button(l.favorites.has(id)?'★ 取消收藏':'☆ 收藏','切换方块收藏',()=>{
            l.toggleFavorite(id)
            if(group==='收藏')return render()
            favorite.textContent=l.favorites.has(id)?'★ 取消收藏':'☆ 收藏'
            const total=categories.querySelector('button[title="收藏"] small')
            if(total)total.textContent=String([...l.favorites].filter(k=>{
              const saved=l.byKey.get(k)
              return saved&&saved.size===grid&&l.allowed(saved)
            }).length)
          })
          detail.prepend(favorite)
        })
        icon(b,btn,true)
        for(const pack of b.dlcs??[])btn.append(l.badge(pack))
        btn.draggable=true
        btn.ondragstart=e=>e.dataTransfer?.setData(dragType,id)
        btn.ondblclick=()=>use(id)
        btn.onkeydown=e=>{
          if(e.key==='Enter'&&e.ctrlKey){e.preventDefault();use(id)}
        }
        items.append(btn)
      }
    }
    more()
    items.onscroll=()=>{if(items.scrollTop+items.clientHeight>=items.scrollHeight-200)more()}
    if(refreshGroups)bars(true)
  }
  items.onkeydown=e=>{
    if(e.isComposing||e.altKey||e.metaKey||e.ctrlKey||!(e.target instanceof HTMLButtonElement))return
    const buttons=Array.from(items.querySelectorAll<HTMLButtonElement>(':scope > button'))
    const index=buttons.indexOf(e.target)
    if(index<0||!e.key.startsWith('Arrow'))return
    const columns=getComputedStyle(items).gridTemplateColumns.split(' ').length
    const delta:Record<string,number>={ArrowLeft:-1,ArrowRight:1,ArrowUp:-columns,ArrowDown:columns}
    e.preventDefault()
    if(e.key==='ArrowUp'&&index<columns)search.focus()
    else buttons[index+delta[e.key]]?.focus()
  }
  const closeButton=dialog.querySelector<HTMLButtonElement>('button[title="关闭"]')!
  closeButton.onclick=()=>dialog.close()
  const packs=document.getElementById('dlc-open')!
  closeButton.before(packs)
  packs.hidden=false
  size.onchange=()=>render()
  search.oninput=()=>{group='全部方块';render(false);categories.scrollTop=0}
  search.onkeydown=e=>{
    if(e.isComposing||e.repeat)return
    if(e.key==='Escape'){
      e.preventDefault()
      e.stopPropagation()
      dialog.close()
      return
    }
    const first=items.querySelector<HTMLButtonElement>(':scope > button')
    if(!first)return
    if(e.key==='ArrowDown'){e.preventDefault();first.focus()}
    if(e.key!=='Enter')return
    e.preventDefault()
    first.focus()
    first.click()
    if(e.ctrlKey&&pending)use(pending)
  }
  document.addEventListener('sede:library',()=>{if(dialog.open)render();else bars()})
  window.addEventListener('keydown',e=>{
    if(document.querySelector('#dlc-dialog[open]'))return
    if(e.isComposing||e.altKey||e.metaKey||e.shiftKey||e.target instanceof HTMLElement&&e.target.closest('input,textarea,select,[contenteditable=true]'))return
    if(!dialog.open&&document.querySelector('dialog[open]:not(#terminal),.modal-backdrop,.transform-dock'))return
    if(e.code==='KeyG'&&!e.ctrlKey){
      e.preventDefault();e.stopImmediatePropagation()
      if(!e.repeat)dialog.open?dialog.close():show()
    }else if(/^Digit[0-9]$/.test(e.code)){
      const n=Number(e.code.slice(-1))
      e.preventDefault();e.stopImmediatePropagation()
      if(e.repeat)return
      if(n)e.ctrlKey?turn(n-1):activate(n-1)
      else if(!e.ctrlKey){dialog.close();document.getElementById('cancel-placement')?.click()}
    }
  },true)
  bars()
}

