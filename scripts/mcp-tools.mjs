import {z} from 'zod'
export const tools=new Map()
const id=z.string().min(1),page={offset:z.number().int().nonnegative().default(0),limit:z.number().int().min(1).max(100).default(30)}
function tool(name,description,inputSchema,readOnlyHint=true){
  tools.set(name,{description,inputSchema,readOnlyHint,schema:z.object(inputSchema).strict()})
}
tool('sede_space_report','Vacuum zero-g snapshot. Reference grid ion thrust (N), dry kg, nominal MW/MWh, braking at speed m/s, plume clearance candidates by block ID. Assumes full batteries, fuel and power. Excludes cargo, conveyors and other engines.',{speed:z.number().min(0).max(1000).default(100)})
tool('sede_project','Current editor, grids and selection',page)
tool('sede_blocks','Search placed blocks by name or subtype',{gridId:id.optional(),query:z.string().default(''),...page})
tool('sede_joints','Mechanical links, limits and displacement range',page)
tool('sede_audit','Check mount connectivity',{})
tool('sede_edit_block','Rename or paint one block',{blockId:id,name:z.string().trim().min(1).max(100).optional(),color:z.string().regex(/^#[0-9a-f]{6}$/i).optional()},false)
tool('sede_move_joint','Set angle in degrees (piston mm) or rotor displacement in metres within limits',{jointId:id,angle:z.number().finite().optional(),displacement:z.number().finite().optional()},false)
const dir=z.enum(['Forward','Backward','Left','Right','Up','Down'])
tool('sede_place','Place basic armor or standard rotor at minimum grid cell. Rotor creates head automatically.',{gridId:id,part:z.enum(['armor','rotor']),min:z.tuple(Array(3).fill(z.number().int().min(-100000).max(100000))),forward:dir.default('Forward'),up:dir.default('Up')},false)

tool('sede_catalog','Search installed block definitions. Use exact type and subtype for attach.',{query:z.string().default(''),size:z.enum(['Large','Small']).optional(),...page})
tool('sede_attach','Attach to target block. direction is grid-relative, contact is new part local face. spin is quarter turns. Preview by default, set apply true to commit.',{blockId:id,type:id,subtype:z.string(),direction:dir,contact:dir.optional(),spin:z.number().int().min(0).max(3).default(0),cell:z.tuple([z.number().int(),z.number().int(),z.number().int()]).optional(),apply:z.boolean().default(false)},false)
tool('sede_collisions','Current editor collision estimates, excluding linked base/head pairs',page)
tool('sede_fit','Frame the entire design in the current viewport before taking a snapshot. Optional view and projection.',{view:z.enum(['front','back','left','right','top','bottom','iso','rearIso','profile']).optional(),parallel:z.boolean().optional()},false)
tool('sede_snapshot','Capture current 3D canvas without editor panels. clean hides grid and axes.',{clean:z.boolean().default(false)})
tool('sede_export','Export new SBC file in project mcp-exports after checking reimport counts, or a validated SEDE project.',{format:z.enum(['sbc','project']).default('sbc')},false)
tool('sede_build_batch','Validate up to 2048 fixed blocks in one grid, then apply as one undoable operation only with apply=true. Use exact catalog type/subtype, min grid cells, orthogonal forward/up. Requires connected mounts.',{gridId:id,apply:z.boolean().default(false),blocks:z.array(z.object({type:id,subtype:z.string(),color:z.string().regex(/^#[0-9a-f]{6}$/i).optional(),min:z.tuple([0,1,2].map(()=>z.number().int().min(-100000).max(100000))),forward:dir.default('Forward'),up:dir.default('Up')})).min(1).max(2048)},false)
