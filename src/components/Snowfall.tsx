import { useMemo } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { mulberry32 } from "@/lib/treeGeometry";
import type { GestureBus } from "@/hooks/useHandGestures";

// 一次绘制的远景雪尘，屏幕空间循环，旋转树身时保持独立。
export default function Snowfall({
  bus,
  reduced,
}: {
  bus: GestureBus;
  reduced: boolean;
}) {
  const { width, height } = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);
  const seeds = useMemo(() => {
    const count = Math.min(850, Math.ceil((width * height) / 1600));
    const random = mulberry32(1225);
    return Float32Array.from({ length: count * 3 }, random);
  }, [width, height]);
  const uniforms = useMemo(
    () => ({
      time: { value: 0 },
      brightness: { value: 1 },
      pixelRatio: { value: 1 },
    }),
    [],
  );
  useFrame((_, dt) => {
    if (!reduced) uniforms.time.value += Math.min(dt, 0.05);
    uniforms.brightness.value = bus.uDim * (1 - 0.8 * bus.scatterT);
    uniforms.pixelRatio.value = dpr;
  });

  return (
    <points frustumCulled={false} renderOrder={-1}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[seeds, 3]} />
      </bufferGeometry>
      <shaderMaterial
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        uniforms={uniforms}
        vertexShader={`
          uniform float time, pixelRatio;
          varying float light;
          void main() {
            float depth = pow(position.z, 4.0);
            vec2 xy = position.xy;
            xy.x += 0.014 * sin(time * 0.42 + position.y * 32.0);
            xy.y = fract(xy.y - time * (0.009 + 0.031 * depth));
            gl_Position = vec4(2.0 * xy - 1.0, 0.99, 1.0);
            gl_PointSize = pixelRatio * (1.65 + 3.3 * depth);
            light = (0.22 + 0.24 * depth) * (0.75 + 0.25 * sin(time + position.x * 70.0));
          }
        `}
        fragmentShader={`
          uniform float brightness;
          varying float light;
          void main() {
            float soft = 1.0 - smoothstep(0.04, 0.5, length(gl_PointCoord - 0.5));
            gl_FragColor = vec4(1.0, 0.84, 0.57, brightness * light * soft);
            #include <colorspace_fragment>
          }
        `}
      />
    </points>
  );
}
