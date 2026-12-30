"use client";

import { Html, OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import * as THREE from "three";
import type { FileInfo, PlanItem, SceneObject } from "@/lib/types";

export type Station = "idle" | "think" | "plan" | "desk" | "library" | "terminal" | "build";

type V3 = [number, number, number];

const SPOTS: Record<Station, { pos: V3; look: V3 }> = {
  idle: { pos: [-0.6, 0, 1.2], look: [0, 0, 8] },
  think: { pos: [0, 0, 0], look: [0, 0, 8] },
  plan: { pos: [-0.4, 0, -3.1], look: [-0.4, 0, -5] },
  desk: { pos: [-3.4, 0, -0.5], look: [-3.4, 0, -3] },
  library: { pos: [-4.6, 0, 2.2], look: [-7, 0, 2.2] },
  terminal: { pos: [3.4, 0, -2.3], look: [3.4, 0, -5] },
  build: { pos: [0.7, 0, 2.2], look: [4, 0, 1.6] },
};

function Box({ p, s, c, r, glow }: { p: V3; s: V3; c: string; r?: V3; glow?: number }) {
  return (
    <mesh position={p} rotation={r} castShadow receiveShadow>
      <boxGeometry args={s} />
      <meshStandardMaterial color={c} emissive={glow ? c : "#000000"} emissiveIntensity={glow ?? 0} />
    </mesh>
  );
}

function Ball({ p, r, c, s }: { p: V3; r: number; c: string; s?: V3 }) {
  return (
    <mesh position={p} scale={s} castShadow>
      <sphereGeometry args={[r, 24, 18]} />
      <meshStandardMaterial color={c} roughness={0.75} />
    </mesh>
  );
}

function Label({ p, children, onClick }: { p: V3; children: ReactNode; onClick?: () => void }) {
  return (
    <Html position={p} center zIndexRange={[5, 0]}>
      <button
        onClick={onClick}
        className="cursor-pointer whitespace-nowrap rounded-full border border-white/15 bg-black/60 px-2 py-0.5 text-[10px] text-white backdrop-blur"
      >
        {children}
      </button>
    </Html>
  );
}

function useCanvasTexture(draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, key: string) {
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 320;
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, []);
  useEffect(() => {
    const canvas = texture.image as HTMLCanvasElement;
    draw(canvas.getContext("2d")!, canvas.width, canvas.height);
    texture.needsUpdate = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, texture]);
  useEffect(() => () => texture.dispose(), [texture]);
  return texture;
}

function Screen({ p, text, title, color }: { p: V3; text: string; title: string; color: string }) {
  const map = useCanvasTexture(
    (g, w, h) => {
      g.fillStyle = "#17161c";
      g.fillRect(0, 0, w, h);
      g.fillStyle = color;
      g.font = "bold 26px monospace";
      g.fillText(title.slice(0, 30), 18, 36);
      g.fillStyle = "#d8d5e6";
      g.font = "18px monospace";
      text.split("\n").slice(0, 11).forEach((l, i) => g.fillText(l.slice(0, 44), 18, 72 + i * 22));
    },
    title + color + text.slice(0, 700),
  );
  return (
    <group position={p}>
      <Box p={[0, 0, -0.06]} s={[1.9, 1.24, 0.08]} c="#2b2a33" />
      <mesh>
        <planeGeometry args={[1.76, 1.1]} />
        <meshBasicMaterial map={map} toneMapped={false} />
      </mesh>
      <Box p={[0, -0.74, -0.06]} s={[0.12, 0.3, 0.1]} c="#2b2a33" />
    </group>
  );
}

function Whiteboard({ plan }: { plan: PlanItem[] }) {
  const map = useCanvasTexture(
    (g, w, h) => {
      g.fillStyle = "#fbfaf6";
      g.fillRect(0, 0, w, h);
      g.fillStyle = "#d97757";
      g.font = "bold 34px system-ui";
      g.fillText("Plan", 24, 46);
      g.font = "23px system-ui";
      if (!plan.length) {
        g.fillStyle = "#99968c";
        g.fillText("Nothing planned yet.", 24, 92);
      }
      plan.slice(0, 7).forEach((item, i) => {
        g.fillStyle = item.status === "done" ? "#5c9e6b" : item.status === "active" ? "#d97757" : "#4b4942";
        const mark = item.status === "done" ? "✓" : item.status === "active" ? "▶" : "○";
        g.fillText(`${mark}  ${item.text.slice(0, 36)}`, 24, 92 + i * 34);
      });
    },
    JSON.stringify(plan),
  );
  return (
    <group position={[-0.4, 2.1, -4.6]}>
      <Box p={[0, 0, -0.06]} s={[3.5, 2.25, 0.1]} c="#8b6f55" />
      <mesh>
        <planeGeometry args={[3.3, 2.06]} />
        <meshBasicMaterial map={map} toneMapped={false} />
      </mesh>
      <Box p={[-1.4, -1.55, -0.1]} s={[0.1, 1.1, 0.1]} c="#8b6f55" />
      <Box p={[1.4, -1.55, -0.1]} s={[0.1, 1.1, 0.1]} c="#8b6f55" />
    </group>
  );
}

