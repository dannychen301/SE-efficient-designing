import {Box3,Matrix4,Vector3} from 'three'
import type {CatalogItem,Project,Vec3} from './types.ts'

export function readSpecs(d:Element){
  const field=(key:string)=>d.querySelector(':scope > '+key)?.textContent?.trim()
  const num=(key:string)=>Number(field(key))||0
  const parts=Array.from(d.querySelectorAll(':scope > Components > Component'),e=>({
    name:e.getAttribute('Subtype')||'', count:Number(e.getAttribute('Count'))
  }))
  const ion=field('ThrusterType')==='Ion'
  return {parts,kg:null as number|null,ion,forceN:ion?num('ForceMagnitude')*(field('EffectivenessAtMinInfluence')==null?1:num('EffectivenessAtMinInfluence')):0,
    outputMW:num('MaxPowerOutput'),storedMWh:num('MaxStoredPower'),
    inputMW:num('RequiredPowerInput')||num('OperationalPowerConsumption')||num('PowerConsumption'),
    peakMW:ion?num('MaxPowerConsumption'):0,idleMW:ion?num('MinPowerConsumption'):0,
    damageScale:num('FlameDamageLengthScale'),lengthScale:num('FlameLengthScale'),
    nozzles:[] as {offset:Vec3,radius:number}[]}
}
export function finishSpecs(s:ReturnType<typeof readSpecs>,mass:Map<string,number>){
  if(s.parts.length&&s.parts.every(p=>mass.has(p.name)&&p.count>0))
    s.kg=s.parts.reduce((n,p)=>n+mass.get(p.name)!*p.count,0)
  s.parts=[]
}

