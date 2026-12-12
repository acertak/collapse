import * as T from 'three'
import { blocks } from '../game/map'
import { MAX_CUTS, unpackImpact } from '../game/impacts'
import type { CityArt } from './city-batch'

// One row per building, sampled by every affected surface, including shadow casters.
// Column zero of each row stores its count. No loop on intact buildings.
export class CutAtlas {
  private width = MAX_CUTS + 1
  private data = new Float32Array(blocks.length * this.width * 4)
  private texture: T.DataTexture
  private depth: T.MeshDepthMaterial
  constructor(art: CityArt) {
    this.texture = art.own(new T.DataTexture(this.data, this.width, blocks.length, T.RGBAFormat, T.FloatType))
    this.texture.needsUpdate = true
    this.depth = art.own(new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, side: T.DoubleSide }))
    this.enable(this.depth, true)
  }
  update(id: number, codes: readonly number[]) {
    const offset = id * this.width * 4
    this.data[offset] = codes.length
    for (let n = 0; n < codes.length; n++) {
      const c = unpackImpact(blocks[id], codes[n])
      this.data.set([c.x, c.y, c.z, c.radius], offset + 4 * (n + 1))
    }
    this.texture.needsUpdate = true
  }
  bind(mesh: T.InstancedMesh, ids: readonly number[]) {
    const attr = new T.InstancedBufferAttribute(new Float32Array(mesh.instanceMatrix.count), 1)
    attr.array.set(ids)
    mesh.geometry.setAttribute('damageRow', attr)
    this.enable(mesh.material as T.Material, false)
    mesh.customDepthMaterial = this.depth
    return attr
  }
  private enable(material: T.Material, depth: boolean) {
    const existing = material.onBeforeCompile.bind(material)
    const key = material.customProgramCacheKey() + '-crater-v1'
    material.customProgramCacheKey = () => key
    material.onBeforeCompile = (shader, renderer) => {
      existing(shader, renderer)
      shader.uniforms.damageCuts = { value: this.texture }
      const varyings = `
        uniform highp sampler2D damageCuts;
        varying vec3 vCutPosition;
        flat varying int vRow;
        flat varying int vCount;
      `
      shader.vertexShader =
        'attribute float damageRow;\n' +
        varyings +
        shader.vertexShader.replace(
          '#include <project_vertex>',
          `
        vRow=int(damageRow+.5);
        vCount=int(texelFetch(damageCuts,ivec2(0,vRow),0).x);
        vCutPosition=(instanceMatrix*vec4(transformed,1.)).xyz;
        #include <project_vertex>
      `,
        )
      const cut = `
        if(vCount>0) {
          float border=9999.;
          for(int n=1;n<=${MAX_CUTS};n++) {
            if(n>vCount)break;
            vec4 cut=texelFetch(damageCuts,ivec2(n,vRow),0);
            vec3 d=vCutPosition-cut.xyz;
            border=min(border,length(d)-cut.w);
          }
          if(border<1.6){
            vec3 g=fract(floor(vCutPosition*4.)*.1031);
            g+=dot(g,g.yzx+33.33);
            float noise=fract((g.x+g.y)*g.z);
            // Chipped aggregate and broken courses around an uneven lip.
            vec3 q=floor(vCutPosition*vec3(2.,2.75,2.));
            vec3 s=fract(q*.1473);
            s+=dot(s,s.zyx+21.17);
            float grout=fract((s.x+s.y)*s.z);
            float chip=sin(dot(vCutPosition,vec3(4.1,2.8,2.4)))+
                       .62*sin(dot(vCutPosition,vec3(-3.4,5.25,4.8)));
            float edge=border+.23*chip+(noise-.5)*.35+(grout-.5)*.46;
            if(edge<0.)discard;
            ${
              depth
                ? ''
                : `
              vec3 burnt=mix(vec3(.024,.017,.014),vec3(.132,.095,.074),noise);
              diffuseColor.rgb=mix(burnt,diffuseColor.rgb,smoothstep(.05,1.3,edge));
              if(edge<.18)diffuseColor.rgb=mix(vec3(.11,.09,.06),vec3(.38,.31,.24),noise);
            `
            }
          }
        }
      `
      shader.fragmentShader =
        varyings +
        shader.fragmentShader.replace(
          '#include <alphatest_fragment>',
          cut + '\n#include <alphatest_fragment>',
        )
    }
  }
}