function Claudia({ station, bubble }: { station: Station; bubble: string }) {
  const root = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const legL = useRef<THREE.Group>(null);
  const legR = useRef<THREE.Group>(null);
  const armL = useRef<THREE.Group>(null);
  const armR = useRef<THREE.Group>(null);
  const eyes = useRef<THREE.Group>(null);
  const target = useMemo(() => new THREE.Vector3(), []);

  useFrame(({ clock }, delta) => {
    const g = root.current;
    if (!g) return;
    const t = clock.elapsedTime;
    const spot = SPOTS[station];
    target.set(...spot.pos);
    if (station === "think") target.x += Math.sin(t * 0.9) * 1.1;
    const dx = target.x - g.position.x;
    const dz = target.z - g.position.z;
    const dist = Math.hypot(dx, dz);
    const walking = dist > 0.08;
    if (walking) {
      const step = Math.min(dist, delta * 3.6);
      g.position.x += (dx / dist) * step;
      g.position.z += (dz / dist) * step;
    }
    const heading = walking ? Math.atan2(dx, dz) : Math.atan2(spot.look[0] - g.position.x, spot.look[2] - g.position.z);
    const turn = Math.atan2(Math.sin(heading - g.rotation.y), Math.cos(heading - g.rotation.y));
    g.rotation.y += turn * Math.min(1, delta * 8);

    const swing = walking ? Math.sin(t * 10) * 0.6 : 0;
    const working = !walking && (station === "desk" || station === "terminal" || station === "build" || station === "library");
    legL.current!.rotation.x = swing;
    legR.current!.rotation.x = -swing;
    armL.current!.rotation.x = working ? -1.25 + Math.sin(t * 14) * 0.18 : -swing;
    armR.current!.rotation.x = working ? -1.25 + Math.cos(t * 12) * 0.18 : station === "plan" && !walking ? -1.9 + Math.sin(t * 5) * 0.25 : swing;
    body.current!.position.y = Math.sin(t * (walking ? 20 : 2)) * (walking ? 0.04 : 0.025);
    eyes.current!.scale.y = t % 3.7 < 0.12 ? 0.15 : 1;
  });

  const skin = "#f6cbab";
  const hair = "#6e3b32";
  const dress = "#d97757";
  return (
    <group ref={root} position={SPOTS.idle.pos}>
      <group ref={body}>
        {[-0.15, 0.15].map((x, i) => (
          <group key={x} ref={i ? legR : legL} position={[x, 0.62, 0]}>
            <Box p={[0, -0.28, 0]} s={[0.15, 0.56, 0.15]} c="#3d3550" />
            <Box p={[0, -0.57, 0.05]} s={[0.2, 0.12, 0.3]} c="#8e4a3a" />
          </group>
        ))}
        <mesh position={[0, 0.94, 0]} castShadow>
          <cylinderGeometry args={[0.2, 0.46, 0.82, 24]} />
          <meshStandardMaterial color={dress} />
        </mesh>
        <mesh position={[0, 1.33, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.17, 0.045, 10, 24]} />
          <meshStandardMaterial color="#fff3e6" />
        </mesh>
        {[-0.3, 0.3].map((x, i) => (
          <group key={x} ref={i ? armR : armL} position={[x, 1.25, 0]} rotation={[0, 0, x * 0.5]}>
            <Box p={[0, -0.24, 0]} s={[0.12, 0.48, 0.12]} c={dress} />
            <Ball p={[0, -0.52, 0]} r={0.085} c={skin} />
          </group>
        ))}
        <group position={[0, 1.74, 0]}>
          <Ball p={[0, 0, 0]} r={0.42} c={skin} />
          {/* hair */}
          <Ball p={[0, 0.1, -0.09]} r={0.46} c={hair} />
          <Ball p={[-0.13, 0.31, 0.21]} r={0.23} c={hair} s={[1.25, 0.65, 0.9]} />
          <Ball p={[0.18, 0.3, 0.2]} r={0.2} c={hair} s={[1.1, 0.65, 0.9]} />
          <Ball p={[-0.4, -0.16, -0.02]} r={0.17} c={hair} s={[0.8, 2, 1]} />
          <Ball p={[0.4, -0.16, -0.02]} r={0.17} c={hair} s={[0.8, 2, 1]} />
          <Ball p={[0, -0.15, -0.46]} r={0.23} c={hair} s={[0.9, 1.9, 0.8]} />
          <Box p={[0.3, 0.33, 0.23]} s={[0.14, 0.06, 0.06]} c="#ffd27a" r={[0, 0.7, -0.5]} glow={0.5} />
          {/* face */}
          <group ref={eyes} position={[0, -0.02, 0.39]}>
            <Ball p={[-0.14, 0, 0]} r={0.055} c="#33222b" s={[1, 1.35, 0.6]} />
            <Ball p={[0.14, 0, 0]} r={0.055} c="#33222b" s={[1, 1.35, 0.6]} />
          </group>
          <Ball p={[-0.23, -0.13, 0.33]} r={0.055} c="#ef9a91" s={[1.3, 0.7, 0.5]} />
          <Ball p={[0.23, -0.13, 0.33]} r={0.055} c="#ef9a91" s={[1.3, 0.7, 0.5]} />
          <mesh position={[0, -0.16, 0.39]} rotation={[0, 0, Math.PI]}>
            <torusGeometry args={[0.065, 0.014, 8, 16, Math.PI]} />
            <meshStandardMaterial color="#a0473f" />
          </mesh>
        </group>
      </group>
      <Html position={[0, 2.65, 0]} center zIndexRange={[6, 0]}>
        <div className="pointer-events-none max-w-52 truncate whitespace-nowrap rounded-xl bg-white px-2.5 py-1 text-[11px] font-medium text-neutral-800 shadow-lg">
          {bubble}
        </div>
      </Html>
    </group>
  );
}