export type Zone={source:string,start:Vec3,end:Vec3,radius:number,rangeCells:number,hits:string[],fallback:boolean}
const axes=['+X','-X','+Y','-Y','+Z','-Z']
export function spaceReport(p:Project,defs:Map<string,CatalogItem>,gridMatrix:(id:string)=>Matrix4,ref:string,speed:number,local:(id:string)=>Matrix4){
  const force=axes.map(()=>0),power=axes.map(()=>0)
  const zones:Zone[]=[], boxes:{id:string,inv:Matrix4,half:Vector3,bounds:Box3}[]=[]
  let kg=0,unknownMass=0,battery=0,capacity=0,reactor=0,solar=0,aux=0,idle=0,peak=0
  let gyro=0,control=0,ions=0,other=0,subgrid=0,missing=0,disabled=0
  const reference=gridMatrix(ref).clone().invert()
  const warnings:string[]=[]
  for(const g of p.grids){
    const unit=g.size==='Small'?.5:2.5
    const world=gridMatrix(g.id)
    for(const b of g.blocks){
      const def=defs.get([b.type,b.subtype,g.size].join('/')),s=def?.spec
      const half=new Vector3(...(b.dimensions??def?.dimensions??[1,1,1])).multiplyScalar(unit/2)
      const m=world.clone().multiply(local(b.id))
      const bounds=new Box3(half.clone().negate(),half.clone()).applyMatrix4(m)
      boxes.push({id:b.id,inv:m.clone().invert(),half,bounds})
      if(s?.kg==null)unknownMass++
      else kg+=s.kg
      if(b.enabled===false){disabled++;continue}
      if(!s)missing++
      if(b.type==='Gyro')gyro++
      if(['Cockpit','RemoteControl'].includes(b.type))control++
      if(!s)continue
      if(b.type==='BatteryBlock'){
        if(!['1','Recharge'].includes(b.settings?.ChargeMode??b.nativeXml?.match(/<ChargeMode>([^<]+)</)?.[1]??'')){
          battery+=s.outputMW;capacity+=s.storedMWh
        }
      }else if(b.type==='Reactor')reactor+=s.outputMW
      else if(b.type==='SolarPanel')solar+=s.outputMW
      else if(b.type!=='Thrust')aux+=s.inputMW
      if(b.type!=='Thrust')continue
      if(!s.ion){other++;continue}
      ions++
      const exhaust=new Vector3(0,0,-1).transformDirection(m)
      const thrust=exhaust.clone().negate().transformDirection(reference)
      const axis=thrust.toArray().findIndex(n=>Math.abs(n)>.99999)
      idle+=s.idleMW;peak+=s.peakMW
      if(g.id!==ref||axis<0)subgrid++
      else{
        const i=axis*2+Number(thrust.getComponent(axis)<0)
        force[i]+=s.forceN;power[i]+=s.peakMW-s.idleMW
      }
      // Standard ion clearance from SE wiki, measured outwards from the exhaust face.
      const cells=({14400:2,172800:4,345600:3,4320000:5} as Record<number,number>)[s.forceN]
      const ports=s.nozzles.length?s.nozzles:[{offset:[0,0,-half.z] as Vec3,radius:Math.min(half.x,half.y)}]
      for(const port of ports){
        const a=new Vector3(...port.offset).add(new Vector3(...(def?.modelOffset??[0,0,0])))
        a.z=-half.z
        a.applyMatrix4(m)
        const range=cells??Math.max(1,Math.ceil(port.radius*10*s.lengthScale*s.damageScale/unit))
        const end=a.clone().addScaledVector(exhaust,range*unit)
        zones.push({source:b.id,start:a.toArray(),end:end.toArray(),rangeCells:range,
          radius:Math.max(.01,port.radius*(s.damageScale||1)),hits:[],fallback:!cells||!s.nozzles.length})
      }
    }
  }
  // Broad phase followed by segment against expanded oriented cell bounds.
  const start=new Vector3(),end=new Vector3(),delta=new Vector3()
  for(const z of zones){
    const broad=new Box3().setFromPoints([new Vector3(...z.start),new Vector3(...z.end)]).expandByScalar(z.radius)
    for(const b of boxes){
      if(b.id===z.source||!b.bounds.intersectsBox(broad))continue
      start.fromArray(z.start).applyMatrix4(b.inv)
      end.fromArray(z.end).applyMatrix4(b.inv)
      delta.subVectors(end,start)
      let lo=0,hi=1
      for(let k=0;k<3;k++){
        const d=delta.getComponent(k),x=start.getComponent(k)
        const h=b.half.getComponent(k)+(Math.abs(d)<1e-7?z.radius:0)-1e-6
        if(Math.abs(d)<1e-7){if(Math.abs(x)>h){hi=-1;break}}
        else{
          const a=(-h-x)/d,c=(h-x)/d
          lo=Math.max(lo,Math.min(a,c));hi=Math.min(hi,Math.max(a,c))
        }
      }
      if(lo<hi)z.hits.push(b.id)
    }
  }
  const supply=battery+reactor,load=aux+peak
  const directions=axes.map((axis,i)=>{
    const acceleration=kg&&!unknownMass?force[i]/kg:null
    const brake=kg&&!unknownMass?force[i^1]/kg:null
    return {axis,forceN:force[i],acceleration,stopMeters:brake?speed*speed/(2*brake):null,
      demandMW:aux+idle+power[i],marginMW:supply-aux-idle-power[i]}
  })
  if(missing)warnings.push(missing+' 块缺少定义，请检查本机 Content')
  if(unknownMass)warnings.push(unknownMass+' 块质量未知，暂停计算加速度和制动距离')
  if(p.grids.length>1)warnings.push('多网格合计质量与电力，未区分断开的装配体')
  if(!control)warnings.push('未识别可用驾驶舱或遥控器')
  if(!gyro)warnings.push('未识别可用陀螺仪')
  if(!supply)warnings.push('无可用电池或反应堆额定输出')
  if(force.includes(0))warnings.push('缺少推力方向 '+axes.filter((_,i)=>!force[i]).join('、'))
  if(subgrid)warnings.push(subgrid+' 台非基准网格离子推未计入六向推力')
  if(other)warnings.push(other+' 台其他推进器未纳入分析')
  if(load>supply)warnings.push('全开压力测试超出额定输出')
  if(zones.some(z=>z.fallback))warnings.push('部分喷口使用估算范围')
  if(zones.some(z=>z.hits.length))warnings.push('尾焰净空内发现方块，请复核')
  return {environment:'vacuum, zero g',units:'mass kg, power MW, capacity MWh, speed m/s, acceleration m/s², zone positions in workspace metres',
    assumptions:'Dry full build, batteries full, fuel available. Nominal loads only. No network simulation. Clearance hits use occupied boxes, not damage simulation.',
    referenceGrid:ref,speed,kg,unknownMass,missing,disabled,gyro,control,ions,subgrid,other,
    battery,reactor,solar,capacity,aux,idle,peak,load,supply,minutes:load>0&&battery>=load?60*capacity/load:null,
    directions,warnings,zones}
}
