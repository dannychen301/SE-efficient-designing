import types from './terminal-types.json' with { type: 'json' }

// Vanilla type classification from local CubeBlockType metadata, 2026-12-16.
// Only registered terminal classes enter K, regardless of selection or XML flags.
const switches=new Set(types.enabled)
const terminals=new Set([...types.terminal,...types.enabled])

import type {Block, Grid, Project} from './types.ts'

export const hasTerminal=(block:Block)=>terminals.has(block.type)

export function terminalIndex(project:Project,label:(b:Block,g:Grid)=>string) {
  const links=new Map(project.joints.map(j=>[j.baseBlockId,j]))
  return project.grids.flatMap(grid=>grid.blocks.filter(hasTerminal).map(block=>{
    const joint=links.get(block.id)
    const kind=joint?.kind ?? (/stator/i.test(block.type)?(/hinge/i.test(block.subtype)?'hinge':'rotor'):/pistonbase/i.test(block.type)?'piston':'')
    const alias=({rotor:'转子 rotor',hinge:'铰链 hinge',piston:'活塞 piston',wheel:'悬架 wheel'} as Record<string,string>)[kind]??''
    const functional=true
    const switchable=switches.has(block.type)
    const title=label(block,grid)
    const tokens=[title,grid.name,block.type,block.subtype,alias,block.min.join(',')].join(' ').toLowerCase()
    return {block,grid,joint,kind,title,functional,switchable,tokens}
  }))
}
export type Entry=ReturnType<typeof terminalIndex>[number]
export function filterTerminal(rows:Entry[],query:string,scope:string,gridId:string,hidden:boolean) {
  const words=query.toLowerCase().trim().split(/\s+/)
  return rows.filter(r=>(hidden||r.block.showInTerminal!==false) && (!gridId||r.grid.id===gridId)
    && (scope==='all'||(scope==='functional'?r.functional:scope==='mechanical'?!!r.kind:scope==='drives'?!!(r.joint?.drive||r.joint?.travel):r.kind===scope))
    && words.every(w=>r.tokens.includes(w)||r.block.name.toLowerCase().includes(w)))
}
