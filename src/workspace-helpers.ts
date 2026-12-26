import {Camera,Matrix4,Mesh,PlaneGeometry,ShaderMaterial,Vector2,Vector3} from 'three'

// Draw behind the scene. An analytic XZ intersection avoids finite edges and
// does not change the depth range used by models or picking.
export function infiniteGrid(){
  const uniforms={parallel:{value:false},invProj:{value:new Matrix4()},eye:{value:new Matrix4()},pitch:{value:2.5},phase:{value:new Vector2()}}
  const mesh=new Mesh(new PlaneGeometry(2,2),new ShaderMaterial({
    depthTest:false,depthWrite:false,uniforms,
    vertexShader:`
      uniform mat4 invProj, eye;
      varying vec3 startRay, along;
      void main(){
        gl_Position=vec4(position.xy,0.,1.);
        vec4 a=invProj*vec4(position.xy,-1.,1.);
        vec4 b=invProj*vec4(position.xy,0.,1.);
        startRay=(eye*vec4(a.xyz/a.w,1.)).xyz;
        along=mat3(eye)*(b.xyz/b.w-a.xyz/a.w);
      }`,
    fragmentShader:`
      varying vec3 startRay, along;
      uniform float pitch;
      uniform bool parallel;
      uniform vec2 phase;
      float lines(vec2 uv){
        vec2 w=max(fwidth(uv),vec2(.000001));
        vec2 d=abs(fract(uv+.5)-.5)/w;
        vec2 a=(1.-smoothstep(vec2(.1),vec2(1.),d))*(1.-smoothstep(vec2(.08),vec2(.32),w));
        return max(a.x,a.y);
      }
      void main(){
        if(abs(along.y)<.000001*length(along)) discard;
        float t=-startRay.y/along.y;
        if(!parallel && t<0.) discard;
        vec2 p=(startRay.xz+t*along.xz-phase)/pitch;
        float level=max(0.,log(max(.00001,max(length(dFdx(p)),length(dFdy(p))))*7.)/log(5.));
        vec2 uv=p/pow(5.,floor(level));
        float a=mix(lines(uv),lines(uv/5.),fract(level));
        float b=mix(lines(uv/5.),lines(uv/25.),fract(level));
        gl_FragColor=vec4(mix(vec3(.00857,.01229,.01444),vec3(.055,.083,.093),max(.35*a,.66*b)),1.);
        #include <colorspace_fragment>
      }`
  }))
  mesh.frustumCulled=false
  mesh.renderOrder=-10000
  mesh.onBeforeRender=(_renderer,_scene,camera:Camera)=>{
    uniforms.parallel.value=camera.projectionMatrix.elements[15]===1
    uniforms.invProj.value.copy(camera.projectionMatrixInverse)
    uniforms.eye.value.copy(camera.matrixWorld)
    uniforms.pitch.value=mesh.scale.x*2.5
    uniforms.phase.value.set(mesh.position.x,mesh.position.z)
  }
  return mesh
}

export type Snap='角点'|'面心'|'块心'
export function datum(point:Vector3,lo:Vector3,hi:Vector3,mode:Snap){
  const mid=lo.clone().lerp(hi,.5)
  if(mode==='块心')return mid
  const out=mid.clone()
  let nearest=Infinity
  for(const axis of ['x','y','z'] as const){
    const end=point[axis]<mid[axis]?lo[axis]:hi[axis]
    const distance=Math.abs(point[axis]-end)
    if(mode==='角点')out[axis]=end
    else if(distance<nearest){
      nearest=distance
      out.copy(mid)
      out[axis]=end
    }
  }
  return out
}
