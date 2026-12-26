import * as T from 'three'

// Paint in display space for the same illustration palette on both rendering paths.
const vertexShader = `
attribute vec3 color;
varying vec3 tint;
void main() {
  vec3 n = mat3(modelMatrix) * normal;
  float light = max(0., dot(n, vec3(-.61, .62, .49)));
  vec4 p = modelViewMatrix * vec4(position,1.);
  vec3 rgb = color * (vec3(.43,.51,.62) + n.y*.105 + vec3(.76,.58,.43)*light);
  float haze = smoothstep(40.,195.,-p.z);
  tint = mix(rgb, vec3(.66,.79,.85), haze*.83);
  gl_Position = projectionMatrix * p;
}`
const fragmentShader = `
varying vec3 tint;
void main() { gl_FragColor = vec4(tint, 1.); }
`

// The CPU path shares every model and camera with WebGL. Rasterize opaque indexed
// triangles with reciprocal depth, including intersections between gantry and ship.
function software(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!
  let depth = new Float32Array(0), vertices = new Float32Array(0)
  let image: ImageData
  const view = new T.Matrix4(), projection = new T.Matrix4()
  return (scene: T.Scene, camera: T.PerspectiveCamera) => {
    const {width:w, height:h} = canvas
    if (!image || image.width!==w || image.height!==h) {
      image = ctx.createImageData(w,h)
      depth = new Float32Array(w*h)
    } else {
      image.data.fill(0); depth.fill(0)
    }
    const pixels = image.data
    for (const mesh of scene.children) {
      if (!(mesh instanceof T.Mesh) || !mesh.visible) continue
      mesh.updateMatrixWorld()
      view.multiplyMatrices(camera.matrixWorldInverse,mesh.matrixWorld)
      const m = projection.multiplyMatrices(camera.projectionMatrix,view).elements, rot = mesh.matrixWorld.elements
      const geometry: T.BufferGeometry = mesh.geometry
      const pos = geometry.attributes.position.array, normals = geometry.attributes.normal.array, color = geometry.attributes.color.array
      const indices = geometry.index!.array
      if (vertices.length < pos.length*2) vertices = new Float32Array(pos.length*2)
      const v = vertices
      for (let i=0; i<pos.length; i+=3) {
        const x = pos[i], y = pos[i+1], z = pos[i+2], j=2*i
        const d = m[3]*x+m[7]*y+m[11]*z+m[15]
        v[j+2] = d>camera.near ? 1/d : 0
        if (d<=camera.near) continue
        v[j] = (1+(m[0]*x+m[4]*y+m[8]*z+m[12])/d)*w/2
        v[j+1] = (1-(m[1]*x+m[5]*y+m[9]*z+m[13])/d)*h/2
        const a=normals[i], b=normals[i+1], c=normals[i+2]
        const nx=rot[0]*a+rot[4]*b+rot[8]*c, ny=rot[1]*a+rot[5]*b+rot[9]*c, nz=rot[2]*a+rot[6]*b+rot[10]*c
        const sun = Math.max(0, -.61*nx + .62*ny + .49*nz)
        const u = Math.max(0,Math.min(1,(d-40)/155)), fog = u*u*(3-2*u)*.83
        v[j+3] = color[i]*(.43+.105*ny+.76*sun)*(1-fog)+168*fog
        v[j+4] = color[i+1]*(.51+.105*ny+.58*sun)*(1-fog)+201*fog
        v[j+5] = color[i+2]*(.62+.105*ny+.43*sun)*(1-fog)+217*fog
      }
      for (let i=0; i<indices.length; i+=3) {
        const a=indices[i]*6, b=indices[i+1]*6, c=indices[i+2]*6
        const da=v[a+2], db=v[b+2], dc=v[c+2]
        if (!da || !db || !dc) continue
        const ax=v[a], ay=v[a+1], bx=v[b], by=v[b+1], cx=v[c], cy=v[c+1]
        const ex=bx-ax, ey=by-ay, fx=cx-ax, fy=cy-ay, det=ex*fy-ey*fx
        if (det >= -.001) continue
        const x0=Math.max(0,Math.ceil(Math.min(ax,bx,cx)-.5)), x1=Math.min(w-1,Math.floor(Math.max(ax,bx,cx)-.5))
        const y0=Math.max(0,Math.ceil(Math.min(ay,by,cy)-.5)), y1=Math.min(h-1,Math.floor(Math.max(ay,by,cy)-.5))
        const du=fy/det, dv=-ey/det
        for (let y=y0; y<=y1; y++) {
          let u=((x0+.5-ax)*fy-(y+.5-ay)*fx)/det, t=((y+.5-ay)*ex-(x0+.5-ax)*ey)/det
          for (let x=x0; x<=x1; x++,u+=du,t+=dv) {
            const s=1-u-t
            if (u<0 || t<0 || s<0) continue
            const z=da*s+db*u+dc*t, p=y*w+x
            if (z<=depth[p]) continue
            depth[p]=z
            pixels[4*p]=v[a+3]*s+v[b+3]*u+v[c+3]*t
            pixels[4*p+1]=v[a+4]*s+v[b+4]*u+v[c+4]*t
            pixels[4*p+2]=v[a+5]*s+v[b+5]*u+v[c+5]*t
            pixels[4*p+3]=255
          }
        }
      }
    }
    ctx.putImageData(image,0,0)
  }
}

export function renderer(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('webgl2',{alpha:true,antialias:true,preserveDrawingBuffer:true})
  const gl = context && new T.WebGLRenderer({canvas,context,alpha:true,antialias:true})
  const cpu = gl ? null : software(canvas)
  const scene = new T.Scene()
  const material = new T.ShaderMaterial({vertexShader,fragmentShader})
  function assembly() {
    const mesh = new T.Mesh(new T.BufferGeometry(),material)
    mesh.visible = false
    scene.add(mesh)
    return mesh
  }
  const rocket = assembly(), site = assembly(), station = assembly()
  return {
    rocket, site, station,
    draw(camera: T.PerspectiveCamera,w: number,h: number,ratio: number) {
      const scale = gl ? ratio : Math.min(1.5,Math.max(ratio,w*h<1200000 ? 1.35 : 1))
      const width = Math.round(w*scale), height = Math.round(h*scale)
      if (canvas.width!==width || canvas.height!==height) {
        if (gl) gl.setSize(width,height,false)
        else {canvas.width=width; canvas.height=height}
      }
      if (gl) gl.render(scene,camera)
      else cpu!(scene,camera)
    }
  }
}