function Spawn({ object }: { object: SceneObject }) {
  const ref = useRef<THREE.Group>(null);
  useFrame((_, delta) => {
    const g = ref.current;
    if (!g) return;
    g.scale.setScalar(THREE.MathUtils.damp(g.scale.x, object.scale, 6, delta));
    if (object.spin) g.rotation.y += delta * 0.9;
  });
  const c = object.color;
  const mat = <meshStandardMaterial color={c} roughness={0.55} />;
  const mesh = (p: V3, geometry: ReactNode, material: ReactNode = mat, r?: V3) => (
    <mesh position={p} rotation={r} castShadow receiveShadow>
      {geometry}
      {material}
    </mesh>
  );
  let shape: ReactNode;
  switch (object.shape) {
    case "sphere":
      shape = mesh([0, 0.45, 0], <sphereGeometry args={[0.45, 32, 24]} />);
      break;
    case "cylinder":
      shape = mesh([0, 0.45, 0], <cylinderGeometry args={[0.35, 0.35, 0.9, 32]} />);
      break;
    case "cone":
      shape = mesh([0, 0.5, 0], <coneGeometry args={[0.45, 1, 32]} />);
      break;
    case "torus":
      shape = mesh([0, 0.45, 0], <torusGeometry args={[0.45, 0.07, 16, 48]} />, mat, [1.25, 0, 0]);
      break;
    case "crystal":
      shape = mesh(
        [0, 0.5, 0],
        <octahedronGeometry args={[0.45]} />,
        <meshStandardMaterial color={c} emissive={c} emissiveIntensity={0.45} flatShading />,
      );
      break;
    case "tree":
      shape = (
        <>
          {mesh([0, 0.25, 0], <cylinderGeometry args={[0.09, 0.12, 0.5, 10]} />, <meshStandardMaterial color="#7a5238" />)}
          {mesh([0, 0.7, 0], <coneGeometry args={[0.48, 0.7, 9]} />)}
          {mesh([0, 1.08, 0], <coneGeometry args={[0.36, 0.6, 9]} />)}
        </>
      );
      break;
    case "house":
      shape = (
        <>
          {mesh([0, 0.4, 0], <boxGeometry args={[0.9, 0.8, 0.8]} />, <meshStandardMaterial color="#f3e6d3" />)}
          {mesh([0, 1.08, 0], <coneGeometry args={[0.76, 0.56, 4]} />, mat, [0, Math.PI / 4, 0])}
          <Box p={[0, 0.24, 0.41]} s={[0.22, 0.46, 0.03]} c="#7a5238" />
          <Box p={[0.27, 0.48, 0.41]} s={[0.18, 0.18, 0.03]} c="#ffd27a" glow={0.8} />
        </>
      );
      break;
    case "rocket":
      shape = (
        <>
          {mesh([0, 0.75, 0], <cylinderGeometry args={[0.25, 0.25, 0.9, 24]} />)}
          {mesh([0, 1.45, 0], <coneGeometry args={[0.25, 0.5, 24]} />, <meshStandardMaterial color="#d97757" />)}
          <Ball p={[0, 0.9, 0.23]} r={0.09} c="#7ab8ff" />
          {[0, 2.09, 4.18].map((a) => (
            <Box key={a} p={[Math.sin(a) * 0.3, 0.38, Math.cos(a) * 0.3]} r={[0, a, 0]} s={[0.07, 0.45, 0.25]} c="#d97757" />
          ))}
          {mesh([0, 0.17, 0], <coneGeometry args={[0.16, 0.34, 12]} />, <meshStandardMaterial color="#ffb03a" emissive="#ff8a00" emissiveIntensity={1} />, [Math.PI, 0, 0])}
        </>
      );
      break;
    case "lamp":
      shape = (
        <>
          {mesh([0, 0.45, 0], <cylinderGeometry args={[0.04, 0.07, 0.9, 10]} />, <meshStandardMaterial color="#3a3842" />)}
          {mesh([0, 0.98, 0], <sphereGeometry args={[0.16, 16, 12]} />, <meshStandardMaterial color={c} emissive={c} emissiveIntensity={1.2} />)}
          <pointLight position={[0, 1, 0]} color={c} intensity={2} distance={3} />
        </>
      );
      break;
    default:
      shape = mesh([0, 0.4, 0], <boxGeometry args={[0.8, 0.8, 0.8]} />);
  }
  return (
    <group ref={ref} position={object.position} scale={0.01}>
      {shape}
    </group>
  );
}

