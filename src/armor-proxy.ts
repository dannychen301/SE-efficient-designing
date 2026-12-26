import {Vector3,BufferGeometry,Float32BufferAttribute} from 'three'
import {ConvexGeometry} from 'three/addons/geometries/ConvexGeometry.js'

// Approximate outer silhouettes on a half-cell lattice. Each xyz triple uses
// 0 = negative boundary, 1 = centre, 2 = positive boundary. Local front is -Z.
// These are only for display, never occupancy or collision tests.
const hulls:Record<string,string>={
  Slope:'000 002 020 200 202 220',
  Corner:'000 200 202 220',
  CornerInv:'000 002 020 022 202 220 222',
  HalfArmorBlock:'000 001 020 021 200 201 220 221',
  HalfSlopeArmorBlock:'000 001 010 200 201 210',
  Slope2Base:'000 002 020 012 200 202 220 212',
  Slope2Tip:'000 002 010 200 202 210',
  Corner2Base:'000 002 020 200 201 210',
  Corner2Tip:'100 200 202 210',
  InvCorner2Base:'000 002 020 022 100 202 210 220 222',
  InvCorner2Tip:'000 002 020 022 102 110 212 220 222',
  CornerSquare:'000 002 020 200 202',
  CornerSquareInverted:'000 002 020 022 112 200 202 220',
  HalfCorner:'000 002 010 012 200 210',
  HalfSlopeCorner:'102 201 202 212',
  HalfSlopeCornerInverted:'000 002 010 021 022 120 200 202 220 222',
  HalfSlopedCorner:'000 002 012 020 200 210',
  HalfSlopedCornerBase:'000 002 010 012 200 202 210',
  HalfSlopeInverted:'000 002 020 022 200 202 210 212',
  SlopedCorner:'000 002 012 020 200 202 210',
  SlopedCornerBase:'000 002 012 020 121 200 202 220 222',
  SlopedCornerTip:'000 002 012 202',
  RaisedSlopedCorner:'000 002 012 020 200 202 210 212',
  SlopeTransition:'000 002 020 200 202 210',
  SlopeTransitionBase:'000 002 012 020 200 202 220',
  SlopeTransitionTip:'000 002 010 200 201 210',
  SquareSlopedCornerBase:'000 002 012 020 200 202 210 212',
  SquareSlopedCornerTip:'000 002 010 200 202',
  SquareSlopedCornerTipInv:'000 002 010 012 200 202 210',
}

export function armorProxy(subtype:string,unit:number):BufferGeometry|undefined{
  const name=subtype.replace(/^(Large|Small)/,'').replace('Heavy','').replace(/^BlockArmor/,'').replace(/^RoundArmor_/,'Round')
  const mirrored=name.endsWith('Mirrored')
  const shape=name.replace(/Mirrored$/,'')
  const rounded=shape.startsWith('Round')
  const key=shape.replace(/^Round/,'')
  if(!Object.hasOwn(hulls,key))return
  const points=hulls[key].split(' ').map(s=>new Vector3(+s[0]-1,+s[1]-1,(+s[2]-1)*(mirrored?-1:1)))
  if(rounded){
    for(let i=1;i<6;i++){
      const a=i*Math.PI/12,y=2*Math.cos(a)-1,z=2*Math.sin(a)-1
      if(key==='Slope')points.push(new Vector3(-1,y,z),new Vector3(1,y,z))
      if(key==='Corner')points.push(new Vector3(1,y,z),new Vector3(-y,-1,z),new Vector3(-y,z,-1))
      if(key==='CornerInv')points.push(new Vector3(z,-1,-y),new Vector3(z,-y,-1),new Vector3(1,-y,-z))
    }
  }
  // The square variants share the outer corners of their convex siblings,
  // but split the upper surface across the opposite diagonal.
  if(key==='SquareSlopedCornerBase'||key==='SquareSlopedCornerTipInv'){
    const [a,b,c,d,e,f,g]=points
    const vertices:number[]=[]
    function tri(u:Vector3,v:Vector3,w:Vector3){vertices.push(...u.toArray(),...v.toArray(),...w.toArray())}
    tri(a,e,f);tri(a,f,b)
    tri(a,b,c);tri(a,c,d)
    tri(e,g,f);tri(b,f,c)
    if(key==='SquareSlopedCornerBase'){
      tri(a,d,g);tri(a,g,e)
      tri(d,c,points[7]);tri(d,points[7],g)
      // Close the +X and +Z sides at the raised back corner.
      tri(f,g,points[7]);tri(f,points[7],c)
    }else{
      tri(a,d,g);tri(a,g,e)
      tri(d,c,f);tri(d,f,g)
    }
    const geometry=new BufferGeometry()
    geometry.setAttribute('position',new Float32BufferAttribute(vertices,3))
    geometry.computeVertexNormals()
    return geometry.scale(unit*.495,unit*.495,unit*.495)
  }
  return new ConvexGeometry(points).scale(unit*.495,unit*.495,unit*.495)
}
