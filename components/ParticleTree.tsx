"use client";

/**
 * ParticleTree.tsx
 * ------------------------------------------------------------------
 * 45,000 粒子的圆锥圣诞树。
 *
 * 性能设计：
 * - 单个 THREE.Points + BufferGeometry（不是 InstancedMesh）
 * - 树形 / 星云两套坐标都放在 attribute 里，聚散插值在顶点着色器完成
 *   `pos = mix(position, aChaos, uScatter)`
 * - uScatter 由 SceneMotion 按 τ=0.18s 阻尼后写入 bus，本组件只负责
 *   把标量同步给 uniform —— 绝不重建 BufferAttribute
 * - LOD 降级只改 drawRange，不重建几何体，不会造成卡顿尖峰
 * - 旋转来自 bus.sceneRotationY（掌心扇动 → 惯性积分），读 ref 不触发渲染
 */

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { PARTICLE_COUNT, createTreeBuffers } from "@/lib/treeGeometry";
import type { GestureBus } from "@/hooks/useHandGestures";

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uScatter;
  uniform float uSize;
  uniform float uPixelRatio;

  attribute float aSize;
  attribute float aPhase;
  attribute vec3 aChaos;
  attribute vec3 color;

  varying vec3 vColor;
  varying float vTwinkle;
  varying float vDepth;

  const vec3 GOLD_SHIFT = vec3(1.30, 0.92, 0.30);

  void main() {
    // 树形 ↔ 星云：全部在 GPU 侧 mix，CPU 每帧只更新一个标量
    vec3 p = mix(position, aChaos, uScatter);

    // 轻微呼吸漂移：树形态小、散开形态大，像被吹散的星尘
    float wander = mix(0.12, 0.6, uScatter);
    p.x += sin(uTime * 0.55 + aPhase * 1.7) * wander;
    p.y += cos(uTime * 0.42 + aPhase * 2.3) * wander * 0.8;
    p.z += sin(uTime * 0.48 + aPhase * 2.9) * wander;

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;

    float twinkle = 0.7 + 0.4 * sin(uTime * 2.1 + aPhase * 6.2831);
    vTwinkle = twinkle;

    // 散开时祖母绿分量向暖金 lerp（只对绿占优的粒子生效）
    float greenness = clamp((color.g - color.r) * 3.0, 0.0, 1.0);
    vColor = mix(color, GOLD_SHIFT, uScatter * 0.4 * greenness);

    float dist = max(-mv.z, 0.001);
    // 远处的粒子收敛亮度，避免整屏"雾"
    vDepth = smoothstep(52.0, 16.0, dist);

    // 散开时粒子略小，星云更细腻；夹在 1px~15px 防近处巨点吃填充率
    float sizeScale = 1.0 - 0.25 * uScatter;
    gl_PointSize = clamp(uSize * aSize * sizeScale * uPixelRatio / dist, 1.0, 15.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uDim;

  varying vec3 vColor;
  varying float vTwinkle;
  varying float vDepth;

  void main() {
    // gl_PointCoord 中心为 (0.5,0.5)：做圆形软边，避免方块点精灵
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;

    float soft = smoothstep(0.5, 0.06, d);
    float core = pow(soft, 3.0);
    float alpha = soft * 0.32 + core * 0.5;

    vec3 col = vColor * (0.55 + 1.05 * core) * vTwinkle;

    // 聚焦卡片时整棵树压暗，做环境降噪
    gl_FragColor = vec4(col * vDepth * uDim, alpha * vDepth * uDim);
    #include <colorspace_fragment>
  }
`;

type ParticleTreeProps = {
  bus: GestureBus;
  /** 实际参与渲染的粒子数（LOD 降级时下调） */
  count: number;
};

export default function ParticleTree({ bus, count }: ParticleTreeProps) {
  const groupRef = useRef<THREE.Group>(null);
  const dpr = useThree((s) => s.viewport.dpr);

  const data = useMemo(() => createTreeBuffers(PARTICLE_COUNT), []);

  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(data.positions, 3));
    g.setAttribute("aChaos", new THREE.BufferAttribute(data.chaos, 3));
    g.setAttribute("color", new THREE.BufferAttribute(data.colors, 3));
    g.setAttribute("aSize", new THREE.BufferAttribute(data.sizes, 1));
    g.setAttribute("aPhase", new THREE.BufferAttribute(data.phases, 1));
    g.setDrawRange(0, PARTICLE_COUNT);
    return g;
  }, [data]);

  useEffect(() => {
    geometry.setDrawRange(0, Math.min(count, PARTICLE_COUNT));
  }, [count, geometry]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  // 材质用命令式创建：保证 useFrame 里改的 uniforms 就是 GPU 上那一份对象
  // （<shaderMaterial uniforms={...} /> 会被 R3F 浅拷贝，逐帧改不生效）
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: {
          uTime: { value: 0 },
          uScatter: { value: 1 }, // 与 bus.scatterT 初值一致 → 入场从星尘聚合
          uDim: { value: 1 },
          uSize: { value: 42 },
          uPixelRatio: { value: 1 },
        },
        transparent: true,
        depthWrite: false,
        depthTest: true,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    [],
  );

  useEffect(() => () => material.dispose(), [material]);

  const uniforms = material.uniforms;

  useFrame((_state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);

    uniforms.uTime.value += dt;
    uniforms.uPixelRatio.value = dpr;
    // 散开程度 / 亮度乘子都由 SceneMotion 阻尼好后写进 bus，这里只同步
    uniforms.uScatter.value = bus.scatterT;
    uniforms.uDim.value = bus.uDim;

    const group = groupRef.current;
    if (group) group.rotation.y = bus.sceneRotationY;
  });

  return (
    <group ref={groupRef} position={[0, 0, 0]}>
      <points geometry={geometry} material={material} frustumCulled={false} />
    </group>
  );
}