function Books({ files, onOpen }: { files: FileInfo[]; onOpen: (name: string) => void }) {
  const colors = ["#d97757", "#7a9e7e", "#6d8fc7", "#c8a24a", "#9b7bb8", "#c96b7e"];
  return (
    <group position={[-5.9, 0, 2.2]} rotation={[0, Math.PI / 2, 0]}>
      <Box p={[0, 1.3, -0.3]} s={[2.9, 2.6, 0.08]} c="#6f543f" />
      {[0.1, 0.9, 1.7, 2.55].map((y) => (
        <Box key={y} p={[0, y, 0]} s={[2.9, 0.08, 0.65]} c="#8b6f55" />
      ))}
      {files.slice(0, 24).map((f, i) => (
        <group
          key={f.id}
          position={[-1.2 + (i % 8) * 0.34, 1.98 - Math.floor(i / 8) * 0.8, 0]}
          onClick={(e) => (e.stopPropagation(), onOpen(f.name))}
          onPointerOver={() => (document.body.style.cursor = "pointer")}
          onPointerOut={() => (document.body.style.cursor = "")}
        >
          <Box p={[0, 0, 0]} s={[0.24, 0.55, 0.45]} c={colors[f.id % colors.length]} />
          <Box p={[0, 0.12, 0.23]} s={[0.17, 0.1, 0.01]} c="#fff6e8" />
        </group>
      ))}
    </group>
  );
}

function FitCamera() {
  const { camera, size } = useThree();
  useEffect(() => {
    const cam = camera as THREE.PerspectiveCamera;
    const aspect = size.width / size.height;
    // keep the whole studio in view in narrow panels
    cam.fov = Math.min(85, Math.max(40, (2 * Math.atan(0.57 / aspect) * 180) / Math.PI));
    cam.updateProjectionMatrix();
  }, [camera, size]);
  return null;
}

export type SceneProps = {
  station: Station;
  bubble: string;
  objects: SceneObject[];
  files: FileInfo[];
  plan: PlanItem[];
  screen: { title: string; text: string };
  terminal: string;
  dark: boolean;
  onOpenFile: (name: string) => void;
  onTab: (tab: "files" | "activity" | "code") => void;
};

