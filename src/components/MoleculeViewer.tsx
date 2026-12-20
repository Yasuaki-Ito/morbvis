import { useMemo, useEffect, useState, useRef, forwardRef, useImperativeHandle, Component, type ReactNode } from 'react';
import { Canvas, useThree, useFrame } from '@react-three/fiber';
import { TrackballControls, Html, Line, Environment } from '@react-three/drei';
import { EffectComposer, SSAO, Bloom } from '@react-three/postprocessing';
import { BlendFunction } from 'postprocessing';
import * as THREE from 'three';
import type { TrackballControls as TrackballControlsImpl } from 'three-stdlib';
import type { Atom, IsosurfaceMesh, RenderSettings, RenderPreset, ColorScheme, LightDirection, Grid3D, LatticeVectors, XYZAnnotation } from '../types';
import type { TFunction } from '../i18n';
import { drawColorBar, type ColorBarSpec } from '../core/colormaps';
import { supercellEdges } from '../core/lattice';

// Color scheme definitions: [positive, negative]
export const COLOR_SCHEMES: Partial<Record<ColorScheme, [string, string]>> = {
  'classic':      ['#4488ff', '#ff4444'],
  'teal-orange':  ['#00bcd4', '#ff9800'],
  'green-purple': ['#4caf50', '#9c27b0'],
  'mono':         ['#ffffff', '#888888'],
};

// CPK colors (atomic number -> color)
export const CPK_COLORS: Record<number, string> = {
  1: '#FFFFFF',  // H
  2: '#D9FFFF',  // He
  3: '#CC80FF',  // Li
  4: '#C2FF00',  // Be
  5: '#FFB5B5',  // B
  6: '#909090',  // C
  7: '#3050F8',  // N
  8: '#FF0D0D',  // O
  9: '#90E050',  // F
  10: '#B3E3F5', // Ne
  11: '#AB5CF2', // Na
  12: '#8AFF00', // Mg
  13: '#BFA6A6', // Al
  14: '#F0C8A0', // Si
  15: '#FF8000', // P
  16: '#FFFF30', // S
  17: '#1FF01F', // Cl
  18: '#80D1E3', // Ar
  19: '#8F40D4', // K
  20: '#3DFF00', // Ca
  21: '#E6E6E6', // Sc
  22: '#BFC2C7', // Ti
  23: '#A6A6AB', // V
  24: '#8A99C7', // Cr
  25: '#9C7AC7', // Mn
  26: '#E06633', // Fe
  27: '#F090A0', // Co
  28: '#50D050', // Ni
  29: '#C88033', // Cu
  30: '#7D80B0', // Zn
  31: '#C28F8F', // Ga
  32: '#668F8F', // Ge
  33: '#BD80E3', // As
  34: '#FFA100', // Se
  35: '#A62929', // Br
  36: '#5CB8D1', // Kr
  44: '#248F8F', // Ru
  45: '#0A7D8C', // Rh
  46: '#006985', // Pd
  47: '#C0C0C0', // Ag
  48: '#FFD98F', // Cd
  49: '#A67573', // In
  50: '#668080', // Sn
  51: '#9E63B5', // Sb
  52: '#D47A00', // Te
  53: '#940094', // I
  54: '#429EB0', // Xe
  74: '#2194D6', // W
  78: '#D0D0E0', // Pt
  79: '#FFD123', // Au
  80: '#B8B8D0', // Hg
  82: '#575961', // Pb
};

// Covalent radii (Angstrom)
const COVALENT_RADII: Record<number, number> = {
  1: 0.31, 3: 1.28, 4: 0.96, 5: 0.84, 6: 0.76, 7: 0.71, 8: 0.66, 9: 0.57,
  11: 1.66, 12: 1.41, 13: 1.21, 14: 1.11, 15: 1.07, 16: 1.05, 17: 1.02,
  19: 2.03, 20: 1.76, 26: 1.32, 29: 1.32, 30: 1.22,
  35: 1.20, 53: 1.39,
};

// Display radii (scaled down)
const DISPLAY_RADII: Record<number, number> = {
  1: 0.25, 3: 0.55, 4: 0.45, 5: 0.42, 6: 0.4, 7: 0.38, 8: 0.36, 9: 0.35,
  11: 0.6, 12: 0.55, 13: 0.5, 14: 0.47, 15: 0.45, 16: 0.45, 17: 0.42,
  19: 0.7, 20: 0.6, 26: 0.5, 29: 0.5, 30: 0.48,
  35: 0.47, 53: 0.5,
};

export interface CrossSectionState {
  enabled: boolean;
  plane: 'XY' | 'XZ' | 'YZ' | 'atoms' | 'bond';
  position: number;
  showContours: boolean;
  showAtoms: boolean;
  /**
   * Indices of atoms (Molden 1-based) defining the plane:
   *  - mode='atoms': up to 3 atoms lying on the plane
   *  - mode='bond' : up to 2 atoms whose connecting vector is the plane normal
   */
  planeAtoms: number[];
}

export type MeasurementMode = 'off' | 'distance' | 'angle' | 'torsion';

/** Number of atoms required for each measurement mode. */
export const MEASUREMENT_ATOM_COUNT: Record<MeasurementMode, number> = {
  off: 0,
  distance: 2,
  angle: 3,
  torsion: 4,
};

interface Props {
  atoms: Atom[];
  positiveMesh: IsosurfaceMesh | null;
  negativeMesh: IsosurfaceMesh | null;
  comparePositiveMesh?: IsosurfaceMesh | null;
  compareNegativeMesh?: IsosurfaceMesh | null;
  canvasBg?: string;
  renderSettings: RenderSettings;
  hqMode?: boolean;
  ssaoIntensity?: number;
  onFileSaved?: (filename: string) => void;
  t: TFunction;
  viewMode?: 'mo' | 'density';
  crossSection?: CrossSectionState;
  gridInfo?: Grid3D | null;
  /** When set, atom clicks are routed here (used for cross-section plane atom picking). */
  onPlaneAtomPick?: (atom: Atom) => void;
  /** Oriented plane defined by 3 picked atoms (only used when crossSection.plane === 'atoms'). */
  atomPlane?: { origin: { x: number; y: number; z: number }; normal: { x: number; y: number; z: number }; u: { x: number; y: number; z: number }; v: { x: number; y: number; z: number } } | null;
  measurementMode?: MeasurementMode;
  /** Notify parent of the current selection count (for ControlPanel status display) */
  onMeasureCountChange?: (n: number) => void;
  /** When changed, MoleculeViewer clears its internal measurement selection */
  measurementClearTick?: number;
  /** Single-AO overlay meshes (when set, AO becomes the primary solid display and MO becomes the wireframe outline). */
  aoPositiveMesh?: IsosurfaceMesh | null;
  aoNegativeMesh?: IsosurfaceMesh | null;
  /**
   * Explicit flag for "AO overlay mode is active". Do NOT infer this from mesh presence,
   * because a small-coefficient partial sum can produce empty meshes — inferring aoActive
   * from that would silently fall back to the full MO, which is exactly the bug we want to avoid.
   */
  aoOverlayActive?: boolean;
  /** When AO overlay is active, controls whether the MO mesh is shown as wireframe outline (default true). */
  showMOMesh?: boolean;
  /** Display directives from an annotated XYZ file (colorbar, focus zoom). */
  xyzAnnotation?: XYZAnnotation | null;
  /** When set, atom clicks hide the clicked atom (hide-atoms mode). Overrides measurement. */
  onAtomHideClick?: (atom: Atom) => void;
  /** Periodic systems: direct lattice vectors (Angstrom). Enables cell wireframe. */
  pbcCell?: LatticeVectors | null;
  /** Periodic systems: displayed supercell repeats along a/b/c. */
  pbcRepeats?: [number, number, number];
  /** Show the unit-cell wireframe (default true when pbcCell is set). */
  showCell?: boolean;
}

export interface MoleculeViewerHandle {
  captureImage: (dpiScale: number, transparent: boolean) => Promise<Blob | null>;
}

/** Per-preset background color override */
function getPresetBg(preset: RenderPreset, canvasBg: string): string {
  switch (preset) {
    case 'minimal-white': return '#ffffff';
    default:              return canvasBg;
  }
}

// Error boundary
class CanvasErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; error: string }
> {
  state = { hasError: false, error: '' };

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error: error.message };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          height: '100%', display: 'flex', alignItems: 'center',
          justifyContent: 'center', color: '#f44', flexDirection: 'column', gap: 8,
        }}>
          <div>3D Viewer Error</div>
          <div style={{ fontSize: 12, color: '#888' }}>{this.state.error}</div>
        </div>
      );
    }
    return this.props.children;
  }
}

