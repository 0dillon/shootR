// Polished Three.js 3D FPS weapon viewmodel renderer (transparent WebGL overlay).
// Compact lower-right framing, realistic per-part PBR materials (blued steel, satin metal,
// matte stippled polymer, oiled walnut grain), vertex-derived exact barrel muzzle anchor,
// organic multi-plane fiery muzzle flash + dynamic muzzle lighting + rising gunsmoke.

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export type WeaponKind = 'pistol' | 'tommy' | 'none';

const BASE = `${import.meta.env.BASE_URL}assets/`;
const MODELS: Record<'pistol' | 'tommy', string> = {
  pistol: `${BASE}gun-pistol.glb`,
  tommy: `${BASE}gun-tommy.glb`,
};

interface LoadedWeapon {
  group: THREE.Group;
  muzzleLocal: THREE.Vector3;
  ejectLocal: THREE.Vector3;
}

/** Procedural 256x256 brushed gunmetal micro-bump texture. */
function makeBrushedMetalBump(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#808080';
  g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y++) {
    const v = 116 + Math.floor(Math.random() * 24);
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(0, y, 256, 1);
  }
  for (let i = 0; i < 180; i++) {
    const v = Math.random() < 0.5 ? 92 : 162;
    g.fillStyle = `rgba(${v},${v},${v},0.35)`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 30 + Math.random() * 80, 1);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

/** Procedural 128x128 tactical polymer stipple bump texture. */
function makeStippleBump(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#808080';
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 2400; i++) {
    const v = 70 + Math.floor(Math.random() * 115);
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(Math.random() * 128, Math.random() * 128, 2, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  return tex;
}

/** Procedural 256x256 warm oiled walnut wood grain texture. */
function makeWalnutTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#5c331b';
  g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 2) {
    const wave = Math.sin(y * 0.14) * 14 + Math.cos(y * 0.05) * 9;
    const r = Math.min(255, Math.max(40, Math.round(92 + wave + (Math.random() - 0.5) * 10)));
    const gr = Math.min(255, Math.max(20, Math.round(50 + wave * 0.55)));
    const b = Math.min(255, Math.max(10, Math.round(25 + wave * 0.3)));
    g.fillStyle = `rgb(${r},${gr},${b})`;
    g.fillRect(0, y, 256, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  return tex;
}

/** Organic fiery radial starburst texture for the front-facing muzzle flash. */
function makeFrontFlashTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d')!;
  const cx = 128;
  const cy = 128;

  // Soft outer orange heat bloom
  const bloom = g.createRadialGradient(cx, cy, 4, cx, cy, 122);
  bloom.addColorStop(0, 'rgba(255, 252, 232, 1)');
  bloom.addColorStop(0.18, 'rgba(255, 212, 110, 0.92)');
  bloom.addColorStop(0.45, 'rgba(255, 118, 28, 0.42)');
  bloom.addColorStop(1, 'rgba(255, 60, 0, 0)');
  g.fillStyle = bloom;
  g.fillRect(0, 0, 256, 256);

  // Asymmetric jagged organic flame rays
  g.save();
  g.translate(cx, cy);
  const rays = [
    { a: 0.05, len: 112, w: 18 },
    { a: 0.72, len: 74, w: 13 },
    { a: 1.52, len: 105, w: 16 },
    { a: 2.38, len: 68, w: 12 },
    { a: 3.18, len: 116, w: 17 },
    { a: 3.92, len: 72, w: 12 },
    { a: 4.76, len: 102, w: 16 },
    { a: 5.54, len: 78, w: 13 },
  ];
  for (const r of rays) {
    g.save();
    g.rotate(r.a);
    const rg = g.createLinearGradient(0, 0, r.len, 0);
    rg.addColorStop(0, 'rgba(255, 250, 225, 0.95)');
    rg.addColorStop(0.42, 'rgba(255, 168, 48, 0.72)');
    rg.addColorStop(1, 'rgba(255, 72, 10, 0)');
    g.fillStyle = rg;
    g.beginPath();
    g.moveTo(0, -r.w * 0.6);
    g.quadraticCurveTo(r.len * 0.55, -r.w * 0.25, r.len, 0);
    g.quadraticCurveTo(r.len * 0.55, r.w * 0.25, 0, r.w * 0.6);
    g.closePath();
    g.fill();
    g.restore();
  }
  g.restore();

  // White-hot ignition center
  const core = g.createRadialGradient(cx, cy, 2, cx, cy, 34);
  core.addColorStop(0, 'rgba(255, 255, 255, 1)');
  core.addColorStop(0.55, 'rgba(255, 240, 185, 0.9)');
  core.addColorStop(1, 'rgba(255, 180, 60, 0)');
  g.fillStyle = core;
  g.beginPath();
  g.arc(cx, cy, 34, 0, Math.PI * 2);
  g.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Elongated forward-shooting supersonic flame plume texture (horizontal & vertical crossed planes). */
function makeSidePlumeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const g = c.getContext('2d')!;

  // Flame shoots from left (x=14, barrel bore) to right (x=245, flame tip)
  const flame = g.createLinearGradient(12, 64, 246, 64);
  flame.addColorStop(0, 'rgba(255, 255, 245, 0.98)');
  flame.addColorStop(0.22, 'rgba(255, 224, 128, 0.92)');
  flame.addColorStop(0.58, 'rgba(255, 125, 28, 0.58)');
  flame.addColorStop(1, 'rgba(255, 55, 0, 0)');

  g.fillStyle = flame;
  g.beginPath();
  g.moveTo(12, 64);
  g.quadraticCurveTo(56, 22, 138, 34);
  g.quadraticCurveTo(204, 46, 246, 64);
  g.quadraticCurveTo(204, 82, 138, 94);
  g.quadraticCurveTo(56, 106, 12, 64);
  g.closePath();
  g.fill();

  // Inner white-hot supersonic gas core
  const inner = g.createLinearGradient(12, 64, 155, 64);
  inner.addColorStop(0, 'rgba(255, 255, 255, 1)');
  inner.addColorStop(0.5, 'rgba(255, 245, 200, 0.85)');
  inner.addColorStop(1, 'rgba(255, 180, 60, 0)');
  g.fillStyle = inner;
  g.beginPath();
  g.moveTo(12, 64);
  g.quadraticCurveTo(52, 44, 150, 64);
  g.quadraticCurveTo(52, 84, 12, 64);
  g.closePath();
  g.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Find the exact 3D barrel tip by averaging vertices at the forwardmost -Z tip of the gun. */
function detectMuzzleLocal(root: THREE.Object3D, box: THREE.Box3): THREE.Vector3 {
  const minZ = box.min.z;
  const thresh = minZ + Math.max(0.025, (box.max.z - box.min.z) * 0.045);
  const v = new THREE.Vector3();
  let sumX = 0;
  let sumY = 0;
  let maxY = -Infinity;
  let count = 0;

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const pos = obj.geometry?.attributes?.position;
    if (!pos) return;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
      if (v.z <= thresh) {
        sumX += v.x;
        sumY += v.y;
        if (v.y > maxY) maxY = v.y;
        count++;
      }
    }
  });

  if (count === 0) {
    return new THREE.Vector3(0, box.max.y * 0.45, minZ);
  }
  const avgX = sumX / count;
  const avgY = sumY / count;
  // Slightly favor upper bore centerline (excluding any lower rail/foregrip near the tip)
  const boreY = avgY * 0.65 + maxY * 0.35 - 0.015;
  return new THREE.Vector3(avgX, boreY, minZ - 0.015);
}

