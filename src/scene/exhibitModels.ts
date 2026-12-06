import * as THREE from 'three';
import type { LotPublic } from '../../engine/types';

function createCanvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return null;
  }
  draw(ctx, width, height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function enableShadows(group: THREE.Object3D): void {
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });
}

function buildBlueWhitePlate(): THREE.Group {
  const group = new THREE.Group();

  const plateTex = createCanvasTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#f5f7fa';
    ctx.fillRect(0, 0, w, h);
    const cx = w / 2;
    const cy = h / 2;

    // 环状青花缠枝莲纹
    ctx.strokeStyle = '#1e40af';
    ctx.lineWidth = 4;
    for (const r of [230, 212, 140, 128]) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const x = cx + Math.cos(a) * 172;
      const y = cy + Math.sin(a) * 172;
      ctx.fillStyle = i % 2 === 0 ? '#1d4ed8' : '#3b82f6';
      ctx.beginPath();
      ctx.ellipse(x, y, 22, 12, a, 0, Math.PI * 2);
      ctx.fill();
    }
    // 盘心莲花
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      ctx.fillStyle = '#1e3a8a';
      ctx.beginPath();
      ctx.ellipse(cx + Math.cos(a) * 48, cy + Math.sin(a) * 48, 32, 14, a, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#1d4ed8';
    ctx.beginPath();
    ctx.arc(cx, cy, 24, 0, Math.PI * 2);
    ctx.fill();
  });

  const profile = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(0.32, 0.01),
    new THREE.Vector2(0.58, 0.09),
    new THREE.Vector2(0.75, 0.16),
    new THREE.Vector2(0.76, 0.18),
    new THREE.Vector2(0.56, 0.11),
    new THREE.Vector2(0.3, 0.03),
    new THREE.Vector2(0, 0.025),
  ];
  const plateGeo = new THREE.LatheGeometry(profile, 48);
  const plateMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: plateTex,
    roughness: 0.16,
    metalness: 0.04,
    clearcoat: 0.9,
    clearcoatRoughness: 0.1,
  });
  const plate = new THREE.Mesh(plateGeo, plateMat);
  plate.rotation.x = 0.65;
  plate.position.set(0, 0.62, 0.05);
  group.add(plate);

  // 红木支架
  const standMat = new THREE.MeshStandardMaterial({ color: 0x3b1f12, roughness: 0.55 });
  const standBase = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.06, 0.34), standMat);
  standBase.position.y = 0.03;
  const standBack = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.65, 0.06), standMat);
  standBack.position.set(0, 0.36, -0.14);
  standBack.rotation.x = -0.22;
  group.add(standBase, standBack);

  enableShadows(group);
  return group;
}

function buildLandscapeScroll(): THREE.Group {
  const group = new THREE.Group();

  const artTex = createCanvasTexture(384, 640, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#e8dec8');
    grad.addColorStop(0.55, '#dfd2b5');
    grad.addColorStop(1, '#cbb994');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // 远山
    ctx.fillStyle = 'rgba(40, 46, 54, 0.35)';
    ctx.beginPath();
    ctx.moveTo(0, 320);
    ctx.quadraticCurveTo(95, 160, 190, 260);
    ctx.quadraticCurveTo(285, 130, w, 290);
    ctx.lineTo(w, 420);
    ctx.lineTo(0, 420);
    ctx.closePath();
    ctx.fill();

    // 近峰
    ctx.fillStyle = 'rgba(24, 28, 34, 0.72)';
    ctx.beginPath();
    ctx.moveTo(0, 470);
    ctx.lineTo(120, 310);
    ctx.lineTo(240, 410);
    ctx.lineTo(350, 270);
    ctx.lineTo(w, 440);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    // 印章
    ctx.fillStyle = '#b91c1c';
    ctx.fillRect(w - 58, 70, 24, 24);
  });

  // 绫边背板
  const silkMat = new THREE.MeshStandardMaterial({ color: 0xc2b28f, roughness: 0.85 });
  const backing = new THREE.Mesh(new THREE.BoxGeometry(0.76, 1.24, 0.025), silkMat);
  backing.position.y = 0.74;
  backing.rotation.x = -0.14;
  group.add(backing);

  // 画心
  const artMat = new THREE.MeshStandardMaterial({ map: artTex, roughness: 0.78 });
  const art = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.96), artMat);
  art.position.set(0, 0.74, 0.016);
  art.rotation.x = -0.14;
  group.add(art);

  // 上下卷轴与玉轴头
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x2c1810, roughness: 0.45 });
  const jadeMat = new THREE.MeshPhysicalMaterial({
    color: 0xd1fae5,
    roughness: 0.2,
    clearcoat: 0.8,
  });
  for (const yOffset of [-0.62, 0.62]) {
    const roller = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.86, 20), woodMat);
    roller.rotation.z = Math.PI / 2;
    roller.position.set(0, 0.74 + yOffset, yOffset > 0 ? -0.08 : 0.1);
    group.add(roller);
    for (const side of [-0.45, 0.45]) {
      const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.05, 16), jadeMat);
      tip.rotation.z = Math.PI / 2;
      tip.position.set(side, roller.position.y, roller.position.z);
      group.add(tip);
    }
  }

  // 底座支撑
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.06, 0.34), woodMat);
  base.position.y = 0.03;
  group.add(base);

  enableShadows(group);
  return group;
}

