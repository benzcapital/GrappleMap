// 3D stage: stylised mannequins driven by GrappleMap joint positions.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { SKELETON } from './data/moves.js';

const R = SKELETON.jointRadii.slice();
// wrists / hands / fingers are 2 cm in the table; nudge them so hands read as mitts rather than sticks
for (const j of [14, 15]) R[j] = 0.026; for (const j of [16, 17]) R[j] = 0.03; for (const j of [18, 19]) R[j] = 0.022;
const J = Object.fromEntries(SKELETON.joints.map((n, i) => [n, i]));
const UP = new THREE.Vector3(0, 1, 0);
const BG = 0x020205;

// Midpoint radii for the visible segments, from the segment table in src/gm.js.
const MID = {};
for (const S of ['Left', 'Right']) {
  MID[`${S}Ankle-${S}Knee`] = 0.055; MID[`${S}Knee-${S}Hip`] = 0.085; MID[`${S}Shoulder-${S}Elbow`] = 0.06;
  MID[`${S}Elbow-${S}Wrist`] = 0.034; MID[`${S}Wrist-${S}Hand`] = 0.03; MID[`${S}Hand-${S}Fingers`] = 0.028;
  MID[`${S}Toe-${S}Heel`] = 0.032; MID[`${S}Toe-${S}Ankle`] = 0.027; MID[`${S}Heel-${S}Ankle`] = 0.03;
}
MID['Neck-Head'] = 0.05;

// Unit-length limb along +Y whose radius runs ra -> rm -> rb smoothly (scaled to the live joint distance).
function limbGeometry(ra, rm, rb) {
  const pts = [];
  for (let i = 0; i <= 10; i++) {
    const s = i / 10;
    const r = ra * (2 * (s - 0.5) * (s - 1)) + rm * (-4 * s * (s - 1)) + rb * (2 * s * (s - 0.5));
    pts.push(new THREE.Vector2(Math.max(r, 0.004), s));
  }
  return new THREE.LatheGeometry(pts, 20);
}