/** Preset-specific lighting — all directions are camera-relative except 'default' */
function SceneLighting({ preset, direction, intensity }: { preset: RenderPreset; direction: LightDirection; intensity: number }) {
  const mainRef = useRef<THREE.DirectionalLight>(null);
  const fillRef = useRef<THREE.DirectionalLight>(null);

  const ambientIntensities: Record<RenderPreset, number> = {
    'glossy': 0.2, 'minimal-white': 0.65,
    'standard': 0.4, 'matte': 0.4, 'glass': 0.4, 'toon': 0.4,
  };
  const mainIntensities: Record<RenderPreset, number> = {
    'glossy': 3.0, 'minimal-white': 0.4,
    'standard': 0.8, 'matte': 0.8, 'glass': 0.8, 'toon': 0.8,
  };
  const fillIntensities: Record<RenderPreset, number> = {
    'glossy': 2.0, 'minimal-white': 0.25,
    'standard': 0.3, 'matte': 0.3, 'glass': 0.3, 'toon': 0.3,
  };

  const ambient = (ambientIntensities[preset] ?? 0.4) * intensity;
  const main = (mainIntensities[preset] ?? 0.8) * intensity;
  const fill = (fillIntensities[preset] ?? 0.3) * intensity;

  useFrame(({ camera }) => {
    // 'default' uses fixed world positions — skip per-frame update
    if (direction === 'default') return;

    const fwd = camera.getWorldDirection(new THREE.Vector3());
    const worldUp = new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(fwd, worldUp).normalize();
    const up = new THREE.Vector3().crossVectors(right, fwd).normalize();

    // Light source direction (from scene center toward light) relative to camera
    let mainDir: THREE.Vector3;
    let fillDir: THREE.Vector3;
    switch (direction) {
      case 'front':
        mainDir = fwd.clone().negate();                                      // from camera side
        fillDir = right.clone().add(up.clone().multiplyScalar(0.6)).normalize();
        break;
      case 'back':
        mainDir = fwd.clone();                                               // from behind
        fillDir = right.clone().negate().add(up.clone().multiplyScalar(0.6)).normalize();
        break;
      case 'top':
        mainDir = up.clone();                                                // from above
        fillDir = fwd.clone().negate().add(right.clone().multiplyScalar(0.5)).normalize();
        break;
      case 'side':
        mainDir = right.clone();                                             // from the right
        fillDir = up.clone().add(fwd.clone().negate().multiplyScalar(0.5)).normalize();
        break;
      default:
        return;
    }

    if (mainRef.current) mainRef.current.position.copy(mainDir.multiplyScalar(10));
    if (fillRef.current) fillRef.current.position.copy(fillDir.multiplyScalar(10));
  });

  // Initial positions — overridden by useFrame for non-default modes
  const defaultMain: [number, number, number] = direction === 'default' ? [5, 5, 5] : [0, 0, 10];
  const defaultFill: [number, number, number] = direction === 'default' ? [-3, -3, 2] : [5, 3, 0];

  return (
    <>
      <ambientLight intensity={ambient} />
      <directionalLight ref={mainRef} position={defaultMain} intensity={main} />
      <directionalLight ref={fillRef} position={defaultFill} intensity={fill} />
    </>
  );
}

/** Preset-specific material */
function SurfaceMaterial({ color, opacity, preset, wireframe, vertexColors = false }: {
  color: string;
  opacity: number;
  preset: RenderPreset;
  wireframe: boolean;
  /** Per-vertex colors (phase-colored crystal orbitals): base color is neutralized */
  vertexColors?: boolean;
}) {
  const isTransparent = opacity < 1;
  const side = THREE.DoubleSide;
  const baseColor = vertexColors ? '#ffffff' : color;
  // three.js bakes opacity mode / vertex colors into the compiled shader; remount the
  // material when they change, or e.g. opacity 1 -> 0.5 would stay opaque
  const matKey = `${isTransparent ? 't' : 'o'}${vertexColors ? 'v' : ''}`;

  switch (preset) {
    case 'matte':
      return (
        <meshPhongMaterial
          key={matKey}
          color={baseColor}
          vertexColors={vertexColors}
          transparent={isTransparent}
          opacity={opacity}
          specular="#333333"
          shininess={10}
          side={side}
          depthWrite={!isTransparent}
          wireframe={wireframe}
        />
      );
    case 'glossy':
      return (
        <meshPhongMaterial
          key={matKey}
          color={baseColor}
          vertexColors={vertexColors}
          transparent={isTransparent}
          opacity={opacity}
          specular="#ffffff"
          shininess={200}
          side={side}
          depthWrite={!isTransparent}
          wireframe={wireframe}
        />
      );
    case 'glass':
      return (
        <meshPhysicalMaterial
          key={matKey}
          color={baseColor}
          vertexColors={vertexColors}
          transparent
          opacity={1}
          transmission={1 - opacity}
          roughness={0.05}
          ior={1.45}
          thickness={0.5}
          side={side}
          depthWrite={!isTransparent}
          wireframe={wireframe}
        />
      );
    case 'toon':
      return (
        <meshToonMaterial
          key={matKey}
          color={baseColor}
          vertexColors={vertexColors}
          transparent={isTransparent}
          opacity={opacity}
          side={side}
          depthWrite={!isTransparent}
          wireframe={wireframe}
        />
      );
    case 'minimal-white':
      return (
        <meshPhysicalMaterial
          key={matKey}
          color={baseColor}
          vertexColors={vertexColors}
          transparent={isTransparent}
          opacity={opacity}
          roughness={0.7}
          clearcoat={0.3}
          clearcoatRoughness={0.4}
          side={side}
          depthWrite={!isTransparent}
          wireframe={wireframe}
        />
      );
    case 'standard':
    default:
      return (
        <meshStandardMaterial
          key={matKey}
          color={baseColor}
          vertexColors={vertexColors}
          transparent={isTransparent}
          opacity={opacity}
          side={side}
          depthWrite={!isTransparent}
          wireframe={wireframe}
        />
      );
  }
}

/*
 * Silhouette-only shading for focus_mode=outline: alpha rises toward the rim
 * (where the surface turns edge-on to the viewer), so a sphere reads as a
 * circle and a bond cylinder as a pair of lines, with a faint fill inside.
 */
