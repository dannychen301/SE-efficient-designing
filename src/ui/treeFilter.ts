export function installTreeFilter(render:()=>void){
  const input=document.createElement('input')
  input.type='search'
  input.id='tree-filter'
  input.placeholder='查找组件、网格或关节'
  input.setAttribute('aria-label',input.placeholder)
  const count=document.createElement('output')
  count.setAttribute('aria-label','匹配数')
  document.querySelector('#add-component')!.before(input,count)
  let refilter:(()=>void)|undefined
  input.oninput=()=>{
    if(input.value.trim()&&refilter)refilter()
    else render()
    document.getElementById('tree')!.scrollTop=0
  }
  input.onkeydown=e=>{
    if(e.isComposing)return
    if(e.key==='Escape'){
      e.stopPropagation()
      e.preventDefault()
      if(input.value){input.value='';render()}else input.blur()
    }else if(e.key==='Enter'){
      e.preventDefault()
      document.querySelector<HTMLElement>('#tree .tree-match')?.click()
    }
  }
  function reset(){
    input.value=''
    count.textContent=''
    refilter=undefined
  }
  function start(){
    const active=!!input.value.trim()
    const rows:{row:HTMLElement,depth:number,name:string,caption?:HTMLElement}[]=[]
    function apply(){
      const query=input.value.trim().toLowerCase()
      const ancestors:HTMLElement[]=[]
      const visible=new Set<HTMLElement>()
      let hits=0
      for(const {row,depth,name,caption} of rows){
        ancestors.length=depth
        const match=name.includes(query)
        row.classList.toggle('tree-match',match)
        if(caption&&caption.hidden===match)caption.hidden=!match
        if(match){
          visible.add(row)
          ancestors.forEach(parent=>visible.add(parent))
          hits++
        }
        ancestors[depth]=row
      }
      for(const {row} of rows){
        const hide=!visible.has(row)
        if(row.hidden!==hide)row.hidden=hide
      }
      count.textContent=hits?String(hits):'无匹配'
    }
    return {
      active,
      add(row:HTMLElement,depth:number,name:string,caption?:HTMLElement){
        if(active)rows.push({row,depth,name:name.toLowerCase(),caption})
      },
      finish(){
        refilter=active?apply:undefined
        if(active)apply()
        else count.textContent=''
      }
    }
  }
  return {start,reset}
}