class Mannequin {
  constructor(color, jointColor) {
    this.group = new THREE.Group();
    this.mat = new THREE.MeshPhysicalMaterial({ color, roughness: 0.55, metalness: 0.0, clearcoat: 0.25, clearcoatRoughness: 0.5 });
    this.jointMat = new THREE.MeshPhysicalMaterial({ color: jointColor, roughness: 0.42, metalness: 0, clearcoat: 0.4, clearcoatRoughness: 0.3 });
    this.limbs = [];
    for (const name of Object.keys(MID)) {
      const [an, bn] = name.split('-'); const a = J[an], b = J[bn];
      const mesh = new THREE.Mesh(name === 'Neck-Head' ? limbGeometry(0.055, 0.05, 0.05) : limbGeometry(R[a] * 0.93, MID[name], R[b] * 0.93), this.mat);
      mesh.castShadow = true; this.group.add(mesh); this.limbs.push({ a, b, mesh });
    }
    // joint spheres (table radii); the articulating ones get the accent material
    const accent = new Set(['Knee', 'Elbow', 'Shoulder', 'Ankle', 'Wrist'].flatMap(n => [J['Left' + n], J['Right' + n]]));
    const sphere = new THREE.SphereGeometry(1, 24, 16);
    this.spheres = [];
    for (let j = 0; j < 23; j++) {
      if (j === J.Core || j === J.Neck) { this.spheres.push(null); continue; }
      const m = new THREE.Mesh(sphere, accent.has(j) ? this.jointMat : this.mat);
      const r = j === J.Head ? R[j] : R[j] * (accent.has(j) ? 1.04 : 1.0);
      m.scale.setScalar(r); m.castShadow = true; this.group.add(m); this.spheres.push(m);
    }
    this.spheres[J.Head].scale.set(0.1, 0.118, 0.108);
    // torso: lofted tube through pelvis -> core -> chest -> shoulders
    this.RINGS = 22; this.SEG = 24;
    const g = new THREE.BufferGeometry();
    this.torsoPos = new Float32Array(this.RINGS * this.SEG * 3);
    g.setAttribute('position', new THREE.BufferAttribute(this.torsoPos, 3));
    const idx = [];
    for (let r = 0; r < this.RINGS - 1; r++) for (let s = 0; s < this.SEG; s++) {
      const a = r * this.SEG + s, b = r * this.SEG + (s + 1) % this.SEG, c = a + this.SEG, d = b + this.SEG;
      idx.push(a, b, c, b, d, c);
    }
    g.setIndex(idx);
    this.torso = new THREE.Mesh(g, this.mat); this.torso.castShadow = true; this.torso.frustumCulled = false;
    this.group.add(this.torso);
    this.v = Array.from({ length: 23 }, () => new THREE.Vector3());
    this._t = { a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), d: new THREE.Vector3(), q: new THREE.Quaternion() };
    this.ctrl = Array.from({ length: 7 }, () => ({ p: new THREE.Vector3(), u: new THREE.Vector3(), a: 0, b: 0 }));
  }

  // joints: Float32Array(69) for this player
  update(joints) {
    const v = this.v, T = this._t;
    for (let j = 0; j < 23; j++) v[j].set(joints[j * 3], joints[j * 3 + 1], joints[j * 3 + 2]);
    for (let j = 0; j < 23; j++) if (this.spheres[j]) this.spheres[j].position.copy(v[j]);
    for (const { a, b, mesh } of this.limbs) {
      T.a.subVectors(v[b], v[a]); const len = T.a.length() || 1e-6;
      mesh.position.copy(v[a]); mesh.quaternion.setFromUnitVectors(UP, T.a.divideScalar(len)); mesh.scale.set(1, len, 1);
    }
    // head: ellipsoid aligned with the neck
    T.a.subVectors(v[J.Head], v[J.Neck]).normalize();
    this.spheres[J.Head].quaternion.setFromUnitVectors(UP, T.a);
    this.updateTorso();
  }

  updateTorso() {
    const v = this.v, C = this.ctrl;
    const H = new THREE.Vector3().addVectors(v[J.LeftHip], v[J.RightHip]).multiplyScalar(0.5);
    const S = new THREE.Vector3().addVectors(v[J.LeftShoulder], v[J.RightShoulder]).multiplyScalar(0.5);
    const core = v[J.Core];
    const hipAx = new THREE.Vector3().subVectors(v[J.LeftHip], v[J.RightHip]).normalize();
    const shAx = new THREE.Vector3().subVectors(v[J.LeftShoulder], v[J.RightShoulder]).normalize();
    if (hipAx.dot(shAx) < 0) shAx.negate();
    const midAx = new THREE.Vector3().addVectors(hipAx, shAx).normalize();
    const d0 = new THREE.Vector3().subVectors(core, H).normalize();
    const d1 = new THREE.Vector3().subVectors(v[J.Neck], core).normalize();
    const set = (i, p, u, a, b) => { C[i].p.copy(p); C[i].u.copy(u); C[i].a = a; C[i].b = b; };
    set(0, H.clone().addScaledVector(d0, -0.115), hipAx, 0.012, 0.012);
    set(1, H.clone().addScaledVector(d0, -0.07), hipAx, 0.135, 0.088);
    set(2, H, hipAx, 0.172, 0.104);
    set(3, core, midAx, 0.142, 0.098);
    set(4, core.clone().lerp(S, 0.62), shAx, 0.176, 0.108);
    set(5, S.clone().lerp(v[J.Neck], 0.5), shAx, 0.196, 0.09);
    set(6, v[J.Neck].clone().addScaledVector(d1, 0.062), shAx, 0.05, 0.05);
    const P = this.torsoPos, n = C.length - 1;
    const p = new THREE.Vector3(), tan = new THREE.Vector3(), u = new THREE.Vector3(), w = new THREE.Vector3();
    const cr = (a, b, c, d, t) => 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
    for (let r = 0; r < this.RINGS; r++) {
      const f = (r / (this.RINGS - 1)) * n, i = Math.min(Math.floor(f), n - 1), t = f - i;
      const c0 = C[Math.max(i - 1, 0)], c1 = C[i], c2 = C[i + 1], c3 = C[Math.min(i + 2, n)];
      p.set(cr(c0.p.x, c1.p.x, c2.p.x, c3.p.x, t), cr(c0.p.y, c1.p.y, c2.p.y, c3.p.y, t), cr(c0.p.z, c1.p.z, c2.p.z, c3.p.z, t));
      const e = 0.01, t2 = Math.min(t + e, 1), t1 = Math.max(t - e, 0);
      tan.set(cr(c0.p.x, c1.p.x, c2.p.x, c3.p.x, t2) - cr(c0.p.x, c1.p.x, c2.p.x, c3.p.x, t1),
              cr(c0.p.y, c1.p.y, c2.p.y, c3.p.y, t2) - cr(c0.p.y, c1.p.y, c2.p.y, c3.p.y, t1),
              cr(c0.p.z, c1.p.z, c2.p.z, c3.p.z, t2) - cr(c0.p.z, c1.p.z, c2.p.z, c3.p.z, t1)).normalize();
      const sm = t * t * (3 - 2 * t);
      const ra = Math.max(0.01, c1.a + (c2.a - c1.a) * sm), rb = Math.max(0.01, c1.b + (c2.b - c1.b) * sm);
      u.copy(c1.u).lerp(c2.u, sm); u.addScaledVector(tan, -u.dot(tan)).normalize();
      w.crossVectors(tan, u).normalize();
      for (let s = 0; s < this.SEG; s++) {
        const ang = (s / this.SEG) * Math.PI * 2, ca = Math.cos(ang), sa = Math.sin(ang);
        // slightly squared-off ellipse reads more like a ribcage than a tube
        const k = 1 / Math.pow(Math.pow(Math.abs(ca), 2.6) + Math.pow(Math.abs(sa), 2.6), 1 / 2.6);
        const o = (r * this.SEG + s) * 3;
        P[o] = p.x + (u.x * ca * ra + w.x * sa * rb) * k; P[o + 1] = p.y + (u.y * ca * ra + w.y * sa * rb) * k; P[o + 2] = p.z + (u.z * ca * ra + w.z * sa * rb) * k;
      }
    }
    this.torso.geometry.attributes.position.needsUpdate = true;
    this.torso.geometry.computeVertexNormals();
  }
}

function matTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 512; const x = c.getContext('2d');
  x.fillStyle = '#0b0c10'; x.fillRect(0, 0, 512, 512);
  // tatami: 1 m tile, half-metre seam, faint weave
  x.globalAlpha = 0.028; x.strokeStyle = '#ffffff'; x.lineWidth = 1;
  for (let i = 0; i < 512; i += 16) { x.beginPath(); x.moveTo(0, i + 0.5); x.lineTo(512, i + 0.5); x.stroke(); }
  x.globalAlpha = 0.1; x.lineWidth = 1.5; x.beginPath(); x.moveTo(256, 0); x.lineTo(256, 512); x.moveTo(0, 256); x.lineTo(512, 256); x.stroke();
  x.globalAlpha = 0.3; x.lineWidth = 2; x.strokeRect(0, 0, 512, 512);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(16, 16); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.NoToneMapping; r.outputColorSpace = THREE.SRGBColorSpace;
    const scene = this.scene = new THREE.Scene();
    scene.background = new THREE.Color(BG); scene.fog = new THREE.Fog(BG, 3.4, 8.2);
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);

    const floorTex = matTexture(); floorTex.anisotropy = r.capabilities.getMaxAnisotropy();
    const floor = new THREE.Mesh(new THREE.CircleGeometry(8, 64), new THREE.MeshStandardMaterial({ map: floorTex, color: 0xb4bac6, roughness: 0.95, metalness: 0 }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);

    scene.add(new THREE.HemisphereLight(0xdfeaff, 0x10131c, 0.5));
    const key = new THREE.DirectionalLight(0xffffff, 1.75); key.position.set(1.6, 4.2, 2.4); key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048); key.shadow.radius = 7; key.shadow.blurSamples = 16; key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02;
    Object.assign(key.shadow.camera, { left: -2.4, right: 2.4, top: 2.4, bottom: -2.4, near: 0.5, far: 10 });
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x9ad8ff, 0.9); rim.position.set(-2.6, 1.8, -3.2); scene.add(rim);
    const fill = new THREE.DirectionalLight(0xffffff, 0.22); fill.position.set(-2.5, 1.2, 2.5); scene.add(fill);

    this.players = [new Mannequin(0xe4e8ee, 0xbcc4cf), new Mannequin(0x36b3f2, 0x249ade)];
    for (const p of this.players) scene.add(p.group);

    const c = this.controls = new OrbitControls(this.camera, canvas);
    c.enableDamping = true; c.dampingFactor = 0.09; c.enablePan = false; c.rotateSpeed = 0.85; c.zoomSpeed = 0.9;
    c.minDistance = 1.6; c.maxDistance = 7.5; c.maxPolarAngle = Math.PI / 2 - 0.03; c.target.set(0, 0.32, 0);
    c.addEventListener('start', () => { this.camAnim = null; this.onUserOrbit && this.onUserOrbit(); });
    this.focus = new THREE.Vector3(0, 0.32, 0);
    this.baseDist = 3.15; this.camAnim = null; this.dirty = true;
    this.setView('iso', true);
  }

  resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight; if (!w || !h) return;
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h;
    // keep ~2.3 m of mat visible horizontally on narrow stages
    this.fit = Math.max(1, 1.12 / Math.min(1.6, w / h));
    this.camera.updateProjectionMatrix(); this.dirty = true;
  }

  viewSpherical(name) {
    const d = this.baseDist * (this.fit || 1);
    return { iso: [d, 1.06, 0.62], side: [d * 0.96, 1.46, 0], top: [d * 1.05, 0.02, 0] }[name];
  }

  setView(name, instant) {
    const [radius, phi, theta] = this.viewSpherical(name);
    const to = new THREE.Spherical(radius, phi, theta + (this.yawOffset || 0));
    if (instant) { this.camera.position.setFromSpherical(to).add(this.controls.target); this.camera.lookAt(this.controls.target); this.controls.update(); this.dirty = true; return; }
    const from = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.controls.target));
    let dth = to.theta - from.theta; dth = Math.atan2(Math.sin(dth), Math.cos(dth));
    this.camAnim = { from, to, dth, t: 0 };
  }

  setPose(pose) { // Float32Array(138)
    this.players[0].update(pose.subarray(0, 69)); this.players[1].update(pose.subarray(69, 138)); this.dirty = true;
    // the pair travels across the mat during some moves: remember its centre so the camera can follow
    this.focus.set((pose[60] + pose[129]) / 2, 0.32, (pose[62] + pose[131]) / 2);
  }

  render(dt) {
    if (this.camAnim) {
      const a = this.camAnim; a.t = Math.min(1, a.t + dt / 0.55); const e = 1 - Math.pow(1 - a.t, 3);
      const s = new THREE.Spherical(a.from.radius + (a.to.radius - a.from.radius) * e, a.from.phi + (a.to.phi - a.from.phi) * e, a.from.theta + a.dth * e);
      this.camera.position.setFromSpherical(s).add(this.controls.target); this.camera.lookAt(this.controls.target);
      if (a.t >= 1) this.camAnim = null;
    }
    // glide the orbit target (and the camera with it) toward the pair's centre
    const k = 1 - Math.exp(-dt * 5), dx = (this.focus.x - this.controls.target.x) * k, dz = (this.focus.z - this.controls.target.z) * k;
    this.controls.target.x += dx; this.controls.target.z += dz; this.camera.position.x += dx; this.camera.position.z += dz;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
