import * as THREE from 'three'

export type Part = {
  x: number
  y: number
  z: number
  w: number
  h: number
  d: number
  color?: number
  rx?: number
  ry?: number
  rz?: number
}

export function part(x: number, y: number, z: number, w: number, h: number, d: number, color?: number): Part {
  return { x, y, z, w, h, d, color }
}

export function random(seed: number) {
  let value = seed >>> 0
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0
    return value / 4294967296
  }
}

export class CityArt {
  readonly root = new THREE.Group()
  readonly box = new THREE.BoxGeometry()
  readonly pose = new THREE.Object3D()
  private readonly tint = new THREE.Color()
  private readonly resources = new Set<{ dispose(): void }>()

  constructor(
    scene: THREE.Scene,
    readonly mobile: boolean,
  ) {
    this.root.name = 'Oshiage city'
    scene.add(this.root)
    this.own(this.box)
  }

  own<T extends { dispose(): void }>(resource: T): T {
    this.resources.add(resource)
    return resource
  }

  standard(color: number, roughness = 0.85, metalness = 0) {
    return this.own(new THREE.MeshStandardMaterial({ color, roughness, metalness }))
  }

  add<T extends THREE.Object3D>(object: T, name: string) {
    object.name = name
    this.root.add(object)
    return object
  }

  batch(
    name: string,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    capacity: number,
    cast = false,
  ) {
    const mesh = this.own(new THREE.InstancedMesh(geometry, material, capacity))
    mesh.castShadow = cast && !this.mobile
    mesh.receiveShadow = !this.mobile
    return this.add(mesh, name)
  }

  write(mesh: THREE.InstancedMesh, index: number, p: Part) {
    const { pose, tint } = this
    pose.position.set(p.x, p.y, p.z)
    pose.rotation.set(p.rx ?? 0, p.ry ?? 0, p.rz ?? 0)
    pose.scale.set(p.w, p.h, p.d)
    pose.updateMatrix()
    mesh.setMatrixAt(index, pose.matrix)
    if (p.color !== undefined) mesh.setColorAt(index, tint.setHex(p.color))
  }

  staticParts(
    name: string,
    material: THREE.Material,
    parts: readonly Part[],
    cast = false,
    geometry: THREE.BufferGeometry = this.box,
  ) {
    const mesh = this.batch(name, geometry, material, parts.length, cast)
    parts.forEach((p, index) => this.write(mesh, index, p))
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.computeBoundingSphere()
    return mesh
  }

  paintedStone() {
    const material = this.standard(0xffffff, 0.94)
    material.onBeforeCompile = (shader) => {
      shader.vertexShader = `varying vec3 vCityPosition;\n${shader.vertexShader}`.replace(
        '#include <project_vertex>',
        `vec4 stonePosition = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          stonePosition = instanceMatrix * stonePosition;
        #endif
        vCityPosition = (modelMatrix * stonePosition).xyz;
        #include <project_vertex>`,
      )
      shader.fragmentShader = `varying vec3 vCityPosition;\n${shader.fragmentShader}`.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 grainCell = fract(floor(vCityPosition * 11.0) * 0.1031);
        grainCell += dot(grainCell, grainCell.yzx + 33.33);
        float grain = fract((grainCell.x + grainCell.y) * grainCell.z);
        vec3 mottling = sin(vCityPosition * vec3(1.27, 2.13, 0.73));
        float detail = 1.0 - smoothstep(0.05, 0.25, length(fwidth(vCityPosition)));
        diffuseColor.rgb *= 0.96 + (grain - 0.5) * 0.12 * detail + mottling.x * mottling.z * 0.06;`,
      )
    }
    return material
  }

  dispose() {
    this.root.removeFromParent()
    this.root.clear()
    for (const resource of this.resources) resource.dispose()
    this.resources.clear()
  }
}
