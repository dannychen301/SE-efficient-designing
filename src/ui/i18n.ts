import messages from './en.json'

const key = 'sede.language'
const dictionary = new Map(Object.entries(messages))
const originals = new WeakMap<Node, Map<string, [string, string]>>()
const attributes = ['title','aria-label','placeholder','alt']
let usedEnglish=false
const button = document.querySelector<HTMLButtonElement>('#language')!
let english = false
try { english = localStorage.getItem(key) === 'en' } catch { /* private storage */ }

export function translate(source:string) {
  if (!/[一-龥]/.test(source)) return source
  const exact=dictionary.get(source.trim())
  if(exact) return source.replace(source.trim(),()=>exact)
  return source.replace(/[一-龥]+/g, word => dictionary.get(word) ?? word)
    .replace(/。/g,'. ').replace(/，|、/g,', ').replace(/；/g,'. ')
    .replace(/：/g,': ').replace(/？/g,'?').replace(/（/g,' (').replace(/）/g,')')
}

// Remember both sides so a later renderer update supersedes the previous source.
// Never assign input values, project fields, or markup.
function update(node:Node, field:string, current:string) {
  const cache = originals.get(node)
  const previous = cache?.get(field)
  const source = previous?.[1] === current ? previous[0] : current
  const next = english ? translate(source) : source
  if (next === current) {
    if(!english || previous?.[1] !== current) cache?.delete(field)
    return
  }
  if(english){
    if (!cache) originals.set(node,new Map())
    originals.get(node)!.set(field,[source,next])
  } else cache?.delete(field)
  if (field) (node as Element).setAttribute(field,next)
  else {
    const option=node.parentElement
    if(option instanceof HTMLOptionElement && !option.hasAttribute('value')) option.value=option.text
    node.nodeValue=next
  }
}

function visit(node:Node) {
  if(node.nodeType===Node.TEXT_NODE) update(node,'',node.nodeValue!)
  if(node instanceof Element) {
    if(node.matches('style,script,textarea,[translate=no]')) return
    if(node.matches('input[data-block-label]')) update(node,'value',node.getAttribute('value') ?? '')
    for(const attr of attributes) {
      const value=node.getAttribute(attr)
      if(value) update(node,attr,value)
    }
    node.childNodes.forEach(visit)
  }
}

function refresh() {
  usedEnglish ||= english
  document.documentElement.lang=english?'en':'zh-CN'
  button.textContent=english?'中文':'English'
  visit(document.body)
  window.dispatchEvent(new Event('sede-language'))
}
export function registerLabels(local:Record<string,string>, en:Record<string,string>) {
  for(const [id,label] of Object.entries(local)) {
    if(id.startsWith('DisplayName_') && en[id]) {
      const clean=label.replace(/-[a-z]{2,12}-(?=\s|$)/ig,'')
      if(!dictionary.has(clean)) dictionary.set(clean,en[id])
    }
  }
  if(english) refresh()
}
button.onclick=()=>{
  english=!english
  try { localStorage.setItem(key,english?'en':'zh-CN') } catch { /* session only */ }
  refresh()
}
refresh()
new MutationObserver(records=>{
  if(!usedEnglish) return
  for(const record of records) {
    if(record.type==='childList') record.addedNodes.forEach(visit)
    else if(record.attributeName){
      const name=record.attributeName
      const value=(record.target as Element).getAttribute(name)
      if(value) update(record.target,name,value)
    } else visit(record.target)
  }
}).observe(document.body,{childList:true,subtree:true,characterData:true,attributeFilter:attributes})