function buildEmeraldNecklace(): THREE.Group {
  const group = new THREE.Group();

  // 丝绒颈模
  const velvetMat = new THREE.MeshStandardMaterial({ color: 0x1a1518, roughness: 0.92 });
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.34, 0.88, 32), velvetMat);
  neck.position.y = 0.48;
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.42, 0.08, 32), velvetMat);
  plinth.position.y = 0.04;
  group.add(neck, plinth);

  // 金质项链环
  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xeab308,
    metalness: 0.92,
    roughness: 0.18,
  });
  const chain = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.016, 16, 48), goldMat);
  chain.rotation.x = Math.PI / 2 + 0.35;
  chain.position.set(0, 0.64, 0.06);
  group.add(chain);

  // 祖母绿主石 + 钻石镶托
  const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.09, 0.04, 8), goldMat);
  bezel.rotation.x = Math.PI / 2 + 0.25;
  bezel.position.set(0, 0.46, 0.28);
  group.add(bezel);

  const emeraldMat = new THREE.MeshPhysicalMaterial({
    color: 0x059669,
    emissive: 0x064e3b,
    emissiveIntensity: 0.35,
    roughness: 0.08,
    metalness: 0.1,
    clearcoat: 1,
    reflectivity: 0.95,
  });
  const emerald = new THREE.Mesh(new THREE.OctahedronGeometry(0.095, 0), emeraldMat);
  emerald.scale.set(0.9, 1.25, 0.65);
  emerald.position.set(0, 0.46, 0.31);
  group.add(emerald);

  enableShadows(group);
  return group;
}

function buildBrassPocketWatch(): THREE.Group {
  const group = new THREE.Group();

  const dialTex = createCanvasTexture(512, 512, (ctx, w, h) => {
    const cx = w / 2;
    const cy = h / 2;
    ctx.fillStyle = '#fbf5e6';
    ctx.beginPath();
    ctx.arc(cx, cy, 245, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#78350f';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(cx, cy, 224, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#1c1917';
    ctx.font = 'bold 34px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const numerals = ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
    numerals.forEach((n, idx) => {
      const a = (idx / 12) * Math.PI * 2 - Math.PI / 2;
      ctx.fillText(n, cx + Math.cos(a) * 170, cy + Math.sin(a) * 170);
    });

    // 时针分针
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + 85, cy - 55);
    ctx.stroke();
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx - 35, cy - 135);
    ctx.stroke();
  });

  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xd4a13e,
    metalness: 0.88,
    roughness: 0.28,
  });

  const watchGroup = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.12, 40), brassMat);
  body.rotation.x = Math.PI / 2;
  watchGroup.add(body);

  const dial = new THREE.Mesh(
    new THREE.CircleGeometry(0.36, 40),
    new THREE.MeshStandardMaterial({ map: dialTex, roughness: 0.35 }),
  );
  dial.position.z = 0.065;
  watchGroup.add(dial);

  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.1, 16), brassMat);
  crown.position.y = 0.46;
  const bow = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.016, 12, 24), brassMat);
  bow.position.y = 0.56;
  watchGroup.add(crown, bow);

  watchGroup.position.set(0, 0.58, 0);
  watchGroup.rotation.x = -0.25;
  group.add(watchGroup);

  const stand = new THREE.Mesh(
    new THREE.CylinderGeometry(0.36, 0.42, 0.08, 32),
    new THREE.MeshStandardMaterial({ color: 0x2e1b12, roughness: 0.55 }),
  );
  stand.position.y = 0.04;
  group.add(stand);

  enableShadows(group);
  return group;
}