export class Weapon3DView {
  private canvas: HTMLCanvasElement | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private pivot: THREE.Group | null = null;
  private weapons: Partial<Record<'pistol' | 'tommy', LoadedWeapon>> = {};
  private muzzleLight: THREE.PointLight | null = null;
  private flashGroup: THREE.Group | null = null;
  private flashMaterials: THREE.MeshBasicMaterial[] = [];

  private metalBump: THREE.CanvasTexture | null = null;
  private stippleBump: THREE.CanvasTexture | null = null;
  private walnutTex: THREE.CanvasTexture | null = null;

  private kind: WeaponKind = 'none';
  private recoil = 0;
  private recoilRoll = 0;
  private lastShotAt = -Infinity;
  private equipProgress = 1;
  private curYaw = 0;
  private curPitch = 0;
  private curOffX = 0;
  private curOffY = 0;
  private initialized = false;
  private lastRenderAt = 0;
  private tmpVec = new THREE.Vector3();

  constructor(canvasId = 'weapon3d') {
    if (typeof document === 'undefined') return;
    const el = document.getElementById(canvasId);
    if (!(el instanceof HTMLCanvasElement)) return;
    this.canvas = el;
    try {
      this.init(el);
    } catch {
      this.renderer = null;
    }
  }

  get available(): boolean {
    return this.initialized && this.renderer !== null;
  }