const RIM_VERT = /* glsl */ `
varying vec3 vNormal;
varying vec3 vViewDir;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vNormal = normalize(normalMatrix * normal);
  vViewDir = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;
const RIM_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying vec3 vNormal;
varying vec3 vViewDir;
void main() {
  float ndv = abs(dot(normalize(vNormal), normalize(vViewDir)));
  float rim = 1.0 - smoothstep(0.18, 0.42, ndv);
  gl_FragColor = vec4(uColor, max(rim, 0.06) * uOpacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function RimMaterial({ color, opacity }: { color: string; opacity: number }) {
  const uniforms = useMemo(() => ({
    uColor: { value: new THREE.Color(color) },
    uOpacity: { value: opacity },
  }), [color, opacity]);
  return (
    <shaderMaterial
      vertexShader={RIM_VERT}
      fragmentShader={RIM_FRAG}
      uniforms={uniforms}
      transparent
      depthWrite={false}
    />
  );
}

function AtomSphere({ atom, scale, showLabel, onClick, atomColors }: {
  atom: Atom; scale: number; showLabel?: boolean;
  onClick?: (atom: Atom) => void;
  atomColors?: Record<number, string>;
}) {
  if (atom.emphasis === 'hidden') return null;

  // Annotated-XYZ color (colormap / literal / dim gray) wins over the per-element override
  const color = atom.colorOverride || atomColors?.[atom.atomicNumber] || CPK_COLORS[atom.atomicNumber] || '#FF69B4';
  const radius = (DISPLAY_RADII[atom.atomicNumber] || 0.35) * scale;
  const pos: [number, number, number] = [atom.position.x, atom.position.y, atom.position.z];
  const dimmed = atom.emphasis === 'dim';
  const outlined = atom.emphasis === 'outline';

  return (
    <group position={pos}>
      <mesh
        renderOrder={-1}
        onClick={onClick ? (e) => { e.stopPropagation(); onClick(atom); } : undefined}
      >
        <sphereGeometry args={[radius, outlined ? 32 : 24, outlined ? 32 : 24]} />
        {outlined ? (
          <RimMaterial color={color} opacity={atom.emphasisOpacity ?? 0.6} />
        ) : (
          <meshStandardMaterial
            // Remount on dim <-> solid: three.js does not recompile when `transparent`
            // flips, so a reused (previously opaque) material would stay opaque
            key={dimmed ? 'dim' : 'solid'}
            color={color}
            transparent={dimmed}
            opacity={dimmed ? atom.emphasisOpacity ?? 0.3 : 1}
            depthWrite={!dimmed}
          />
        )}
      </mesh>
      {showLabel && !atom.emphasis && (
        <Html distanceFactor={8} zIndexRange={[1, 0]} style={{ pointerEvents: 'none' }}>
          <span style={{
            fontSize: 11, fontWeight: 600, color: '#fff',
            background: 'rgba(0,0,0,0.55)', borderRadius: 3,
            padding: '1px 4px', whiteSpace: 'nowrap', userSelect: 'none',
          }}>
            {atom.symbol}
          </span>
        </Html>
      )}
    </group>
  );
}

function Bond({ start, end, scale }: { start: Atom; end: Atom; scale: number }) {
  // A bond touching a de-emphasised atom takes that atom's treatment
  const faded = start.emphasis ? start : end.emphasis ? end : null;
  const dimmed = faded?.emphasis === 'dim';
  const outlined = faded?.emphasis === 'outline';
  const { midPoint, quaternion, length } = useMemo(() => {
    const dir = new THREE.Vector3(
      end.position.x - start.position.x,
      end.position.y - start.position.y,
      end.position.z - start.position.z,
    );
    const len = dir.length();
    const mid = new THREE.Vector3(
      (start.position.x + end.position.x) / 2,
      (start.position.y + end.position.y) / 2,
      (start.position.z + end.position.z) / 2,
    );
    const quat = new THREE.Quaternion();
    if (len > 1e-10) {
      quat.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    }
    return { midPoint: mid, quaternion: quat, length: len };
  }, [start, end]);

  return (
    <mesh position={midPoint} quaternion={quaternion} renderOrder={-1}>
      <cylinderGeometry args={[0.08 * scale, 0.08 * scale, length, outlined ? 12 : 8, 1, outlined]} />
      {outlined ? (
        <RimMaterial color={faded?.colorOverride ?? '#AAAAAA'} opacity={faded?.emphasisOpacity ?? 0.6} />
      ) : (
        <meshStandardMaterial
          key={dimmed ? 'dim' : 'solid'}
          color="#AAAAAA"
          transparent={dimmed}
          opacity={dimmed ? (faded?.emphasisOpacity ?? 0.3) * 0.85 : 1}
          depthWrite={!dimmed}
        />
      )}
    </mesh>
  );
}

function Bonds({ atoms, scale, cutoff = 1.3 }: { atoms: Atom[]; scale: number; cutoff?: number }) {
  const bonds = useMemo(() => {
    const result: [Atom, Atom][] = [];
    for (let i = 0; i < atoms.length; i++) {
      for (let j = i + 1; j < atoms.length; j++) {
        const a = atoms[i];
        const b = atoms[j];
        const dx = a.position.x - b.position.x;
        const dy = a.position.y - b.position.y;
        const dz = a.position.z - b.position.z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);

        if (a.emphasis === 'hidden' || b.emphasis === 'hidden') continue;

        const rA = COVALENT_RADII[a.atomicNumber] || 0.77;
        const rB = COVALENT_RADII[b.atomicNumber] || 0.77;
        if (dist < (rA + rB) * cutoff) {
          result.push([a, b]);
        }
      }
    }
    return result;
  }, [atoms, cutoff]);

  return (
    <>
      {bonds.map(([a, b], i) => (
        <Bond key={i} start={a} end={b} scale={scale} />
      ))}
    </>
  );
}

/** Unit-cell wireframe for periodic systems (all cells of the displayed supercell) */
function CellBox({ cell, repeats }: {
  cell: LatticeVectors;
  repeats: [number, number, number];
}) {
  const segments = useMemo(() => {
    const edges = supercellEdges(cell, repeats);
    const pts: [number, number, number][] = [];
    for (const [a, b] of edges) {
      pts.push([a.x, a.y, a.z], [b.x, b.y, b.z]);
    }
    return pts;
  }, [cell, repeats]);

  return (
    <Line
      points={segments}
      segments
      color="#8899aa"
      lineWidth={1}
      transparent
      opacity={0.75}
      depthWrite={false}
    />
  );
}

function IsosurfaceObject({
  mesh, color, settings,
}: {
  mesh: IsosurfaceMesh;
  color: string;
  settings: RenderSettings;
}) {
  const geometry = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(mesh.vertices, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
    if (mesh.colors) {
      geo.setAttribute('color', new THREE.BufferAttribute(mesh.colors, 3));
    }
    geo.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    geo.computeBoundingSphere();
    return geo;
  }, [mesh]);
  const hasVertexColors = !!mesh.colors;

  useEffect(() => {
    return () => { geometry.dispose(); };
  }, [geometry]);

  const isWireOnly = settings.surfaceMode === 'wireframe';
  const isSolidWire = settings.surfaceMode === 'solid+wire';
  const effectiveOpacity = isWireOnly ? 1 : settings.opacity;
  const isTransparent = effectiveOpacity < 1;

  return (
    <group>
      {/* Pass 1: depth-only pre-pass for transparent surfaces.
          renderOrder=10 guarantees this runs AFTER atoms/bonds (renderOrder=-1) even
          when remounted atoms get a fresh, larger THREE.Mesh id. */}
      {isTransparent && (
        <mesh geometry={geometry} renderOrder={10}>
          <meshBasicMaterial
            colorWrite={false}
            depthWrite
            side={THREE.DoubleSide}
          />
        </mesh>
      )}
      {/* Pass 2: color pass */}
      <mesh geometry={geometry} renderOrder={isTransparent ? 11 : 0}>
        <SurfaceMaterial
          color={color}
          opacity={effectiveOpacity}
          preset={settings.preset}
          wireframe={isWireOnly}
          vertexColors={hasVertexColors}
        />
      </mesh>
      {isSolidWire && (
        <mesh geometry={geometry} renderOrder={isTransparent ? 12 : 0}>
          <meshBasicMaterial
            color="#ffffff"
            wireframe
            transparent
            opacity={0.15}
            depthWrite={false}
          />
        </mesh>
      )}
    </group>
  );
}

/** Exposes R3F internals (gl, scene, camera) to outside via ref */
function SceneCapture({ sceneRef, bgColor }: { sceneRef: React.RefObject<{ gl: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.Camera } | null>; bgColor: string }) {
  const { gl, scene, camera } = useThree();
  useEffect(() => {
    sceneRef.current = { gl, scene, camera };
  }, [gl, scene, camera, sceneRef]);
  // Keep scene.background in sync with the CSS background color
  useEffect(() => {
    scene.background = new THREE.Color(bgColor);
    gl.setClearColor(new THREE.Color(bgColor), 1);
  }, [bgColor, scene, gl]);
  return null;
}

/** Cross-section indicator: translucent plane + border showing cut position in 3D */
function CrossSectionIndicator({ grid, plane, position, atomPlane }: {
  grid: Grid3D;
  plane: 'XY' | 'XZ' | 'YZ' | 'atoms' | 'bond';
  position: number;
  atomPlane?: { origin: { x: number; y: number; z: number }; normal: { x: number; y: number; z: number }; u: { x: number; y: number; z: number }; v: { x: number; y: number; z: number } } | null;
}) {
  const data = useMemo(() => {
    const { origin: o, size: s, spacing: sp } = grid;
    const cx = o.x + (s.x - 1) * sp / 2;
    const cy = o.y + (s.y - 1) * sp / 2;
    const cz = o.z + (s.z - 1) * sp / 2;
    const w = (s.x - 1) * sp;
    const h = (s.y - 1) * sp;
    const d = (s.z - 1) * sp;

    // Always emit a quaternion (R3F leaves a stale quaternion in place if we toggle to `rotation`)
    const eulerToQuat = (ex: number, ey: number, ez: number) =>
      new THREE.Quaternion().setFromEuler(new THREE.Euler(ex, ey, ez, 'XYZ'));

    if (plane === 'XY') {
      const z = o.z + ((position + 1) / 2) * (s.z - 1) * sp;
      return { pos: [cx, cy, z] as [number, number, number], quaternion: eulerToQuat(0, 0, 0), size: [w, h] as [number, number] };
    }
    if (plane === 'XZ') {
      const y = o.y + ((position + 1) / 2) * (s.y - 1) * sp;
      return { pos: [cx, y, cz] as [number, number, number], quaternion: eulerToQuat(-Math.PI / 2, 0, 0), size: [w, d] as [number, number] };
    }
    if (plane === 'YZ') {
      const x = o.x + ((position + 1) / 2) * (s.x - 1) * sp;
      return { pos: [x, cy, cz] as [number, number, number], quaternion: eulerToQuat(0, Math.PI / 2, 0), size: [h, d] as [number, number] };
    }
    // 'atoms' / 'bond' mode
    if (!atomPlane) {
      return { pos: [cx, cy, cz] as [number, number, number], quaternion: eulerToQuat(0, 0, 0), size: [0, 0] as [number, number] };
    }
    // Compute (u, v, n) extents over the grid bbox so the rectangle stays clipped to the volume
    const corners: { x: number; y: number; z: number }[] = [];
    for (let dz = 0; dz < 2; dz++) for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      corners.push({
        x: o.x + dx * (s.x - 1) * sp,
        y: o.y + dy * (s.y - 1) * sp,
        z: o.z + dz * (s.z - 1) * sp,
      });
    }
    const u = atomPlane.u, v = atomPlane.v, n = atomPlane.normal, op = atomPlane.origin;
    let uLo = Infinity, uHi = -Infinity, vLo = Infinity, vHi = -Infinity, nLo = Infinity, nHi = -Infinity;
    for (const c of corners) {
      const dxc = c.x - op.x, dyc = c.y - op.y, dzc = c.z - op.z;
      const pu = dxc * u.x + dyc * u.y + dzc * u.z;
      const pv = dxc * v.x + dyc * v.y + dzc * v.z;
      const pn = dxc * n.x + dyc * n.y + dzc * n.z;
      if (pu < uLo) uLo = pu; if (pu > uHi) uHi = pu;
      if (pv < vLo) vLo = pv; if (pv > vHi) vHi = pv;
      if (pn < nLo) nLo = pn; if (pn > nHi) nHi = pn;
    }
    const nRange = Math.max(Math.abs(nLo), Math.abs(nHi));
    const tn = position * nRange;
    const uMid = (uLo + uHi) / 2, vMid = (vLo + vHi) / 2;
    const cwid = uHi - uLo, chei = vHi - vLo;
    // Center of rectangle in world space
    const cxw = op.x + tn * n.x + uMid * u.x + vMid * v.x;
    const cyw = op.y + tn * n.y + uMid * u.y + vMid * v.y;
    const czw = op.z + tn * n.z + uMid * u.z + vMid * v.z;
    // Build rotation matrix with columns (u, v, n) — sends local (1,0,0)->u, (0,1,0)->v, (0,0,1)->n
    const m = new THREE.Matrix4();
    m.makeBasis(
      new THREE.Vector3(u.x, u.y, u.z),
      new THREE.Vector3(v.x, v.y, v.z),
      new THREE.Vector3(n.x, n.y, n.z),
    );
    const q = new THREE.Quaternion().setFromRotationMatrix(m);
    return { pos: [cxw, cyw, czw] as [number, number, number], quaternion: q, size: [cwid, chei] as [number, number] };
  }, [grid, plane, position, atomPlane]);

  const borderPoints = useMemo(() => {
    const hw = data.size[0] / 2, hh = data.size[1] / 2;
    return [
      new THREE.Vector3(-hw, -hh, 0),
      new THREE.Vector3(hw, -hh, 0),
      new THREE.Vector3(hw, hh, 0),
      new THREE.Vector3(-hw, hh, 0),
      new THREE.Vector3(-hw, -hh, 0),
    ];
  }, [data.size]);

  if (data.size[0] === 0 || data.size[1] === 0) return null;

  return (
    <group position={data.pos} quaternion={data.quaternion}>
      <mesh>
        <planeGeometry args={data.size} />
        <meshBasicMaterial color="#ffcc00" transparent opacity={0.12} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      <Line points={borderPoints} color="#ffcc00" lineWidth={2} />
    </group>
  );
}

/** HQ post-processing: Environment map + SSAO + Bloom + ToneMapping */
function HQEffects({ enabled, ssaoIntensity = 3 }: { enabled: boolean; ssaoIntensity?: number }) {
  if (!enabled) return null;
  return (
    <>
      <Environment preset="studio" background={false} environmentIntensity={0.4} />
      <EffectComposer key={`ec-${ssaoIntensity}`} multisampling={0} enableNormalPass>
        <SSAO
          blendFunction={BlendFunction.MULTIPLY}
          samples={32}
          radius={0.15}
          intensity={ssaoIntensity}
          luminanceInfluence={0.6}
        />
        <Bloom intensity={0.15} luminanceThreshold={0.9} mipmapBlur />
      </EffectComposer>
    </>
  );
}

type ViewAngle = 'reset' | 'top' | 'cw' | 'ccw' | 'snap';

function getMoleculeCenter(atoms: Atom[]): [number, number, number] {
  if (atoms.length === 0) return [0, 0, 0];
  let cx = 0, cy = 0, cz = 0;
  for (const a of atoms) {
    cx += a.position.x;
    cy += a.position.y;
    cz += a.position.z;
  }
  return [cx / atoms.length, cy / atoms.length, cz / atoms.length];
}

function getMoleculeRadius(atoms: Atom[], center: [number, number, number]): number {
  let maxR = 0;
  for (const a of atoms) {
    const dx = a.position.x - center[0];
    const dy = a.position.y - center[1];
    const dz = a.position.z - center[2];
    const r = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (r > maxR) maxR = r;
  }
  return Math.max(maxR, 2) * 1.8;
}

/**
 * Manual auto-rotate for TrackballControls (which — unlike OrbitControls — has no built-in autoRotate).
 * Rotates the camera around `controls.target` using the camera's current up axis, so the animation
 * feels like a screen-space yaw regardless of how the view is currently oriented.
 *
 * Speed semantics match OrbitControls: `speed = 2` → 360° in 30s. Sign convention also matches
 * OrbitControls' rotateLeft: positive speed rotates left around up (i.e. CW from above when up is +Y).
 */
function AutoRotate({
  controlsRef,
  active,
  speed,
}: {
  controlsRef: React.RefObject<TrackballControlsImpl | null>;
  active: boolean;
  speed: number;
}) {
  useFrame((_, delta) => {
    if (!active) return;
    const controls = controlsRef.current;
    if (!controls) return;
    const camera = controls.object;
    const target = controls.target;
    const offset = new THREE.Vector3().subVectors(camera.position, target);
    // OrbitControls per-frame angle = 2π/3600 * speed at 60fps → rad/sec = (π/30) * speed
    const angle = (Math.PI / 30) * speed * delta;
    offset.applyAxisAngle(camera.up, angle);
    camera.position.copy(target).add(offset);
    camera.lookAt(target);
  });
  return null;
}

function CameraController({
  atoms,
  fitAtoms,
  viewRequest,
  onViewApplied,
  controlsRef,
}: {
  atoms: Atom[];
  /** Subset to frame instead of the whole molecule (annotated-XYZ focus zoom). */
  fitAtoms?: Atom[] | null;
  viewRequest: ViewAngle | null;
  onViewApplied: () => void;
  controlsRef: React.RefObject<TrackballControlsImpl | null>;
}) {
  const { camera } = useThree();
  const framed = fitAtoms && fitAtoms.length > 0 ? fitAtoms : atoms;

  // Initial camera setup
  useEffect(() => {
    if (framed.length === 0) return;
    const [cx, cy, cz] = getMoleculeCenter(framed);
    if (framed !== atoms) {
      // Focus zoom: frame just the focused atoms (fov is 50°, see <Canvas camera>)
      let maxR = 0;
      for (const a of framed) {
        const dx = a.position.x - cx, dy = a.position.y - cy, dz = a.position.z - cz;
        maxR = Math.max(maxR, Math.sqrt(dx * dx + dy * dy + dz * dz));
      }
      const dist = Math.max(maxR + 1.5, 2) / Math.sin((50 * Math.PI / 180) / 2);
      const dir = new THREE.Vector3(6, 4, 6).normalize().multiplyScalar(dist);
      camera.position.set(cx + dir.x, cy + dir.y, cz + dir.z);
    } else {
      // Distance fits the whole structure into the 50° fov, with the classic
      // (+6,+4,+6) offset (|.|≈9.38) as the minimum so small molecules keep
      // their familiar default view. Large periodic supercells need the fit —
      // a fixed offset would put the camera inside the structure.
      let maxR = 0;
      for (const a of framed) {
        const dx = a.position.x - cx, dy = a.position.y - cy, dz = a.position.z - cz;
        maxR = Math.max(maxR, Math.sqrt(dx * dx + dy * dy + dz * dz));
      }
      const dist = Math.max(9.38, (maxR + 1.5) / Math.sin((50 * Math.PI / 180) / 2));
      const dir = new THREE.Vector3(6, 4, 6).normalize().multiplyScalar(dist);
      camera.position.set(cx + dir.x, cy + dir.y, cz + dir.z);
    }
    camera.lookAt(cx, cy, cz);
    if (controlsRef.current) {
      controlsRef.current.target.set(cx, cy, cz);
      controlsRef.current.update();
    }
  }, [framed, atoms, camera, controlsRef]);

  // Handle view request
  useEffect(() => {
    if (!viewRequest || framed.length === 0) return;
    const [cx, cy, cz] = getMoleculeCenter(framed);
    const target = controlsRef.current?.target ?? new THREE.Vector3(cx, cy, cz);
    const currentDist = camera.position.distanceTo(target);

    if (viewRequest === 'cw' || viewRequest === 'ccw') {
      // Rotate 90 degrees around view axis
      const offset = new THREE.Vector3().subVectors(camera.position, target);
      const viewDir = offset.clone().normalize();
      const angle = viewRequest === 'cw' ? -Math.PI / 2 : Math.PI / 2;
      camera.up.applyAxisAngle(viewDir, angle);
      camera.lookAt(target.x, target.y, target.z);
    } else if (viewRequest === 'snap') {
      // Snap current view to the nearest of the 24 axis-aligned canonical views:
      //   6 choices for the view direction (±X, ±Y, ±Z), ×4 choices for camera-up perpendicular to it.
      // For simple molecules (linear, planar) this gives a "clean" alignment; for complex ones
      // it just rounds off small tilts — never hurts.
      const AXES: [number, number, number][] = [
        [1, 0, 0], [-1, 0, 0],
        [0, 1, 0], [0, -1, 0],
        [0, 0, 1], [0, 0, -1],
      ];
      // 1) nearest axis to CURRENT view direction (camera → target)
      const viewDirNow = new THREE.Vector3().subVectors(target, camera.position).normalize();
      let bestView = new THREE.Vector3(...AXES[0]);
      let bestViewDot = -Infinity;
      for (const a of AXES) {
        const v = new THREE.Vector3(...a);
        const d = viewDirNow.dot(v);
        if (d > bestViewDot) { bestViewDot = d; bestView = v; }
      }
      // 2) nearest axis to CURRENT up, restricted to axes perpendicular to bestView
      const upNow = camera.up.clone().normalize();
      let bestUp = new THREE.Vector3(0, 1, 0);
      let bestUpDot = -Infinity;
      for (const a of AXES) {
        const v = new THREE.Vector3(...a);
        if (Math.abs(v.dot(bestView)) > 0.9) continue; // skip parallel/anti-parallel
        const d = upNow.dot(v);
        if (d > bestUpDot) { bestUpDot = d; bestUp = v; }
      }
      // 3) place camera along -bestView at the current distance; keep target where it is
      camera.position.copy(target).addScaledVector(bestView, -currentDist);
      camera.up.copy(bestUp);
      camera.lookAt(target.x, target.y, target.z);
    } else {
      // Reset target to molecule center
      if (controlsRef.current) {
        controlsRef.current.target.set(cx, cy, cz);
      }
      const directions: Record<string, [number, number, number]> = {
        reset: [0.577, 0.577, 0.577],
        top:   [0, 1, 0.001],
      };
      const dir = directions[viewRequest];
      const len = Math.sqrt(dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2]);
      camera.position.set(
        cx + dir[0] / len * currentDist,
        cy + dir[1] / len * currentDist,
        cz + dir[2] / len * currentDist,
      );
      camera.up.set(0, 1, 0);
      camera.lookAt(cx, cy, cz);
    }

    if (controlsRef.current) {
      controlsRef.current.update();
    }
    onViewApplied();
  }, [viewRequest, framed, camera, controlsRef, onViewApplied]);

  return null;
}

/**
 * Colorbar for annotated-XYZ scalar coloring. Drawn on a plain 2D canvas laid over
 * the WebGL canvas; the same drawColorBar() call is replayed during PNG capture so
 * the exported image matches what is on screen.
 */
function ColorBarOverlay({ spec }: { spec: ColorBarSpec }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = ref.current;
    const parent = cv?.parentElement;
    if (!cv || !parent) return;

    const draw = () => {
      const w = parent.clientWidth;
      const h = parent.clientHeight;
      if (w === 0 || h === 0) return;
      const dpr = window.devicePixelRatio || 1;
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      cv.style.width = `${w}px`;
      cv.style.height = `${h}px`;
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, cv.width, cv.height);
      drawColorBar(ctx, cv.width, cv.height, spec, dpr);
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(parent);
    return () => ro.disconnect();
  }, [spec]);

  return <canvas ref={ref} style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} />;
}

/** Pick a legend text color that reads against the canvas background. */
function legendTextColor(bg: string): string {
  try {
    const c = new THREE.Color(bg);
    return (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) > 0.5 ? '#333333' : '#EEEEEE';
  } catch {
    return '#333333';
  }
}

/** Measurement lines & labels (distance for 2 atoms, angle for 3, torsion for 4) */
function MeasurementOverlay({ atoms, mode }: { atoms: Atom[]; mode: MeasurementMode }) {
  const positions = atoms.map((a) => new THREE.Vector3(a.position.x, a.position.y, a.position.z));

  // Always highlight selected atoms (even partial selection)
  const rings = positions.map((p, i) => (
    <mesh key={`ring-${i}`} position={p}>
      <ringGeometry args={[0.35, 0.45, 32]} />
      <meshBasicMaterial color="#ffff00" side={THREE.DoubleSide} depthTest={false} transparent opacity={0.7} />
    </mesh>
  ));

  // Connecting lines a-b, b-c, c-d (for whatever atoms are picked so far)
  const lines: React.ReactElement[] = [];
  for (let i = 0; i < positions.length - 1; i++) {
    lines.push(
      <Line key={`line-${i}`} points={[positions[i], positions[i + 1]]}
        color="#ffff00" lineWidth={2} depthTest={false} />
    );
  }

  // Label appears only when the full set required by the mode is selected
  let label = '';
  let labelPos: THREE.Vector3 | null = null;

  if (mode === 'distance' && atoms.length === 2) {
    const dist = positions[0].distanceTo(positions[1]);
    label = `${dist.toFixed(3)} \u00C5`;
    labelPos = positions[0].clone().add(positions[1]).multiplyScalar(0.5);
  } else if (mode === 'angle' && atoms.length === 3) {
    const v1 = positions[0].clone().sub(positions[1]).normalize();
    const v2 = positions[2].clone().sub(positions[1]).normalize();
    const angle = Math.acos(THREE.MathUtils.clamp(v1.dot(v2), -1, 1)) * (180 / Math.PI);
    label = `${angle.toFixed(1)}\u00B0`;
    labelPos = positions[1].clone();
  } else if (mode === 'torsion' && atoms.length === 4) {
    // Standard atan2-based dihedral
    const b1 = positions[1].clone().sub(positions[0]);
    const b2 = positions[2].clone().sub(positions[1]);
    const b3 = positions[3].clone().sub(positions[2]);
    const n1 = new THREE.Vector3().crossVectors(b1, b2);
    const n2 = new THREE.Vector3().crossVectors(b2, b3);
    const m1 = new THREE.Vector3().crossVectors(n1, b2.clone().normalize());
    const x = n1.dot(n2);
    const y = m1.dot(n2);
    const torsion = Math.atan2(y, x) * (180 / Math.PI);
    label = `${torsion.toFixed(1)}\u00B0`;
    // Label at midpoint of central bond (b-c edge)
    labelPos = positions[1].clone().add(positions[2]).multiplyScalar(0.5);
  }

  return (
    <>
      {lines}
      {rings}
      {labelPos && (
        <Html position={labelPos} zIndexRange={[1, 0]} style={{ pointerEvents: 'none' }}>
          <span style={{
            fontSize: 13, fontWeight: 700, color: '#ffff00',
            background: 'rgba(0,0,0,0.6)', borderRadius: 4,
            padding: '2px 6px', whiteSpace: 'nowrap', userSelect: 'none',
            textShadow: '0 0 3px #000',
          }}>
            {label}
          </span>
        </Html>
      )}
    </>
  );
}

/** Cyan rings to highlight atoms picked for cross-section plane definition */
function PlaneAtomsHighlight({ atoms }: { atoms: Atom[] }) {
  if (atoms.length === 0) return null;
  return (
    <>
      {atoms.map((a) => (
        <mesh key={`plane-ring-${a.index}`} position={[a.position.x, a.position.y, a.position.z]}>
          <ringGeometry args={[0.38, 0.5, 32]} />
          <meshBasicMaterial color="#00e5ff" side={THREE.DoubleSide} depthTest={false} transparent opacity={0.8} />
        </mesh>
      ))}
    </>
  );
}

const VIEW_BUTTONS: { value: ViewAngle; label: string; title: string }[] = [
  { value: 'reset', label: '\u2302', title: 'Reset view' },
  { value: 'top', label: 'T', title: 'Top view' },
  { value: 'snap', label: '\u2316', title: 'Snap to nearest axis-aligned view' },
  { value: 'ccw', label: '\u21BA', title: 'Rotate CCW 90\u00B0' },
  { value: 'cw', label: '\u21BB', title: 'Rotate CW 90\u00B0' },
];

export const MoleculeViewer = forwardRef<MoleculeViewerHandle, Props>(function MoleculeViewer({ atoms, positiveMesh, negativeMesh, comparePositiveMesh, compareNegativeMesh, canvasBg = '#e8eaf0', renderSettings, hqMode, ssaoIntensity, onFileSaved, t, viewMode, crossSection, gridInfo, onPlaneAtomPick, atomPlane, measurementMode = 'off', onMeasureCountChange, measurementClearTick, aoPositiveMesh, aoNegativeMesh, aoOverlayActive = false, showMOMesh = true, xyzAnnotation = null, onAtomHideClick, pbcCell = null, pbcRepeats = [1, 1, 1], showCell = true }, ref) {
  const [schemePos, schemeNeg] = renderSettings.colorScheme === 'custom'
    ? renderSettings.customColors
    : COLOR_SCHEMES[renderSettings.colorScheme] ?? ['#4488ff', '#ff4444'];
  const posColor = viewMode === 'density' ? renderSettings.densityColor : schemePos;
  const negColor = schemeNeg;
  const bg = renderSettings.canvasColor || getPresetBg(renderSettings.preset, canvasBg);
  const [viewRequest, setViewRequest] = useState<ViewAngle | null>(null);
  const [autoRotate, setAutoRotate] = useState(false);
  const [rotateSpeed, setRotateSpeed] = useState(2);
  const [rotateCW, setRotateCW] = useState(false);
  const [measureAtoms, setMeasureAtoms] = useState<Atom[]>([]);
  const controlsRef = useRef<TrackballControlsImpl | null>(null);
  const canvasContainerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<{ gl: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.Camera } | null>(null);
  const csIndicatorRef = useRef<THREE.Group>(null);

  // --- Annotated XYZ (colormap + focus) ---
  const colorBarSpec = useMemo<ColorBarSpec | null>(() => (
    xyzAnnotation?.colorbar
      ? {
          cmap: xyzAnnotation.cmap,
          vmin: xyzAnnotation.vmin,
          vmax: xyzAnnotation.vmax,
          label: xyzAnnotation.colorbarLabel,
          textColor: legendTextColor(bg),
        }
      : null
  ), [xyzAnnotation, bg]);
  const colorBarRef = useRef<ColorBarSpec | null>(null);
  colorBarRef.current = colorBarSpec;

  const focusAtoms = useMemo(() => (
    xyzAnnotation?.focusZoom ? atoms.filter(a => !a.emphasis) : null
  ), [atoms, xyzAnnotation]);

  // Clear measurement when a new molecule loads, plane-atom picking activates,
  // measurement mode changes, or parent requests clear
  useEffect(() => { setMeasureAtoms([]); }, [atoms]);
  useEffect(() => { if (onPlaneAtomPick) setMeasureAtoms([]); }, [onPlaneAtomPick]);
  useEffect(() => { setMeasureAtoms([]); }, [measurementMode]);
  useEffect(() => { setMeasureAtoms([]); }, [measurementClearTick]);

  // Notify parent of selection count for ControlPanel status
  useEffect(() => {
    onMeasureCountChange?.(measureAtoms.length);
  }, [measureAtoms.length, onMeasureCountChange]);

  const handleAtomClick = (atom: Atom) => {
    // Plane-atom picking has priority
    if (onPlaneAtomPick) {
      onPlaneAtomPick(atom);
      return;
    }
    // Hide-atoms mode: click hides the atom
    if (onAtomHideClick) {
      onAtomHideClick(atom);
      return;
    }
    // Off mode: no measurement updates
    if (measurementMode === 'off') return;

    const need = MEASUREMENT_ATOM_COUNT[measurementMode];
    setMeasureAtoms((prev) => {
      // Toggle off if clicking an already-selected atom
      const existing = prev.findIndex((a) => a.index === atom.index);
      if (existing >= 0) {
        return prev.filter((_, i) => i !== existing);
      }
      // Full: FIFO replacement
      if (prev.length >= need) {
        return [...prev.slice(1), atom];
      }
      return [...prev, atom];
    });
  };

  const [showSavePopup, setShowSavePopup] = useState(false);
  const [saveTransparent, setSaveTransparent] = useState(false);
  const [saveDpi, setSaveDpi] = useState(1);

  // Video recording state
  const [showRecordPopup, setShowRecordPopup] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordProgress, setRecordProgress] = useState(0);
  const [recordLoops, setRecordLoops] = useState(1);
  const [recordRotateCW, setRecordRotateCW] = useState(false);
  const [recordRotateSpeed, setRecordRotateSpeed] = useState(2);
  const [recordTransparent, setRecordTransparent] = useState(false);
  const [pendingVideoBlob, setPendingVideoBlob] = useState<{ blob: Blob; name: string } | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordCancelledRef = useRef(false);
  const exportingRef = useRef(false);

  // Wait N animation frames (for EffectComposer to render post-processed result)
  const waitFrames = (n: number) => new Promise<void>(resolve => {
    let count = 0;
    const tick = () => { if (++count >= n) resolve(); else requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });

  const saveImage = async () => {
    if (exportingRef.current) return;
    exportingRef.current = true;
    const r3f = sceneRef.current;
    if (!r3f) { exportingRef.current = false; return; }
    const { gl, scene, camera } = r3f;
    if (csIndicatorRef.current) csIndicatorRef.current.visible = false;

    // Save original state
    const prevSize = gl.getSize(new THREE.Vector2());
    const prevPixelRatio = gl.getPixelRatio();
    const prevBg = scene.background;
    const prevClearAlpha = gl.getClearAlpha();

    // Apply DPI scale
    const scale = saveDpi;
    if (scale !== 1) {
      gl.setPixelRatio(scale);
      gl.setSize(prevSize.x, prevSize.y);
    }

    let blob: Blob | null = null;

    // HQ mode needs extra frames when DPI scale changes (EffectComposer FBO resize)
    const hqFrames = scale !== 1 ? 4 : 2;

    // The colorbar is a 2D overlay, so it has to be composited onto the WebGL pixels.
    // Needed for a transparent background too, hence the tmp canvas in both branches.
    const cbSpec = colorBarRef.current;
    const composite = async (fill: string | null): Promise<Blob | null> => {
      const srcCanvas = gl.domElement;
      const w = srcCanvas.width;
      const h = srcCanvas.height;
      if (!fill && !cbSpec) {
        return new Promise<Blob | null>((resolve) => srcCanvas.toBlob(resolve, 'image/png'));
      }
      const tmpCanvas = document.createElement('canvas');
      tmpCanvas.width = w;
      tmpCanvas.height = h;
      const ctx = tmpCanvas.getContext('2d');
      if (!ctx) return null;
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fillRect(0, 0, w, h);
      }
      ctx.drawImage(srcCanvas, 0, 0);
      // gl.getSize() is in CSS px, so this recovers the device-pixel scale of the capture
      if (cbSpec) drawColorBar(ctx, w, h, cbSpec, prevSize.x > 0 ? w / prevSize.x : 1);
      return new Promise<Blob | null>((resolve) => tmpCanvas.toBlob(resolve, 'image/png'));
    };

    if (saveTransparent) {
      gl.setClearColor(0x000000, 0);
      scene.background = null;
      if (hqMode) {
        await waitFrames(hqFrames);
      } else {
        gl.render(scene, camera);
      }
      blob = await composite(null);
    } else {
      scene.background = new THREE.Color(bg);
      gl.setClearColor(new THREE.Color(bg), 1);
      if (hqMode) {
        await waitFrames(hqFrames);
      } else {
        gl.render(scene, camera);
      }
      blob = await composite(bg);
    }

    // Restore original state
    scene.background = prevBg;
    gl.setClearAlpha(prevClearAlpha);
    if (scale !== 1) {
      gl.setPixelRatio(prevPixelRatio);
      gl.setSize(prevSize.x, prevSize.y);
    }
    if (csIndicatorRef.current) csIndicatorRef.current.visible = true;
    if (hqMode) {
      await waitFrames(2);
    } else {
      gl.render(scene, camera);
    }

    if (!blob) { exportingRef.current = false; return; }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const pngName = `morbvis_${Date.now()}.png`;
    a.download = pngName;
    a.click();
    URL.revokeObjectURL(url);
    onFileSaved?.(pngName);
    exportingRef.current = false;
  };

  // Check if MediaRecorder is supported
  const canRecord = typeof MediaRecorder !== 'undefined' &&
    (MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ||
     MediaRecorder.isTypeSupported('video/webm;codecs=vp8') ||
     MediaRecorder.isTypeSupported('video/webm'));

  const startRecording = () => {
    if (exportingRef.current) return;
    exportingRef.current = true;
    const canvas = canvasContainerRef.current?.querySelector('canvas');
    if (!canvas) { exportingRef.current = false; return; }
    const r3f = sceneRef.current;
    if (!r3f) { exportingRef.current = false; return; }
    const { gl, scene } = r3f;

    // Determine codec
    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
      ? 'video/webm;codecs=vp9'
      : MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
        ? 'video/webm;codecs=vp8'
        : 'video/webm';

    // Setup background for recording
    const prevBg = scene.background;
    const prevClearAlpha = gl.getClearAlpha();
    if (recordTransparent) {
      scene.background = null;
      gl.setClearColor(0x000000, 0);
    } else {
      scene.background = new THREE.Color(bg);
      gl.setClearColor(new THREE.Color(bg), 1);
    }

    // Hide cross-section indicator during recording
    if (csIndicatorRef.current) csIndicatorRef.current.visible = false;

    // Auto-rotate during recording is driven by <AutoRotate> reading `recording` + recordRotate* state.
    // Duration semantics: matches OrbitControls' autoRotateSpeed convention — speed=2 → 360° in 30s → period = 60/|speed| seconds.
    const durationSec = recordLoops * 60 / recordRotateSpeed;
    const durationMs = durationSec * 1000;

    const stream = canvas.captureStream(30);
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 5_000_000 });
    mediaRecorderRef.current = recorder;
    recordCancelledRef.current = false;
    const chunks: Blob[] = [];

    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };

    recorder.onstop = async () => {
      // Restore state — <AutoRotate> stops automatically once `recording` becomes false.
      if (csIndicatorRef.current) csIndicatorRef.current.visible = true;
      scene.background = prevBg;
      gl.setClearAlpha(prevClearAlpha);
      setRecording(false);
      setRecordProgress(0);
      mediaRecorderRef.current = null;
      exportingRef.current = false;

      if (recordCancelledRef.current || chunks.length === 0) return;

      const blob = new Blob(chunks, { type: mimeType });
      const videoName = `morbvis_${recordLoops}loop_${Date.now()}.webm`;
      setPendingVideoBlob({ blob, name: videoName });
    };

    recorder.start(100); // collect data every 100ms
    setRecording(true);
    setShowRecordPopup(false);

    // Track progress and stop after duration
    const startTime = Date.now();
    const progressInterval = setInterval(() => {
      if (recordCancelledRef.current) {
        clearInterval(progressInterval);
        return;
      }
      const elapsed = Date.now() - startTime;
      setRecordProgress(Math.min(100, Math.round((elapsed / durationMs) * 100)));
      if (elapsed >= durationMs) {
        clearInterval(progressInterval);
        if (recorder.state === 'recording') recorder.stop();
      }
    }, 100);
  };

  const cancelRecording = () => {
    recordCancelledRef.current = true;
    if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
  };

  const saveVideo = async () => {
    if (!pendingVideoBlob) return;
    const { blob, name } = pendingVideoBlob;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
    onFileSaved?.(name);
    setPendingVideoBlob(null);
  };

  // Expose captureImage for batch export
  useImperativeHandle(ref, () => ({
    captureImage: async (dpiScale: number, transparent: boolean): Promise<Blob | null> => {
      const r3f = sceneRef.current;
      if (!r3f) return null;
      const { gl, scene, camera: cam } = r3f;
      // Hide cross-section indicator during PNG capture
      if (csIndicatorRef.current) csIndicatorRef.current.visible = false;

      const prevSize = gl.getSize(new THREE.Vector2());
      const prevPixelRatio = gl.getPixelRatio();
      const prevBg = scene.background;
      const prevClearAlpha = gl.getClearAlpha();

      if (dpiScale !== 1) {
        gl.setPixelRatio(dpiScale);
        gl.setSize(prevSize.x, prevSize.y);
      }

      // Helper: synchronous capture via toDataURL (more reliable than async toBlob)
      const captureToBlob = (srcCanvas: HTMLCanvasElement): Blob => {
        const dataUrl = srcCanvas.toDataURL('image/png');
        const bin = atob(dataUrl.split(',')[1]);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        return new Blob([arr], { type: 'image/png' });
      };

      // HQ mode needs extra frames when DPI scale changes (EffectComposer FBO resize)
      const hqFrames = dpiScale !== 1 ? 4 : 2;

      // Colorbar is a 2D overlay, so it must be composited onto the captured pixels
      const cbSpec = colorBarRef.current;
      const compositeColorBar = (srcCanvas: HTMLCanvasElement, fill: string | null): Blob | null => {
        const w = srcCanvas.width, h = srcCanvas.height;
        const tmpCanvas = document.createElement('canvas');
        tmpCanvas.width = w; tmpCanvas.height = h;
        const ctx = tmpCanvas.getContext('2d');
        if (!ctx) return null;
        if (fill) {
          ctx.fillStyle = fill;
          ctx.fillRect(0, 0, w, h);
        }
        ctx.drawImage(srcCanvas, 0, 0);
        if (cbSpec) {
          // gl.getSize() is in CSS px, so this recovers the device-pixel scale of the capture
          drawColorBar(ctx, w, h, cbSpec, prevSize.x > 0 ? w / prevSize.x : 1);
        }
        return captureToBlob(tmpCanvas);
      };

      let blob: Blob | null = null;
      if (transparent) {
        gl.setClearColor(0x000000, 0);
        scene.background = null;
        if (hqMode) {
          await waitFrames(hqFrames);
        } else {
          gl.render(scene, cam);
        }
        blob = cbSpec
          ? compositeColorBar(gl.domElement, null)
          : captureToBlob(gl.domElement);
      } else {
        scene.background = new THREE.Color(bg);
        gl.setClearColor(new THREE.Color(bg), 1);
        if (hqMode) {
          await waitFrames(hqFrames);
        } else {
          gl.render(scene, cam);
        }
        blob = compositeColorBar(gl.domElement, bg);
      }

      scene.background = prevBg;
      gl.setClearAlpha(prevClearAlpha);
      if (dpiScale !== 1) {
        gl.setPixelRatio(prevPixelRatio);
        gl.setSize(prevSize.x, prevSize.y);
      }
      // Restore cross-section indicator
      if (csIndicatorRef.current) csIndicatorRef.current.visible = true;
      if (hqMode) {
        await waitFrames(2);
      } else {
        gl.render(scene, cam);
      }
      return blob;
    },
  }));

  return (
    <CanvasErrorBoundary>
      <div ref={canvasContainerRef} style={{ width: '100%', height: '100%', position: 'relative' }}>
        <Canvas
          style={{ width: '100%', height: '100%', background: bg }}
          gl={{ preserveDrawingBuffer: true }}
          camera={{ fov: 50, near: 0.1, far: 1000 }}
        >
          <SceneCapture sceneRef={sceneRef} bgColor={bg} />
          <SceneLighting preset={renderSettings.preset} direction={renderSettings.lightDirection} intensity={renderSettings.lightIntensity} />
          <CameraController
            atoms={atoms}
            fitAtoms={focusAtoms}
            viewRequest={viewRequest}
            onViewApplied={() => setViewRequest(null)}
            controlsRef={controlsRef}
          />

          {renderSettings.atomScale > 0 && atoms.map((atom) => (
            <AtomSphere key={atom.index} atom={atom} scale={renderSettings.atomScale}
              showLabel={renderSettings.showAtomLabels} onClick={handleAtomClick}
              atomColors={renderSettings.atomColors} />
          ))}
          {renderSettings.bondScale > 0 && (
            <Bonds atoms={atoms} scale={renderSettings.bondScale} cutoff={renderSettings.bondCutoff ?? 1.3} />
          )}

          {/* Periodic systems: unit-cell wireframe */}
          {pbcCell && showCell && (
            <CellBox cell={pbcCell} repeats={pbcRepeats} />
          )}

          {/* Isosurface meshes — swap roles when AO overlay is active:
               AO becomes the primary solid display; MO becomes the wireframe outline. */}
          {(() => {
            // Use the explicit flag from the parent, not mesh presence: an empty AO overlay
            // (e.g., small-coefficient partial sum below isovalue) must NOT fall back to full MO.
            const aoActive = aoOverlayActive;
            const mainPos = aoActive ? aoPositiveMesh : positiveMesh;
            const mainNeg = aoActive ? aoNegativeMesh : negativeMesh;
            const outlinePos = aoActive && showMOMesh ? positiveMesh : null;
            const outlineNeg = aoActive && showMOMesh ? negativeMesh : null;
            if (!renderSettings.showIsosurface) return null;
            return (
              <>
                {mainPos && mainPos.vertices.length > 0 && (
                  <IsosurfaceObject mesh={mainPos} color={posColor} settings={renderSettings} />
                )}
                {mainNeg && mainNeg.vertices.length > 0 && (
                  <IsosurfaceObject mesh={mainNeg} color={negColor} settings={renderSettings} />
                )}
                {outlinePos && outlinePos.vertices.length > 0 && (
                  <IsosurfaceObject mesh={outlinePos} color={posColor}
                    settings={{ ...renderSettings, surfaceMode: 'wireframe', opacity: 0.3 }} />
                )}
                {outlineNeg && outlineNeg.vertices.length > 0 && (
                  <IsosurfaceObject mesh={outlineNeg} color={negColor}
                    settings={{ ...renderSettings, surfaceMode: 'wireframe', opacity: 0.3 }} />
                )}
              </>
            );
          })()}

          {/* Compare MO (wireframe overlay) — hidden in density mode */}
          {renderSettings.showIsosurface && viewMode !== 'density' && comparePositiveMesh && comparePositiveMesh.vertices.length > 0 && (
            <IsosurfaceObject mesh={comparePositiveMesh} color={posColor}
              settings={{ ...renderSettings, surfaceMode: 'wireframe', opacity: 0.35 }} />
          )}
          {renderSettings.showIsosurface && viewMode !== 'density' && compareNegativeMesh && compareNegativeMesh.vertices.length > 0 && (
            <IsosurfaceObject mesh={compareNegativeMesh} color={negColor}
              settings={{ ...renderSettings, surfaceMode: 'wireframe', opacity: 0.35 }} />
          )}


          {/* Cross-section indicator (hidden during PNG export) */}
          {crossSection?.enabled && gridInfo && (
            <group ref={csIndicatorRef}>
              <CrossSectionIndicator
                grid={gridInfo}
                plane={crossSection.plane}
                position={crossSection.position}
                atomPlane={atomPlane}
              />
            </group>
          )}

          {/* Distance / angle / torsion measurement (hidden while plane-atom picking is active) */}
          {!onPlaneAtomPick && measurementMode !== 'off' && measureAtoms.length > 0 && (
            <MeasurementOverlay atoms={measureAtoms} mode={measurementMode} />
          )}

          {/* Highlight atoms picked for cross-section plane definition */}
          {(crossSection?.plane === 'atoms' || crossSection?.plane === 'bond') && crossSection.planeAtoms.length > 0 && (
            <PlaneAtomsHighlight
              atoms={atoms.filter((a) => crossSection.planeAtoms.includes(a.index))}
            />
          )}

          {/* TrackballControls: horizontal drag = yaw around screen-Y, vertical = pitch around
              screen-X — matches PyMOL/ChimeraX/VMD conventions. camera.up is free (not world-Y-locked).
              autoRotate is not built-in; it's driven manually by <AutoRotate>. */}
          <TrackballControls
            ref={controlsRef}
            rotateSpeed={3}
            zoomSpeed={1.2}
            panSpeed={0.8}
            staticMoving={false}
            dynamicDampingFactor={0.1}
          />
          <AutoRotate
            controlsRef={controlsRef}
            active={showRecordPopup || recording || autoRotate}
            speed={
              (showRecordPopup || recording)
                ? (recordRotateCW ? recordRotateSpeed : -recordRotateSpeed)
                : (rotateCW ? rotateSpeed : -rotateSpeed)
            }
          />
          <HQEffects enabled={hqMode ?? false} ssaoIntensity={ssaoIntensity} />
        </Canvas>

        {/* Scalar colorbar (annotated XYZ) — also composited into exported PNGs */}
        {colorBarSpec && <ColorBarOverlay spec={colorBarSpec} />}

        {/* View controls & save button */}
        <div style={{
          position: 'absolute',
          top: 8,
          right: 8,
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
        }}>
          <div style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
            background: 'rgba(0,0,0,0.35)',
            borderRadius: 6,
            padding: 3,
          }}>
            {VIEW_BUTTONS.map((v) => (
              <button
                key={v.value}
                onClick={() => setViewRequest(v.value)}
                title={v.title}
                style={{
                  width: 28,
                  height: 28,
                  border: 'none',
                  borderRadius: 4,
                  background: 'rgba(255,255,255,0.12)',
                  color: '#fff',
                  fontSize: v.value === 'reset' ? 16 : 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {v.label}
              </button>
            ))}
          </div>
          <div style={{ position: 'relative' }}>
            <button
              onClick={() => setShowSavePopup((v) => !v)}
              title={t('viewer.save')}
              style={{
                width: 28,
                height: 28,
                border: 'none',
                borderRadius: 6,
                background: showSavePopup ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.35)',
                color: '#fff',
                fontSize: 14,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 3,
              }}
            >
              {'\u2B07'}
            </button>
            {showSavePopup && (
              <div style={{
                position: 'absolute',
                top: 0,
                right: 34,
                background: 'rgba(0,0,0,0.7)',
                borderRadius: 6,
                padding: '8px 10px',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                whiteSpace: 'nowrap',
                minWidth: 150,
              }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#fff', fontSize: 11, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={saveTransparent}
                    onChange={(e) => setSaveTransparent(e.target.checked)}
                    style={{ accentColor: '#4488ff' }}
                  />
                  {t('viewer.transparentBg')}
                </label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ color: '#fff', fontSize: 11 }}>DPI</span>
                  <select
                    value={saveDpi}
                    onChange={(e) => setSaveDpi(Number(e.target.value))}
                    style={{
                      background: 'rgba(255,255,255,0.15)',
                      color: '#fff',
                      border: 'none',
                      borderRadius: 3,
                      padding: '2px 4px',
                      fontSize: 11,
                      cursor: 'pointer',
                    }}
                  >
                    <option value={1} style={{ color: '#000' }}>1x</option>
                    <option value={2} style={{ color: '#000' }}>2x</option>
                    <option value={3} style={{ color: '#000' }}>3x</option>
                    <option value={4} style={{ color: '#000' }}>4x</option>
                  </select>
                </div>
                <button
                  onClick={() => { setShowSavePopup(false); saveImage(); }}
                  style={{
                    border: 'none',
                    borderRadius: 4,
                    background: '#4488ff',
                    color: '#fff',
                    fontSize: 11,
                    fontWeight: 700,
                    padding: '4px 8px',
                    cursor: 'pointer',
                  }}
                >
                  {t('viewer.savePng')}
                </button>
              </div>
            )}
          </div>
          {/* Record video button */}
          <div style={{ position: 'relative' }}>
            <button
              onClick={() => {
                if (recording) {
                  cancelRecording();
                } else if (canRecord) {
                  setShowRecordPopup((v) => {
                    if (!v) setAutoRotate(false); // close auto-rotate when opening record popup
                    return !v;
                  });
                } else {
                  alert(t('viewer.notSupported'));
                }
              }}
              title={recording ? t('viewer.recordCancel') : t('viewer.record')}
              style={{
                width: 28,
                height: 28,
                border: 'none',
                borderRadius: 6,
                background: recording ? 'rgba(255,50,50,0.7)' : showRecordPopup ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.35)',
                color: '#fff',
                fontSize: 14,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 3,
                animation: recording ? 'pulse 1s infinite' : undefined,
              }}
            >
              {recording ? '\u23F9' : '\u23FA'}
            </button>
            {showRecordPopup && !recording && (
              <div style={{
                position: 'absolute',
                top: 0,
                right: 34,
                background: 'rgba(0,0,0,0.7)',
                borderRadius: 6,
                padding: '8px 10px',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                whiteSpace: 'nowrap',
                minWidth: 150,
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ color: '#fff', fontSize: 11 }}>{t('viewer.rotations')}</span>
                  <select
                    value={recordLoops}
                    onChange={(e) => setRecordLoops(Number(e.target.value))}
                    style={{
                      background: 'rgba(255,255,255,0.15)',
                      color: '#fff',
                      border: 'none',
                      borderRadius: 3,
                      padding: '2px 4px',
                      fontSize: 11,
                      cursor: 'pointer',
                    }}
                  >
                    <option value={1} style={{ color: '#000' }}>1</option>
                    <option value={2} style={{ color: '#000' }}>2</option>
                    <option value={3} style={{ color: '#000' }}>3</option>
                    <option value={5} style={{ color: '#000' }}>5</option>
                  </select>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ color: '#fff', fontSize: 11 }}>{t('viewer.direction')}</span>
                  <button
                    onClick={() => setRecordRotateCW((v) => !v)}
                    title={recordRotateCW ? t('viewer.switchCCW') : t('viewer.switchCW')}
                    style={{
                      width: 24, height: 24, border: 'none', borderRadius: 4,
                      background: 'rgba(255,255,255,0.15)', color: '#fff',
                      fontSize: 13, cursor: 'pointer',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}
                  >
                    {recordRotateCW ? '\u21BB' : '\u21BA'}
                  </button>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ color: '#fff', fontSize: 11 }}>{t('viewer.speed')}</span>
                  <input
                    type="range"
                    min={0.5} max={20} step={0.5}
                    value={recordRotateSpeed}
                    onChange={(e) => setRecordRotateSpeed(parseFloat(e.target.value))}
                    title={`${recordRotateSpeed}`}
                    style={{ width: 60, accentColor: '#fff' }}
                  />
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#fff', fontSize: 11, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={recordTransparent}
                    onChange={(e) => setRecordTransparent(e.target.checked)}
                    style={{ accentColor: '#4488ff' }}
                  />
                  {t('viewer.transparentBg')}
                </label>
                <button
                  onClick={startRecording}
                  style={{
                    border: 'none',
                    borderRadius: 4,
                    background: '#ff4444',
                    color: '#fff',
                    fontSize: 11,
                    fontWeight: 700,
                    padding: '4px 8px',
                    cursor: 'pointer',
                  }}
                >
                  {t('viewer.startRecord')} ({Math.round(recordLoops * 60 / recordRotateSpeed)}s)
                </button>
              </div>
            )}
            {recording && (
              <div style={{
                position: 'absolute',
                top: 0,
                right: 34,
                background: 'rgba(0,0,0,0.7)',
                borderRadius: 6,
                padding: '6px 10px',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                whiteSpace: 'nowrap',
              }}>
                <div style={{
                  width: 60,
                  height: 4,
                  background: 'rgba(255,255,255,0.2)',
                  borderRadius: 2,
                  overflow: 'hidden',
                }}>
                  <div style={{
                    width: `${recordProgress}%`,
                    height: '100%',
                    background: '#ff4444',
                    transition: 'width 0.1s',
                  }} />
                </div>
                <span style={{ color: '#fff', fontSize: 10 }}>{recordProgress}%</span>
              </div>
            )}
            {pendingVideoBlob && !recording && (
              <div style={{
                position: 'absolute',
                top: 0,
                right: 34,
                background: 'rgba(0,0,0,0.7)',
                borderRadius: 6,
                padding: '4px 8px',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                whiteSpace: 'nowrap',
              }}>
                <button
                  onClick={saveVideo}
                  style={{
                    border: 'none',
                    borderRadius: 4,
                    background: '#4488ff',
                    color: '#fff',
                    fontSize: 11,
                    padding: '3px 10px',
                    cursor: 'pointer',
                  }}
                >
                  {t('viewer.saveVideo')}
                </button>
                <button
                  onClick={() => setPendingVideoBlob(null)}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: 'rgba(255,255,255,0.6)',
                    fontSize: 14,
                    cursor: 'pointer',
                    padding: 0,
                    lineHeight: 1,
                  }}
                  title="Dismiss"
                >
                  ✕
                </button>
              </div>
            )}
          </div>
          <div style={{ position: 'relative' }}>
            <button
              onClick={() => { setAutoRotate((r) => !r); setShowRecordPopup(false); }}
              title={autoRotate ? t('viewer.stopRotate') : t('viewer.autoRotate')}
              style={{
                width: 28,
                height: 28,
                border: 'none',
                borderRadius: 6,
                background: autoRotate ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.35)',
                color: '#fff',
                fontSize: 14,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 3,
              }}
            >
              {'\u27F3'}
            </button>
            {autoRotate && !showRecordPopup && !recording && (
              <div style={{
                position: 'absolute',
                top: 0,
                right: 34,
                background: 'rgba(0,0,0,0.6)',
                borderRadius: 6,
                padding: '6px 8px',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                whiteSpace: 'nowrap',
              }}>
                <button
                  onClick={() => setRotateCW((v) => !v)}
                  title={rotateCW ? t('viewer.switchCCW') : t('viewer.switchCW')}
                  style={{
                    width: 24, height: 24, border: 'none', borderRadius: 4,
                    background: 'rgba(255,255,255,0.15)', color: '#fff',
                    fontSize: 13, cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}
                >
                  {rotateCW ? '\u21BB' : '\u21BA'}
                </button>
                <input
                  type="range"
                  min={0.5} max={20} step={0.5}
                  value={rotateSpeed}
                  onChange={(e) => setRotateSpeed(parseFloat(e.target.value))}
                  title={`Speed: ${rotateSpeed}`}
                  style={{ width: 60, accentColor: '#fff' }}
                />
              </div>
            )}
          </div>
          <button
            onClick={() => {
              const el = canvasContainerRef.current;
              if (!el) return;
              if (document.fullscreenElement) {
                document.exitFullscreen();
              } else {
                el.requestFullscreen();
              }
            }}
            title={t('viewer.fullscreen')}
            style={{
              width: 28,
              height: 28,
              border: 'none',
              borderRadius: 6,
              background: 'rgba(0,0,0,0.35)',
              color: '#fff',
              fontSize: 14,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 3,
            }}
          >
            {'\u26F6'}
          </button>
          {measureAtoms.length > 0 && (
            <button
              onClick={() => setMeasureAtoms([])}
              title={t('viewer.clearMeasure')}
              style={{
                width: 28,
                height: 28,
                border: 'none',
                borderRadius: 6,
                background: 'rgba(255,200,0,0.5)',
                color: '#fff',
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 3,
              }}
            >
              {'\u00D7'}
            </button>
          )}
        </div>

        {/* Hide-atoms hint */}
        {!onPlaneAtomPick && onAtomHideClick && (
          <div style={{
            position: 'absolute', bottom: 8, left: 8,
            fontSize: 11, color: '#fff', background: 'rgba(0,0,0,0.6)',
            borderRadius: 4, padding: '3px 8px', fontWeight: 600,
          }}>
            {t('viewer.hideHint')}
          </div>
        )}

        {/* Measurement hint (mode-based) */}
        {!onPlaneAtomPick && !onAtomHideClick && measurementMode !== 'off' && (() => {
          const need = MEASUREMENT_ATOM_COUNT[measurementMode];
          const have = measureAtoms.length;
          const label = measurementMode === 'distance' ? t('measure.distance')
            : measurementMode === 'angle' ? t('measure.angle')
            : t('measure.torsion');
          return (
            <div style={{
              position: 'absolute', bottom: 8, left: 8,
              fontSize: 11, color: '#fff', background: 'rgba(0,0,0,0.6)',
              borderRadius: 4, padding: '3px 8px', fontWeight: 600,
            }}>
              {have < need
                ? `${label}: click ${need} atoms (${have}/${need})`
                : `${label}: click an atom to revise`}
            </div>
          );
        })()}

        {/* Plane-pick hint */}
        {onPlaneAtomPick && (() => {
          const need = crossSection?.plane === 'bond' ? 2 : 3;
          const have = crossSection?.planeAtoms.length ?? 0;
          const role = crossSection?.plane === 'bond' ? 'define normal' : 'define plane';
          return (
            <div style={{
              position: 'absolute', bottom: 8, left: 8,
              fontSize: 11, color: '#001520', background: 'rgba(0,229,255,0.85)',
              borderRadius: 4, padding: '3px 8px', fontWeight: 600,
            }}>
              {have < need
                ? `Pick ${need} atoms to ${role} (${have}/${need})`
                : `Plane defined — click an atom to revise`}
            </div>
          );
        })()}
      </div>
    </CanvasErrorBoundary>
  );
});