function buildPastelVase(): THREE.Group {
  const group = new THREE.Group();

  const vaseTex = createCanvasTexture(512, 512, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#fdf2f8');
    grad.addColorStop(0.5, '#fefce8');
    grad.addColorStop(1, '#fce7f3');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // 粉彩花朵与枝叶
    ctx.strokeStyle = '#15803d';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(80, 420);
    ctx.bezierCurveTo(180, 290, 320, 260, 430, 160);
    ctx.stroke();

    for (const [x, y, c] of [
      [190, 290, '#ec4899'],
      [310, 220, '#f43f5e'],
      [390, 175, '#fb7185'],
    ] as const) {
      ctx.fillStyle = c;
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(x + Math.cos(a) * 18, y + Math.sin(a) * 18, 14, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.arc(x, y, 10, 0, Math.PI * 2);
      ctx.fill();
    }
  });

  const points = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(0.22, 0.02),
    new THREE.Vector2(0.24, 0.14),
    new THREE.Vector2(0.36, 0.48),
    new THREE.Vector2(0.32, 0.78),
    new THREE.Vector2(0.16, 0.96),
    new THREE.Vector2(0.2, 1.15),
    new THREE.Vector2(0.24, 1.22),
  ];
  const geo = new THREE.LatheGeometry(points, 40);
  const mat = new THREE.MeshPhysicalMaterial({
    map: vaseTex,
    roughness: 0.18,
    clearcoat: 0.9,
  });
  const vase = new THREE.Mesh(geo, mat);
  vase.position.y = 0.06;
  group.add(vase);

  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28, 0.32, 0.06, 32),
    new THREE.MeshStandardMaterial({ color: 0x3b1f12, roughness: 0.55 }),
  );
  base.position.y = 0.03;
  group.add(base);

  enableShadows(group);
  return group;
}

function buildAgarwoodCarving(): THREE.Group {
  const group = new THREE.Group();

  const woodMat = new THREE.MeshStandardMaterial({
    color: 0x4a2c1d,
    roughness: 0.62,
    metalness: 0.06,
  });
  const baseMat = new THREE.MeshStandardMaterial({ color: 0x26140c, roughness: 0.5 });

  const base = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.1, 0.48), baseMat);
  base.position.y = 0.05;
  group.add(base);

  // 层峦叠嶂山峰
  const peaks = [
    { x: -0.22, z: 0.02, r: 0.22, h: 0.65 },
    { x: 0.05, z: -0.04, r: 0.26, h: 0.92 },
    { x: 0.28, z: 0.05, r: 0.18, h: 0.54 },
  ];
  for (const p of peaks) {
    const peak = new THREE.Mesh(new THREE.ConeGeometry(p.r, p.h, 7), woodMat);
    peak.position.set(p.x, 0.1 + p.h / 2, p.z);
    group.add(peak);
  }

  // 山腰小亭
  const pavilion = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.08, 6), woodMat);
  pavilion.position.set(-0.08, 0.42, 0.16);
  group.add(pavilion);

  enableShadows(group);
  return group;
}

function buildStoneSeal(): THREE.Group {
  const group = new THREE.Group();

  const boxMat = new THREE.MeshStandardMaterial({ color: 0x7c2d12, roughness: 0.68 });
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.1, 0.68), boxMat);
  base.position.y = 0.05;
  group.add(base);

  // 寿山石方章
  const stoneMat = new THREE.MeshPhysicalMaterial({
    color: 0xf5deb3,
    roughness: 0.24,
    clearcoat: 0.65,
  });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.64, 0.38), stoneMat);
  body.position.y = 0.42;
  group.add(body);

  // 瑞兽印钮
  const finial = new THREE.Mesh(new THREE.DodecahedronGeometry(0.14, 0), stoneMat);
  finial.position.y = 0.84;
  group.add(finial);

  // 朱红印文牌
  const sealRed = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 0.02, 0.24),
    new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.5 }),
  );
  sealRed.position.set(0.28, 0.11, 0.22);
  group.add(sealRed);

  enableShadows(group);
  return group;
}

function buildSilverTeaSet(): THREE.Group {
  const group = new THREE.Group();

  const silverMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    metalness: 0.94,
    roughness: 0.16,
  });

  // 银托盘
  const tray = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.6, 0.04, 40), silverMat);
  tray.position.y = 0.02;
  group.add(tray);

  // 茶壶
  const potBody = new THREE.Mesh(new THREE.SphereGeometry(0.24, 28, 20), silverMat);
  potBody.scale.set(1, 0.85, 1);
  potBody.position.set(-0.14, 0.24, 0);
  const potLid = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.09, 20), silverMat);
  potLid.position.set(-0.14, 0.45, 0);
  const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.04, 0.22, 12), silverMat);
  spout.rotation.z = -0.7;
  spout.position.set(-0.38, 0.28, 0);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.02, 10, 24), silverMat);
  handle.position.set(0.08, 0.26, 0);
  group.add(potBody, potLid, spout, handle);

  // 糖罐
  const sugar = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.1, 0.2, 24), silverMat);
  sugar.position.set(0.28, 0.14, -0.18);
  group.add(sugar);

  // 奶罐
  const creamer = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.08, 0.17, 24), silverMat);
  creamer.position.set(0.28, 0.12, 0.2);
  group.add(creamer);

  enableShadows(group);
  return group;
}

