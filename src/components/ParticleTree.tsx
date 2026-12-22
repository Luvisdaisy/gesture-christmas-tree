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
import { TREE, createTreeBuffers } from "@/lib/treeGeometry";
import type { GestureBus } from "@/hooks/useHandGestures";

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uIntro;
  uniform float uRotation;
  uniform float uBoost;
  attribute float aLayer;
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
    // 高度决定落位顺序；入场和手势散开共用同一套星云坐标。
    float h = clamp((position.y - (${TREE.BASE_Y})) / ${TREE.HEIGHT}, 0.0, 1.0);
    float delay = h * 1.12 + 0.055 * aPhase;
    float arrival = smoothstep(delay, delay + 1.05, uIntro);
    float scatter = max(uScatter, 1.0 - arrival);
    vec3 target = position;
    bool star = aLayer > 1.5;
    if (star) {
      // 抵消树身自转，让五角星始终正对镜头。
      float c = cos(uRotation), s = sin(uRotation);
      target.xz = mat2(c, s, -s, c) * target.xz;
    }
    vec3 p = mix(target, aChaos, scatter);
    float turn = scatter * (1.0 - scatter) * 3.2;
    p.xz = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * p.xz;
    float wander = mix(star ? 0.008 : (aLayer > 0.5 ? 0.05 : 0.11), 0.6, scatter);
    p.x += sin(uTime * 0.55 + aPhase * 1.7) * wander;
    p.y += cos(uTime * 0.42 + aPhase * 2.3) * wander * 0.8;
    p.z += sin(uTime * 0.48 + aPhase * 2.9) * wander;

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;

    float twinkle = 0.7 + 0.4 * sin(uTime * 2.1 + aPhase * 6.2831);
    float chase = pow(0.5 + 0.5 * cos(h * 24.0 - uTime * 2.2), 8.0);
    float light = star ? 1.0 + 0.65 * exp(-32.0 * pow(abs(uIntro - 2.55), 2.0))
                      : (aLayer > 0.5 ? 0.78 + chase * 1.15 : 0.78);
    vTwinkle = twinkle * mix(light, 0.38, scatter);

    // 散开时祖母绿分量向暖金 lerp（只对绿占优的粒子生效）
    float greenness = clamp((color.g - color.r) * 3.0, 0.0, 1.0);
    vColor = mix(color, GOLD_SHIFT, uScatter * 0.4 * greenness);

    float dist = max(-mv.z, 0.001);
    // 远处的粒子收敛亮度，避免整屏"雾"
    vDepth = 1.0 - smoothstep(16.0, 52.0, dist);

    // 散开时粒子略小，星云更细腻；夹在 1px~15px 防近处巨点吃填充率
    float compensation = aLayer < 0.5 ? uBoost : mix(1.0, uBoost, 0.45);
    float sizeScale = mix(compensation, 0.75, scatter);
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

    float soft = 1.0 - smoothstep(0.06, 0.5, d);
    float core = pow(soft, 3.0);
    float alpha = soft * 0.32 + core * 0.5;

    vec3 col = vColor * (0.55 + 1.05 * core) * vTwinkle;

    // 聚焦卡片时整棵树压暗，做环境降噪
    gl_FragColor = vec4(col * vDepth * uDim, alpha * vDepth * uDim);
    #include <colorspace_fragment>
  }
`;

/** 实时场景和海报共用同一套粒子属性与着色器，材质和动画状态各自独立。 */
export function createTreeGeometry(count: number) {
  const data = createTreeBuffers(count);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(data.positions, 3));
  g.setAttribute("aChaos", new THREE.BufferAttribute(data.chaos, 3));
  g.setAttribute("color", new THREE.BufferAttribute(data.colors, 3));
  g.setAttribute("aLayer", new THREE.BufferAttribute(data.layers, 1));
  g.setAttribute("aSize", new THREE.BufferAttribute(data.sizes, 1));
  g.setAttribute("aPhase", new THREE.BufferAttribute(data.phases, 1));
  g.setDrawRange(0, data.count);
  return g;
}

export function createTreeMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      uIntro: { value: 0 },
      uBoost: { value: 1 },
      uRotation: { value: 0 },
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
  });
}

type ParticleTreeProps = {
  bus: GestureBus;
  /** 实际参与渲染的粒子数（LOD 降级时下调） */
  count: number;
  reduced: boolean;
};

export default function ParticleTree({ bus, count, reduced }: ParticleTreeProps) {
  const groupRef = useRef<THREE.Group>(null);
  const dpr = useThree((s) => s.viewport.dpr);

  // 画质只降不升，首次分配即可覆盖后续所有档位。
  const initialCount = useRef(count).current;
  const geometry = useMemo(() => createTreeGeometry(initialCount), [initialCount]);

  useEffect(() => {
    geometry.setDrawRange(0, Math.min(count, initialCount));
  }, [count, geometry, initialCount]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  // 材质用命令式创建：保证 useFrame 里改的 uniforms 就是 GPU 上那一份对象
  // （<shaderMaterial uniforms={...} /> 会被 R3F 浅拷贝，逐帧改不生效）
  const material = useMemo(createTreeMaterial, []);

  useEffect(() => () => material.dispose(), [material]);

  const uniforms = material.uniforms;

  useFrame((_state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);

    if (!reduced) uniforms.uTime.value += dt;
    uniforms.uIntro.value = reduced ? 4 : Math.min(4, uniforms.uIntro.value + rawDelta);
    uniforms.uRotation.value = bus.sceneRotationY;
    // 低画质保留树冠和灯带，补偿被 drawRange 截掉的枝叶及关闭的泛光。
    uniforms.uBoost.value = count === 20_000 ? 1.86 : count === 30_000 ? 1.24 : 1;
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