export default function Scene3D(props: SceneProps) {
  const bg = props.dark ? "#1b1a22" : "#efe9df";
  return (
    <Canvas shadows dpr={[1, 1.75]} camera={{ position: [1.5, 9, 13], fov: 40 }}>
      <color attach="background" args={[bg]} />
      <FitCamera />
      <ambientLight intensity={props.dark ? 0.75 : 1.2} />
      <hemisphereLight args={["#fff2df", "#4a4258", 0.6]} />
      <directionalLight
        position={[5, 10, 6]}
        intensity={1.7}
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-10}
        shadow-camera-right={10}
        shadow-camera-top={10}
        shadow-camera-bottom={-10}
      />
      <mesh position={[0, -0.2, 0]} receiveShadow>
        <cylinderGeometry args={[7.6, 7.2, 0.4, 64]} />
        <meshStandardMaterial color={props.dark ? "#3a3542" : "#ddd2bf"} />
      </mesh>
      <mesh position={[-0.5, 0.01, 0.5]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[2.3, 48]} />
        <meshStandardMaterial color={props.dark ? "#55414a" : "#e8c3ae"} />
      </mesh>

      {/* drei can drop the content of the first Html it mounts, so give it an empty one */}
      <Html />

      {/* desk */}
      <group position={[-3.4, 0, -1.6]}>
        <Box p={[0, 0.95, 0]} s={[2.6, 0.12, 1.1]} c="#a9805c" />
        {[-1.2, 1.2].map((x) => (
          <Box key={x} p={[x, 0.45, 0]} s={[0.1, 0.9, 0.9]} c="#6f543f" />
        ))}
        <Box p={[0, 1.04, 0.28]} s={[0.9, 0.05, 0.3]} c="#d9d6e0" />
        <Box p={[0.9, 1.13, 0.2]} s={[0.16, 0.24, 0.16]} c="#d97757" />
        <Screen p={[0, 1.95, -0.25]} title={props.screen.title} text={props.screen.text} color="#f0a58a" />
      </group>
      <Label p={[-3.4, 2.85, -1.85]} onClick={() => props.onTab("code")}>Desk</Label>

      {/* terminal */}
      <group position={[3.4, 0, -3.4]}>
        <Box p={[0, 0.55, 0]} s={[1.9, 1.1, 0.8]} c="#34323f" />
        <Box p={[0, 1.13, 0.2]} s={[1.1, 0.05, 0.3]} c="#8a879a" />
        <Screen p={[0, 2.02, -0.2]} title="$ sandbox" text={props.terminal} color="#7ddc8b" />
      </group>
      <Label p={[3.4, 2.95, -3.6]} onClick={() => props.onTab("activity")}>Terminal</Label>

      <Whiteboard plan={props.plan} />

      <Books files={props.files} onOpen={props.onOpenFile} />
      <Label p={[-5.9, 3, 2.2]} onClick={() => props.onTab("files")}>Library · {props.files.length}</Label>

      {/* build pad */}
      <group position={[3.7, 0, 1.6]}>
        <mesh position={[0, 0.04, 0]} receiveShadow>
          <cylinderGeometry args={[2.6, 2.7, 0.1, 48]} />
          <meshStandardMaterial color={props.dark ? "#2c3b4a" : "#b9cbbd"} />
        </mesh>
        <mesh position={[0, 0.1, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[2.4, 2.48, 64]} />
          <meshBasicMaterial color="#d97757" />
        </mesh>
        <group position={[0, 0.1, 0]} scale={0.7}>
          {props.objects.map((o) => (
            <Spawn key={o.name + o.shape} object={o} />
          ))}
        </group>
      </group>
      <Label p={[3.7, 0.2, 4.4]}>Build pad · {props.objects.length}</Label>

      {/* plant */}
      <group position={[-5.4, 0, -2.6]}>
        <Box p={[0, 0.3, 0]} s={[0.6, 0.6, 0.6]} c="#c9704f" />
        <Ball p={[0, 1, 0]} r={0.5} c="#5c9e6b" />
        <Ball p={[0.3, 1.35, 0.1]} r={0.3} c="#6fb27a" />
      </group>

      <Claudia station={props.station} bubble={props.bubble} />
      <OrbitControls target={[0, 1, 0]} enablePan={false} minDistance={6} maxDistance={24} maxPolarAngle={Math.PI / 2.15} />
    </Canvas>
  );
}