function buildOilPainting(): THREE.Group {
  const group = new THREE.Group();

  const artTex = createCanvasTexture(512, 420, (ctx, w, h) => {
    const sky = ctx.createLinearGradient(0, 0, 0, h * 0.6);
    sky.addColorStop(0, '#1e1b4b');
    sky.addColorStop(0.55, '#9a3412');
    sky.addColorStop(1, '#f59e0b');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h * 0.6);

    const sea = ctx.createLinearGradient(0, h * 0.6, 0, h);
    sea.addColorStop(0, '#7c2d12');
    sea.addColorStop(1, '#0f172a');
    ctx.fillStyle = sea;
    ctx.fillRect(0, h * 0.6, w, h * 0.4);

    // 暮日倒影
    ctx.fillStyle = 'rgba(253, 224, 71, 0.85)';
    ctx.beginPath();
    ctx.arc(w * 0.62, h * 0.56, 36, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(251, 191, 36, 0.55)';
    for (let i = 0; i < 8; i++) {
      ctx.fillRect(w * 0.54 - i * 4, h * 0.64 + i * 16, 80 + i * 8, 6);
    }
  });

  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xd4af37,
    metalness: 0.82,
    roughness: 0.3,
  });
  const frame = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.86, 0.06), goldMat);
  frame.position.set(0, 0.68, 0);
  frame.rotation.x = -0.14;
  group.add(frame);

  const canvas = new THREE.Mesh(
    new THREE.PlaneGeometry(0.9, 0.72),
    new THREE.MeshStandardMaterial({ map: artTex, roughness: 0.6 }),
  );
  canvas.position.set(0, 0.68, 0.032);
  canvas.rotation.x = -0.14;
  group.add(canvas);

  const easelMat = new THREE.MeshStandardMaterial({ color: 0x3b1f12, roughness: 0.6 });
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.06, 0.36), easelMat);
  base.position.y = 0.03;
  group.add(base);

  enableShadows(group);
  return group;
}

function buildPearlBrooch(): THREE.Group {
  const group = new THREE.Group();

  const boxMat = new THREE.MeshStandardMaterial({ color: 0x2b1018, roughness: 0.88 });
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.14, 0.58), boxMat);
  box.position.y = 0.07;
  group.add(box);

  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xeab308,
    metalness: 0.9,
    roughness: 0.2,
  });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.022, 14, 36), goldMat);
  ring.rotation.x = Math.PI / 2 - 0.35;
  ring.position.set(0, 0.26, 0);
  group.add(ring);

  const pearlMat = new THREE.MeshPhysicalMaterial({
    color: 0xfff8f0,
    roughness: 0.14,
    metalness: 0.05,
    clearcoat: 1,
    iridescence: 0.65,
  });

  const centerPearl = new THREE.Mesh(new THREE.SphereGeometry(0.085, 24, 24), pearlMat);
  centerPearl.position.set(0, 0.28, 0.02);
  group.add(centerPearl);

  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const p = new THREE.Mesh(new THREE.SphereGeometry(0.048, 20, 20), pearlMat);
    p.position.set(Math.cos(a) * 0.2, 0.26 + Math.sin(a) * 0.07, Math.sin(a) * 0.18);
    group.add(p);
  }

  enableShadows(group);
  return group;
}

function buildFallbackExhibit(): THREE.Group {
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.42, 1),
    new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.75, roughness: 0.25 }),
  );
  mesh.position.y = 0.52;
  group.add(mesh);
  enableShadows(group);
  return group;
}

/**
 * 仅依据公开字段（lot.id / category）构建 10 件程序化 PBR 3D 藏品模型。
 */
export function createExhibitModel(lot: LotPublic): THREE.Group {
  switch (lot.id) {
    case 'lot-01':
      return buildBlueWhitePlate();
    case 'lot-02':
      return buildLandscapeScroll();
    case 'lot-03':
      return buildEmeraldNecklace();
    case 'lot-04':
      return buildBrassPocketWatch();
    case 'lot-05':
      return buildPastelVase();
    case 'lot-06':
      return buildAgarwoodCarving();
    case 'lot-07':
      return buildStoneSeal();
    case 'lot-08':
      return buildSilverTeaSet();
    case 'lot-09':
      return buildOilPainting();
    case 'lot-10':
      return buildPearlBrooch();
    default:
      return buildFallbackExhibit();
  }
}

export function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of materials) {
        if (mat && typeof mat === 'object') {
          const rec = mat as unknown as Record<string, unknown>;
          for (const key of ['map', 'roughnessMap', 'metalnessMap', 'normalMap']) {
            const tex = rec[key];
            if (tex instanceof THREE.Texture) {
              tex.dispose();
            }
          }
          mat.dispose();
        }
      }
    }
  });
}