  private init(canvas: HTMLCanvasElement): void {
    const isMobile = Math.min(window.innerWidth, window.innerHeight) < 600;
    const renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: !isMobile,
      powerPreference: 'high-performance',
    });
    // On mobile, cap WebGL pixelRatio to 1 so Three.js doesn't starve MediaPipe's GPU delegate.
    renderer.setPixelRatio(isMobile ? 1 : Math.min(2, window.devicePixelRatio || 1));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    // 58° natural FPS viewmodel FOV (sleek perspective, never bulky or magnified)
    const camera = new THREE.PerspectiveCamera(58, Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight), 0.05, 20);
    camera.position.set(0, 0, 0);

    // Balanced indoor-range directional lighting (preserves dark gunmetal contrast)
    const hemi = new THREE.HemisphereLight(0xeef2fa, 0x2a2724, 0.85);
    scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff5e6, 1.9);
    key.position.set(1.6, 3.0, 2.2);
    scene.add(key);

    const rim = new THREE.DirectionalLight(0x9ec0f5, 1.05);
    rim.position.set(-2.6, 1.6, -1.4);
    scene.add(rim);

    const pivot = new THREE.Group();
    scene.add(pivot);

    // Dynamic fiery orange point light right at the 3D barrel tip
    const muzzleLight = new THREE.PointLight(0xff8c28, 0, 4.5, 1.8);
    pivot.add(muzzleLight);

    // Realistic organic multi-plane fiery muzzle flash (front star + crossed forward flame jets)
    const flashGroup = new THREE.Group();
    const frontTex = makeFrontFlashTexture();
    const plumeTex = makeSidePlumeTexture();

    const frontMat = new THREE.MeshBasicMaterial({
      map: frontTex,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const plumeMat = new THREE.MeshBasicMaterial({
      map: plumeTex,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.flashMaterials = [frontMat, plumeMat];

    // Front radial starburst facing the camera/downrange
    const frontPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.24), frontMat);
    frontPlane.position.set(0, 0, -0.02);
    flashGroup.add(frontPlane);

    // Two crossed side-plume planes extending straight forward along -Z
    const plumeGeo = new THREE.PlaneGeometry(0.3, 0.13);
    plumeGeo.translate(0.14, 0, 0); // anchor bore at local x=0, flame extends along +X

    const plumeH = new THREE.Mesh(plumeGeo, plumeMat);
    plumeH.rotation.y = Math.PI / 2; // (x, y, 0) -> (0, y, -x) straight forward along -Z
    flashGroup.add(plumeH);

    const plumeV = new THREE.Mesh(plumeGeo, plumeMat);
    // Default Euler 'XYZ' applies X first: (x, y, 0) -> (x, 0, y), then Y -> (y, 0, -x) straight along -Z!
    plumeV.rotation.x = Math.PI / 2;
    plumeV.rotation.y = Math.PI / 2;
    flashGroup.add(plumeV);

    flashGroup.visible = false;
    pivot.add(flashGroup);

    this.metalBump = makeBrushedMetalBump();
    this.stippleBump = makeStippleBump();
    this.walnutTex = makeWalnutTexture();

    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.pivot = pivot;
    this.muzzleLight = muzzleLight;
    this.flashGroup = flashGroup;
    this.initialized = true;

    this.resize(window.innerWidth, window.innerHeight);
    this.loadModel('pistol');
    this.loadModel('tommy');
  }

  private styleMaterial(meshName: string, mat: THREE.MeshStandardMaterial): void {
    const key = meshName.toLowerCase();
    if (key.includes('wood')) {
      mat.color.setHex(0xffffff);
      mat.map = this.walnutTex;
      mat.bumpMap = this.walnutTex;
      mat.bumpScale = 0.004;
      mat.metalness = 0.05;
      mat.roughness = 0.56;
      mat.envMapIntensity = 0.4;
    } else if (key.includes('black')) {
      mat.color.setHex(0x16181d);
      mat.bumpMap = this.stippleBump;
      mat.bumpScale = 0.003;
      mat.metalness = 0.14;
      mat.roughness = 0.78;
      mat.envMapIntensity = 0.4;
    } else if (key.includes('darkmetal')) {
      mat.color.setHex(0x232730);
      mat.bumpMap = this.metalBump;
      mat.bumpScale = 0.0025;
      mat.metalness = 0.82;
      mat.roughness = 0.34;
      mat.envMapIntensity = 0.85;
    } else if (key.includes('grey') || key.includes('gray')) {
      mat.color.setHex(0x2c313b);
      mat.bumpMap = this.stippleBump;
      mat.bumpScale = 0.0025;
      mat.metalness = 0.45;
      mat.roughness = 0.52;
      mat.envMapIntensity = 0.65;
    } else if (key.includes('lightmetal')) {
      mat.color.setHex(0x6e7787);
      mat.bumpMap = this.metalBump;
      mat.bumpScale = 0.002;
      mat.metalness = 0.9;
      mat.roughness = 0.26;
      mat.envMapIntensity = 1.05;
    } else {
      // Default machined gunmetal steel ('Metal' etc.)
      mat.color.setHex(0x373e4b);
      mat.bumpMap = this.metalBump;
      mat.bumpScale = 0.0022;
      mat.metalness = 0.86;
      mat.roughness = 0.3;
      mat.envMapIntensity = 0.95;
    }
    mat.needsUpdate = true;
  }

  private loadModel(kind: 'pistol' | 'tommy'): void {
    const loader = new GLTFLoader();
    loader.load(
      MODELS[kind],
      (gltf) => {
        const root = gltf.scene;
        root.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            const name = obj.name || obj.parent?.name || '';
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            const styled = mats.map((m) => {
              if (m instanceof THREE.MeshStandardMaterial) {
                const clone = m.clone();
                this.styleMaterial(name, clone);
                return clone;
              }
              return m;
            });
            obj.material = Array.isArray(obj.material) ? styled : styled[0];
          }
        });

        // Orient longest horizontal axis straight forward along -Z and apply sleek FPS scale
        const rawBox = new THREE.Box3().setFromObject(root);
        const rawSize = new THREE.Vector3();
        rawBox.getSize(rawSize);

        if (rawSize.x > rawSize.z) {
          root.rotation.y = Math.PI / 2;
        } else {
          root.rotation.y = Math.PI;
        }
        const maxDim = Math.max(rawSize.x, rawSize.y, rawSize.z) || 1;
        // Compact, realistic FPS viewmodel proportions (never chunky or blocking targets)
        const targetLen = kind === 'tommy' ? 0.92 : 0.56;
        root.scale.setScalar(targetLen / maxDim);

        // Center cleanly in wrapper after rotation & scale
        root.updateMatrixWorld(true);
        const normBox = new THREE.Box3().setFromObject(root);
        const normCenter = new THREE.Vector3();
        normBox.getCenter(normCenter);
        root.position.sub(normCenter);
        root.updateMatrixWorld(true);

        const centeredBox = new THREE.Box3().setFromObject(root);
        const muzzleLocal = detectMuzzleLocal(root, centeredBox);
        const ejectLocal = new THREE.Vector3(
          muzzleLocal.x + 0.055,
          muzzleLocal.y + 0.015,
          muzzleLocal.z * 0.25,
        );

        const wrapper = new THREE.Group();
        wrapper.add(root);
        wrapper.visible = this.kind === kind;
        this.weapons[kind] = { group: wrapper, muzzleLocal, ejectLocal };
        this.pivot?.add(wrapper);
      },
      undefined,
      () => {
        /* graceful fallback */
      },
    );
  }

  resize(w: number, h: number): void {
    if (!this.renderer || !this.camera || w <= 0 || h <= 0) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setWeapon(kind: WeaponKind): void {
    if (this.kind === kind) return;
    this.kind = kind;
    this.equipProgress = 0;
    if (this.canvas) this.canvas.hidden = kind === 'none';
    if (this.weapons.pistol) this.weapons.pistol.group.visible = kind === 'pistol';
    if (this.weapons.tommy) this.weapons.tommy.group.visible = kind === 'tommy';
    if (kind === 'none' && this.renderer && this.scene && this.camera) {
      this.renderer.clear();
    }
  }

  /** Project the exact 3D barrel muzzle & ejection port into 2D screen pixels for synced tracers & brass shells. */
  getAnchors(w: number, h: number): { muzzleX: number; muzzleY: number; ejectX: number; ejectY: number } | null {
    if (!this.camera || !this.pivot || this.kind === 'none') return null;
    const wp = this.weapons[this.kind];
    if (!wp) return null;

    this.pivot.updateMatrixWorld(true);
    const proj = (local: THREE.Vector3) => {
      this.tmpVec.copy(local).applyMatrix4(this.pivot!.matrixWorld).project(this.camera!);
      return {
        x: (this.tmpVec.x * 0.5 + 0.5) * w,
        y: (-this.tmpVec.y * 0.5 + 0.5) * h,
      };
    };
    const m = proj(wp.muzzleLocal);
    const e = proj(wp.ejectLocal);
    return { muzzleX: m.x, muzzleY: m.y, ejectX: e.x, ejectY: e.y };
  }

  triggerShot(now: number, kickStrength = 1): void {
    this.lastShotAt = now;
    this.recoil = Math.min(1.25, this.recoil + 0.78 * kickStrength);
    this.recoilRoll = (Math.random() - 0.5) * 0.1 * kickStrength;
    if (this.flashGroup) {
      // Random roll every shot so full-auto bursts flicker organically
      this.flashGroup.rotation.z = Math.random() * Math.PI * 2;
      const baseScale = this.kind === 'tommy' ? 1.05 : 0.85;
      this.flashGroup.scale.setScalar(baseScale * (0.85 + Math.random() * 0.32));
    }
  }

  render(dt: number, now: number, w: number, h: number, aimX: number, aimY: number): void {
    if (!this.renderer || !this.scene || !this.camera || !this.pivot || this.kind === 'none') return;

    const nx = (aimX / Math.max(1, w)) * 2 - 1;
    const ny = -((aimY / Math.max(1, h)) * 2 - 1);

    const smooth = 1 - Math.exp(-16 * dt);
    this.equipProgress = Math.min(1, this.equipProgress + dt * 5);
    const equipDrop = Math.pow(1 - this.equipProgress, 2) * 0.42;

    const targetYaw = -nx * 0.34 + 0.16;
    const targetPitch = ny * 0.24 + 0.03;
    const targetOffX = nx * 0.16;
    const targetOffY = ny * 0.08;

    this.curYaw += (targetYaw - this.curYaw) * smooth;
    this.curPitch += (targetPitch - this.curPitch) * smooth;
    this.curOffX += (targetOffX - this.curOffX) * smooth;
    this.curOffY += (targetOffY - this.curOffY) * smooth;

    this.recoil *= Math.exp(-16 * dt);
    this.recoilRoll *= Math.exp(-15 * dt);

    // Subtle idle breathing sway
    const bobX = Math.sin(now * 0.0022) * 0.007;
    const bobY = Math.cos(now * 0.0044) * 0.005;

    const isTommy = this.kind === 'tommy';
    // Scale horizontal offset & depth on narrow portrait mobile screens so the 3D gun never clips off the right edge
    const aspect = w / Math.max(1, h);
    const portraitScale = Math.min(1, aspect / 1.05);
    const baseX = (isTommy ? 0.50 : 0.42) * (0.45 + 0.55 * portraitScale);
    const baseY = (isTommy ? -0.45 : -0.39) - (1 - portraitScale) * 0.14;
    const baseZ = (isTommy ? -1.18 : -0.96) - (1 - portraitScale) * 0.28;

    this.pivot.position.set(
      baseX + this.curOffX + bobX,
      baseY + this.curOffY + bobY - equipDrop + this.recoil * 0.025,
      baseZ + this.recoil * (isTommy ? 0.085 : 0.105),
    );
    this.pivot.rotation.set(
      this.curPitch + this.recoil * (isTommy ? 0.11 : 0.24),
      this.curYaw,
      -0.04 + this.recoilRoll,
    );

    // Lock organic muzzle flash & warm dynamic PointLight onto exact detected barrel tip
    const wp = this.weapons[this.kind];
    const flashDur = 62;
    const flashAge = now - this.lastShotAt;
    const flashOn = wp !== undefined && flashAge >= 0 && flashAge < flashDur;
    if (this.flashGroup) {
      this.flashGroup.visible = flashOn;
      if (wp && flashOn) {
        const t = flashAge / flashDur;
        this.flashGroup.position.copy(wp.muzzleLocal);
        // Snappy ignition flash (bright 0..0.35 -> warm rapid fade 0.35..1.0)
        const alpha = t < 0.3 ? 1 : Math.pow(1 - (t - 0.3) / 0.7, 1.5);
        const expand = 0.85 + t * 0.35;
        this.flashGroup.scale.setScalar((isTommy ? 1.05 : 0.82) * expand);
        for (const m of this.flashMaterials) {
          m.opacity = alpha;
          // Shift color from blazing white-gold ignition to hot orange-amber tail
          m.color.setRGB(1, Math.max(0.58, 1 - t * 0.45), Math.max(0.25, 1 - t * 0.85));
        }
      }
    }
    if (this.muzzleLight && wp) {
      this.muzzleLight.position.set(wp.muzzleLocal.x, wp.muzzleLocal.y + 0.04, wp.muzzleLocal.z - 0.06);
      this.muzzleLight.intensity = flashOn ? 24 * Math.pow(1 - flashAge / flashDur, 1.4) : 0;
    }

    // On mobile, throttle 3D WebGL gun redraws to ~24 fps (unless a muzzle flash is active)
    // so MediaPipe and iOS screen recording aren't starved for GPU time.
    const isMobile = Math.min(w, h) < 600;
    if (isMobile && !flashOn && now - this.lastRenderAt < 42) return;
    this.lastRenderAt = now;
    this.renderer.render(this.scene, this.camera);
  }
}
