import {hexToColorMask,colorMaskToHex,type Block} from './types.ts'
type Swatch={name:string,hex:string,skin:string}
export type Palette={name:string,slots:Swatch[]}
export function paintPanel(skins:()=>string[],apply:(mode:string)=>void){
  const pane=document.createElement('section')
  pane.id='paint-panel';pane.hidden=true
  document.querySelector('main.workspace')!.append(pane)
  pane.innerHTML=`<header><strong>涂装工作台</strong><button class="btn quiet" id="paint-close">退出 Esc</button></header>
    <details open><summary>色库</summary>
      <p>SEDE 基础色 · 只读</p><section class="color-bank" id="base-colors"></section>
      <p>我的收藏 · 点击取色</p><section class="color-bank" id="saved-colors"></section>
      <div><button class="btn" id="collect-color">收藏当前色</button><button class="btn" id="forget-color">移除收藏</button></div>
    </details>
    <h4>我的色板</h4><select aria-label="我的色板"></select>
    <div><input placeholder="色板名称" aria-label="色板名称" maxlength="48"><button class="btn" id="rename-palette">改名</button></div>
    <div><button class="btn" title="从当前颜色新建色板" id="single-palette">单色新建</button><button class="btn" id="new-palette">另存色板</button><button class="btn" id="del-palette">删除色板</button></div>
    <section id="swatches"></section>
    <div><button class="btn" id="add-slot">＋ 追加当前色</button><button class="btn" id="remove-slot">− 删除选格</button></div>
    <h4>调色 · HEX</h4><div><input type="color" aria-label="调色板"><input id="paint-hex" maxlength="7" aria-label="颜色代码"></div>
    <section id="channels"></section>
    <div><input id="swatch-name" aria-label="颜色名称" placeholder="颜色名称"><button class="btn primary" id="save-swatch">保存到色槽</button></div>
    <h4>应用内容</h4><div><label><input type="checkbox" checked> 颜色</label><label><input type="checkbox"> 皮肤</label></div>
    <input aria-label="皮肤 ID" list="paint-skins" placeholder="默认皮肤 · 可输入 ID" id="paint-skin"><datalist id="paint-skins"></datalist>
    <p>皮肤写入蓝图，高清原色可预览本机匹配材质。</p>
    <div class="paint-apply"><button class="btn" id="paint-selection">涂选区</button><button class="btn" id="paint-grid">涂当前网格</button></div>
    <p>按住组合键预览范围 · 左键涂色 · Alt + 左键或 Shift + P 吸色<br>Ctrl + 左键 3³ 格 · Shift + 左键 5³ 格<br>Ctrl + Shift + 左键 整个网格<br>[ 和 ] 切换色槽 · 中键旋转视角</p>`
  const get=(id:string)=>pane.querySelector<HTMLInputElement>(id)!
  const list=pane.querySelector('select')!,name=get('[placeholder="色板名称"]'),hex=get('#paint-hex'),picker=get('[type=color]'),skin=get('#paint-skin'),title=get('#swatch-name')
  const [colorOn,skinOn]=pane.querySelectorAll<HTMLInputElement>('[type=checkbox]')
  const key='sede.palettes.v1'
  let palettes:Palette[]=[{name:'基础色板',slots:'929699 24272b f1f1ef c52428 385eab 38754d deb647 d37332 71488c 57a6af 713e2e 747c56 9bbace e6b7a3'.split(' ').map((c,i)=>({hex:'#'+c,name:'色槽 '+(i+1),skin:''}))}]
  // Keep the original colours independent of editable palettes and user storage.
  const defaults=structuredClone(palettes[0].slots)
  const libraryKey='sede.color-library.v1'
  let library:Swatch[]=[]
  try{
    const data=JSON.parse(localStorage.getItem(libraryKey)??'[]')
    if(Array.isArray(data))library=data.filter(c=>typeof c?.name==='string'&&/^#[0-9a-f]{6}$/i.test(c.hex))
  }catch{}
  let index=0,slot=0
  try{
    const data=JSON.parse(localStorage.getItem(key)??'null')
    if(data?.palettes?.[data.index]?.slots?.[data.slot])({palettes,index,slot}=data)
  }catch{}
  type Listener=(p:Readonly<Palette>,removed?:number)=>void
  const listeners=new Set<Listener>()
  const store=(removed?:number)=>{
    localStorage.setItem(key,JSON.stringify({palettes,index,slot}))
    for(const notify of listeners)notify(palettes[index],removed)
  }
  const channels=['R','G','B'].map((label,i)=>{
    const line=document.createElement('div'),input=document.createElement('input'),out=document.createElement('output')
    input.type='range';input.max='255';input.setAttribute('aria-label',label)
    line.append(label,input,out);get('#channels').append(line)
    input.oninput=()=>set(picker.value.slice(0,1+2*i)+Number(input.value).toString(16).padStart(2,'0')+picker.value.slice(3+2*i))
    return {input,out}
  })
  function set(value:string){
    if(!/^#?[0-9a-f]{6}$/i.test(value))return
    picker.value='#'+value.replace('#','');hex.value=picker.value.toUpperCase()
    markSaved()
    channels.forEach(({input,out},i)=>out.value=input.value=String(parseInt(picker.value.slice(1+2*i,3+2*i),16)))
  }
  function draw(){
    list.replaceChildren(...palettes.map((p,i)=>new Option(p.name,String(i))))
    list.selectedIndex=index
    const p=palettes[index],s=p.slots[slot]
    get('#remove-slot').disabled=p.slots.length<=1
    name.value=p.name;title.value=s.name;skin.value=s.skin;set(s.hex)
    get('#swatches').replaceChildren(...p.slots.map((c,i)=>{
      const b=document.createElement('button')
      b.style.background=c.hex;b.title=c.name+' '+c.hex+' '+c.skin;b.setAttribute('aria-label',c.name)
      b.setAttribute('aria-pressed',String(i===slot));b.onclick=()=>{slot=i;draw();store()}
      return b
    }))
  }
  picker.oninput=()=>set(picker.value)
  hex.oninput=()=>set(hex.value)
  hex.onblur=()=>set(picker.value)
  skin.oninput=()=>{skinOn.checked=true}
  list.onchange=()=>{index=list.selectedIndex;draw();store()}
  get('#rename-palette').onclick=()=>{if(name.value.trim()){palettes[index].name=name.value.trim();draw();store()}}
  function markSaved(){
    const i=library.findIndex(c=>c.hex===picker.value)
    get('#forget-color').disabled=i<0
    get('#saved-colors').querySelectorAll('button').forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)))
  }
  function drawBank(){
    for(const [id,items] of [['#base-colors',defaults],['#saved-colors',library]] as const){
      get(id).replaceChildren(...items.map(c=>{
        const button=document.createElement('button')
        button.title=c.name+' '+c.hex
        button.setAttribute('aria-label',button.title)
        button.style.background=c.hex
        button.onclick=()=>{set(c.hex);title.value=c.name;colorOn.checked=true}
        return button
      }))
    }
    get('#saved-colors').hidden=!library.length
    markSaved()
  }
  function saveBank(){
    localStorage.setItem(libraryKey,JSON.stringify(library))
    drawBank()
  }
  get('#collect-color').onclick=()=>{
    const hex=picker.value
    const item={hex,name:title.value.trim()||hex,skin:''}
    const i=library.findIndex(c=>c.hex===hex)
    if(i<0)library.push(item)
    else library[i]=item
    saveBank()
  }
  get('#forget-color').onclick=()=>{
    const i=library.findIndex(c=>c.hex===picker.value)
    if(i>=0&&confirm('移除收藏「'+library[i].name+'」？已有色板不受影响。')){
      library.splice(i,1);saveBank()
    }
  }
  drawBank()
  get('#add-slot').onclick=()=>{
    slot=palettes[index].slots.push({hex:picker.value,name:title.value.trim()||picker.value,skin:skin.value.trim()})-1
    draw();store()
    get('#swatches').lastElementChild?.scrollIntoView({block:'nearest'})
  }
  get('#remove-slot').onclick=()=>{
    const slots=palettes[index].slots
    if(slots.length<2)return
    const removed=slot
    slots.splice(slot,1)
    slot=Math.min(slot,slots.length-1)
    draw();store(removed)
  }
  const save=()=>{palettes[index].slots[slot]={hex:picker.value,name:title.value.trim()||picker.value,skin:skin.value.trim()};draw();store()}
  get('#save-swatch').onclick=save
  get('#single-palette').onclick=()=>{
    const label=name.value.trim()
    const next=label&&label!==palettes[index].name?label:'色板 '+(palettes.length+1)
    slot=0
    index=palettes.push({name:next,slots:[{hex:picker.value,name:title.value.trim()||picker.value,skin:skin.value.trim()}]})-1
    draw();store()
  }
  get('#new-palette').onclick=()=>{
    const copy=structuredClone(palettes[index])
    copy.name=name.value.trim()&&name.value.trim()!==copy.name?name.value.trim():copy.name+' 副本'
    index=palettes.push(copy)-1;save()
  }
  get('#del-palette').onclick=()=>{if(palettes.length>1&&confirm('删除色板「'+palettes[index].name+'」？')){palettes.splice(index,1);index=0;draw();store()}}
  get('#paint-selection').onclick=()=>apply('selection')
  get('#paint-grid').onclick=()=>apply('grid')
  draw()
  return {pane,watchPalette(fn:Listener){listeners.add(fn);fn(palettes[index])},open(){get('#paint-skins').replaceChildren(...skins().map(s=>new Option(s,s)));pane.hidden=false},
    get preview(){return colorOn.checked?picker.value:undefined},
    cycle(step:number){const n=palettes[index].slots.length;slot=(slot+step+n)%n;draw();store()},
    sample(b:Block){set(b.colorHex??colorMaskToHex(b.color??[0,-.8,0]));skin.value=b.skin??'';skinOn.checked=true},
    paint(b:Block){
      if(colorOn.checked){b.colorHex=picker.value;b.color=hexToColorMask(picker.value)}
      if(skinOn.checked)b.skin=skin.value.trim()||undefined
    }}
}
