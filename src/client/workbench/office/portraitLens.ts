import * as T from 'three'

// Render the rest of the room behind the selected workstation at reduced
// resolution. The workstation is always rendered with full MSAA, including
// the silhouette of the hair. Cache the background between changes of angle.
export function portraitLens(scene: T.Scene, room: T.Group, stations: T.Group[]) {
  const target = new T.WebGLRenderTarget(2, 2, { samples: 2 })
  const material = new T.ShaderMaterial({
    uniforms: { photo: { value: target.texture }, radius: { value: new T.Vector2() } },
    depthTest: false,
    depthWrite: false,
    vertexShader: `varying vec2 st;
      void main(){ st=uv;gl_Position=vec4(position.xy,0.,1.); }`,
    fragmentShader: `varying vec2 st;
      uniform sampler2D photo;
      uniform vec2 radius;
      void main(){
        vec4 light=vec4(0.);
        float total=0.;
        for(int x=-2;x<=2;x++){
          for(int y=-2;y<=2;y++){
            vec2 o=vec2(float(x),float(y));
            float k=exp(-.39*dot(o,o));
            light+=texture2D(photo,st+o*radius)*k;
            total+=k;
          }
        }
        light/=total;
        gl_FragColor=vec4(light.rgb*1.02+vec3(.023,.012,.008)*light.a,light.a);
        #include <colorspace_fragment>
      }`,
  })
  const panel = new T.Mesh(new T.PlaneGeometry(2, 2), material)
  panel.renderOrder = -10000
  panel.frustumCulled = false
  panel.visible = false
  scene.add(panel)
  let prev = ''
  return {
    render(gl: T.WebGLRenderer, camera: T.Camera, selected: number, width: number, height: number, partner = -1) {
      const key = [selected, partner, width, height, ...camera.matrixWorld.elements].join()
      if (key !== prev) {
        const w = Math.ceil(width * 0.35),
          h = Math.ceil(height * 0.35)
        target.setSize(w, h)
        material.uniforms.radius.value.set(1.68 / w, 1.68 / h)
        panel.visible = false
        room.visible = true
        stations.forEach((g, i) => {
          g.visible = i !== selected && i !== partner && g.position.z <= stations[selected].position.z
        })
        gl.setRenderTarget(target)
        gl.render(scene, camera)
        gl.setRenderTarget(null)
        gl.shadowMap.needsUpdate = true
        prev = key
      }
      room.visible = false
      panel.visible = true
      stations.forEach((g, i) => {
        g.visible = i === selected || i === partner
      })
      gl.render(scene, camera)
    },
    dispose() {
      panel.geometry.dispose()
      material.dispose()
      target.dispose()
    },
  }
}
