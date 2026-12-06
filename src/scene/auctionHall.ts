import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { AuctionSceneState, SeatSceneState } from './auctionSceneState';
import { createExhibitModel, disposeObject3D } from './exhibitModels';

export interface ProjectedAnchor {
  x: number;
  y: number;
  visible: boolean;
}

export interface HallProjectionFrame {
  exhibitAnchor: ProjectedAnchor;
  seatAnchors: ProjectedAnchor[];
}

interface SeatRig {
  group: THREE.Group;
  anchorWorld: THREE.Vector3;
  paddlePivot: THREE.Group;
  haloMesh: THREE.Mesh;
  haloMat: THREE.MeshBasicMaterial;
  ledMat: THREE.MeshStandardMaterial;
  spotLight: THREE.SpotLight;
  baseColor: THREE.Color;
  paddleProgress: number;
  targetPaddle: number;
  isLeading: boolean;
  isActing: boolean;
  isDimmed: boolean;
}

interface ParticleBurst {
  points: THREE.Points;
  velocities: Float32Array;
  age: number;
  maxAge: number;
}

const SEAT_ANGLES = [-0.76, -0.26, 0.26, 0.76];
const SEAT_RADIUS = 3.85;

export class AuctionHallController {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly resizeObserver: ResizeObserver;

  private readonly turntable: THREE.Group;
  private readonly gavelPivot: THREE.Group;
  private readonly exhibitSpot: THREE.SpotLight;
  private readonly seatRigs: SeatRig[] = [];

  private currentLotId: string | null = null;
  private currentExhibit: THREE.Group | null = null;
  private lastGavelStrikeSeq: number | null = null;
  private gavelAnimTime = -1;
  private unsoldDimmed = false;
  private particles: ParticleBurst | null = null;

  private desiredCamPos = new THREE.Vector3(0, 4.6, 8.2);
  private desiredLookAt = new THREE.Vector3(0, 1.0, 0);
  private userIntervened = false;
  private rafId = 0;
  private lastFrameTime = 0;

  private onProjectionUpdate?: (frame: HallProjectionFrame) => void;

  constructor(
    container: HTMLElement,
    options?: { onProjectionUpdate?: (frame: HallProjectionFrame) => void },
  ) {
    this.container = container;
    this.onProjectionUpdate = options?.onProjectionUpdate;

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0c0a09);
    this.scene.fog = new THREE.FogExp2(0x0c0a09, 0.042);

    this.camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 60);
    this.camera.position.copy(this.desiredCamPos);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.48;
    this.controls.minPolarAngle = 0.25;
    this.controls.minDistance = 3.0;
    this.controls.maxDistance = 12.5;
    this.controls.target.copy(this.desiredLookAt);

    this.controls.addEventListener('start', () => {
      this.userIntervened = true;
    });

    this.turntable = new THREE.Group();
    this.gavelPivot = new THREE.Group();
    this.exhibitSpot = new THREE.SpotLight(0xffe4b5, 38, 18, Math.PI / 5.5, 0.55, 1.3);

    this.buildArchitecture();
    this.buildCenterPlinth();
    this.buildAuctioneerPodium();
    this.buildSeats();
    this.buildLighting();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.lastFrameTime = performance.now();
    this.animate(this.lastFrameTime);
  }

  resetCamera(): void {
    this.userIntervened = false;
    this.desiredCamPos.set(0, 4.6, 8.2);
    this.desiredLookAt.set(0, 1.0, 0);
  }

  updateState(state: AuctionSceneState): void {
    // 1. 切换中央藏品模型
    const nextLotId = state.activeLot?.id ?? null;
    if (nextLotId !== this.currentLotId) {
      if (this.currentExhibit) {
        this.turntable.remove(this.currentExhibit);
        disposeObject3D(this.currentExhibit);
        this.currentExhibit = null;
      }
      this.currentLotId = nextLotId;
      if (state.activeLot) {
        this.currentExhibit = createExhibitModel(state.activeLot);
        this.turntable.add(this.currentExhibit);
      }
    }

    this.unsoldDimmed = state.unsoldDimmed;

    // 2. 落槌动画与金色粒子庆祝
    if (state.gavelStrikeSeq !== null && state.gavelStrikeSeq !== this.lastGavelStrikeSeq) {
      this.lastGavelStrikeSeq = state.gavelStrikeSeq;
      this.gavelAnimTime = 0;
      this.spawnGoldenParticles();
    } else if (state.gavelStrikeSeq === null) {
      this.lastGavelStrikeSeq = null;
    }

    // 3. 更新 4 个席位状态
    state.seats.forEach((seatState, idx) => {
      const rig = this.seatRigs[idx];
      if (!rig) {
        return;
      }
      this.applySeatState(rig, seatState);
    });

    // 4. 更新导播预设机位
    this.updateCameraTarget(state);
  }

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    if (this.particles) {
      this.scene.remove(this.particles.points);
      this.particles.points.geometry.dispose();
      (this.particles.points.material as THREE.Material).dispose();
      this.particles = null;
    }
    disposeObject3D(this.scene);
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }

  private buildArchitecture(): void {
    // 暗色胡桃木地板 + 几何金线
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(14, 64),
      new THREE.MeshStandardMaterial({ color: 0x17120e, roughness: 0.55, metalness: 0.1 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const brassRing = new THREE.Mesh(
      new THREE.RingGeometry(4.65, 4.73, 64),
      new THREE.MeshStandardMaterial({ color: 0xb8860b, metalness: 0.85, roughness: 0.28 }),
    );
    brassRing.rotation.x = -Math.PI / 2;
    brassRing.position.y = 0.004;
    this.scene.add(brassRing);

    // 弧形胡桃木背景墙与暗金立柱
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x24160f, roughness: 0.72 });
    const wall = new THREE.Mesh(
      new THREE.CylinderGeometry(9.5, 9.5, 6.2, 48, 1, true, Math.PI * 0.65, Math.PI * 0.7),
      new THREE.MeshStandardMaterial({
        color: 0x1e130d,
        roughness: 0.75,
        side: THREE.BackSide,
      }),
    );
    wall.position.y = 3.1;
    this.scene.add(wall);

    const pillarGoldMat = new THREE.MeshStandardMaterial({
      color: 0xc59b27,
      metalness: 0.85,
      roughness: 0.28,
    });
    for (let i = -3; i <= 3; i++) {
      const angle = Math.PI + i * 0.34;
      const x = Math.sin(angle) * 9.0;
      const z = Math.cos(angle) * 9.0;
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 6.0, 16), wallMat);
      pillar.position.set(x, 3.0, z);
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.14, 16), pillarGoldMat);
      collar.position.set(x, 0.14, z);
      this.scene.add(pillar, collar);
    }
  }

  private buildCenterPlinth(): void {
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xd4af37,
      metalness: 0.88,
      roughness: 0.22,
    });
    const velvetMat = new THREE.MeshStandardMaterial({
      color: 0x5c111b,
      roughness: 0.88,
      metalness: 0.05,
    });
    const darkWoodMat = new THREE.MeshStandardMaterial({ color: 0x26150e, roughness: 0.55 });

    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.38, 1.52, 0.56, 48), darkWoodMat);
    base.position.y = 0.28;
    base.castShadow = true;
    base.receiveShadow = true;
    this.scene.add(base);

    const trimBottom = new THREE.Mesh(new THREE.TorusGeometry(1.42, 0.035, 12, 48), brassMat);
    trimBottom.rotation.x = Math.PI / 2;
    trimBottom.position.y = 0.55;
    this.scene.add(trimBottom);

    const velvetTop = new THREE.Mesh(new THREE.CylinderGeometry(1.26, 1.3, 0.12, 48), velvetMat);
    velvetTop.position.y = 0.62;
    velvetTop.receiveShadow = true;
    this.scene.add(velvetTop);

    const trimTop = new THREE.Mesh(new THREE.TorusGeometry(1.26, 0.025, 12, 48), brassMat);
    trimTop.rotation.x = Math.PI / 2;
    trimTop.position.y = 0.68;
    this.scene.add(trimTop);

    this.turntable.position.y = 0.68;
    this.scene.add(this.turntable);
  }

  private buildAuctioneerPodium(): void {
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x2b170f, roughness: 0.52 });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xd4af37,
      metalness: 0.85,
      roughness: 0.25,
    });

    const podium = new THREE.Group();
    podium.position.set(0, 0, -3.15);

    const desk = new THREE.Mesh(new THREE.BoxGeometry(1.65, 1.15, 0.72), woodMat);
    desk.position.y = 0.575;
    desk.castShadow = true;
    desk.receiveShadow = true;
    podium.add(desk);

    const trim = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.06, 0.78), brassMat);
    trim.position.y = 1.16;
    podium.add(trim);

    // 敲击底座
    const soundBlock = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.05, 24), woodMat);
    soundBlock.position.set(0.32, 1.21, 0.14);
    podium.add(soundBlock);

    // 3D 拍卖槌
    this.gavelPivot.position.set(0.32, 1.28, 0.14);
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.024, 0.42, 12), woodMat);
    handle.rotation.z = Math.PI / 2;
    handle.position.x = 0.16;
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.18, 16), woodMat);
    head.rotation.x = Math.PI / 2;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.058, 0.04, 16), brassMat);
    band.rotation.x = Math.PI / 2;
    this.gavelPivot.add(handle, head, band);
    this.gavelPivot.rotation.z = -0.35;
    podium.add(this.gavelPivot);

    this.scene.add(podium);
  }

  private buildSeats(): void {
    const deskMat = new THREE.MeshStandardMaterial({ color: 0x1c1411, roughness: 0.62 });
    const figureMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.45,
      roughness: 0.35,
    });
    const paddleMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 });
    const handleMat = new THREE.MeshStandardMaterial({ color: 0x451a03, roughness: 0.5 });

    SEAT_ANGLES.forEach((angle, idx) => {
      const group = new THREE.Group();
      const x = Math.sin(angle) * SEAT_RADIUS;
      const z = Math.cos(angle) * SEAT_RADIUS;
      group.position.set(x, 0, z);
      group.lookAt(0, 0, 0);

      // 席位台
      const desk = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.72, 0.58), deskMat);
      desk.position.y = 0.36;
      desk.castShadow = true;
      desk.receiveShadow = true;
      group.add(desk);

      // 主题色铭牌灯条
      const defaultColor = new THREE.Color(0x3b82f6);
      const ledMat = new THREE.MeshStandardMaterial({
        color: defaultColor,
        emissive: defaultColor,
        emissiveIntensity: 0.85,
        roughness: 0.25,
      });
      const ledBar = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.07, 0.04), ledMat);
      ledBar.position.set(0, 0.62, 0.295);
      group.add(ledBar);

      // 雕塑感 AI 形象
      const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.25, 0.46, 20), figureMat);
      torso.position.set(0, 0.94, -0.05);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 24, 24), figureMat);
      head.position.set(0, 1.32, -0.05);
      group.add(torso, head);

      // 领先金色光环
      const haloMat = new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        transparent: true,
        opacity: 0,
      });
      const haloMesh = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.025, 12, 36), haloMat);
      haloMesh.rotation.x = Math.PI / 2;
      haloMesh.position.set(0, 0.74, 0);
      group.add(haloMesh);

      // 实体竞拍号牌
      const paddlePivot = new THREE.Group();
      paddlePivot.position.set(0.36, 0.78, 0.06);
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.26, 10), handleMat);
      stick.position.y = 0.13;
      const board = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.02, 24), paddleMat);
      board.rotation.x = Math.PI / 2;
      board.position.y = 0.34;
      paddlePivot.add(stick, board);
      paddlePivot.rotation.x = 0.9;
      group.add(paddlePivot);

      // 席位聚光灯
      const spotLight = new THREE.SpotLight(0xfff3d6, 10, 8, Math.PI / 5, 0.6, 1.5);
      spotLight.position.set(x * 0.95, 3.8, z * 0.95);
      spotLight.target = torso;
      this.scene.add(spotLight);

      this.scene.add(group);
      this.seatRigs[idx] = {
        group,
        anchorWorld: new THREE.Vector3(x, 1.65, z),
        paddlePivot,
        haloMesh,
        haloMat,
        ledMat,
        spotLight,
        baseColor: defaultColor,
        paddleProgress: 0,
        targetPaddle: 0,
        isLeading: false,
        isActing: false,
        isDimmed: false,
      };
    });
  }

  private buildLighting(): void {
    const ambient = new THREE.AmbientLight(0x2a211b, 1.35);
    this.scene.add(ambient);

    const hemi = new THREE.HemisphereLight(0xfde68a, 0x1c1917, 0.65);
    this.scene.add(hemi);

    // 暖金顶射聚光灯照亮中央展台
    this.exhibitSpot.position.set(0, 5.4, 1.2);
    this.exhibitSpot.castShadow = true;
    this.exhibitSpot.shadow.mapSize.set(1024, 1024);
    this.exhibitSpot.target.position.set(0, 0.9, 0);
    this.scene.add(this.exhibitSpot, this.exhibitSpot.target);

    // 后方讲台暖色轮廓光
    const podiumLight = new THREE.PointLight(0xf59e0b, 8, 9);
    podiumLight.position.set(0, 3.2, -3.2);
    this.scene.add(podiumLight);
  }

  private applySeatState(rig: SeatRig, state: SeatSceneState): void {
    rig.baseColor.set(state.colorHex);
    rig.ledMat.color.copy(rig.baseColor);
    rig.ledMat.emissive.copy(rig.baseColor);
    rig.targetPaddle = state.paddleRaised ? 1 : 0;
    rig.isLeading = state.isLeading;
    rig.isActing = state.isActing;
    rig.isDimmed = state.isDimmed;

    if (state.isDimmed) {
      rig.ledMat.emissiveIntensity = 0.15;
      rig.spotLight.intensity = 2.5;
    } else if (state.isActing || state.isLeading) {
      rig.ledMat.emissiveIntensity = 1.45;
      rig.spotLight.intensity = 18;
    } else {
      rig.ledMat.emissiveIntensity = 0.7;
      rig.spotLight.intensity = 9;
    }
  }

  private updateCameraTarget(state: AuctionSceneState): void {
    switch (state.cameraMode) {
      case 'overview':
        this.desiredCamPos.set(0, 4.6, 8.2);
        this.desiredLookAt.set(0, 1.0, 0);
        break;
      case 'exhibit':
        this.desiredCamPos.set(0, 3.0, 5.2);
        this.desiredLookAt.set(0, 1.0, 0);
        break;
      case 'seat': {
        const idx = state.targetSeatIndex ?? 0;
        const angle = SEAT_ANGLES[idx] ?? 0;
        const sx = Math.sin(angle) * SEAT_RADIUS;
        const sz = Math.cos(angle) * SEAT_RADIUS;
        // 保持 3/4 导播视角，同时将中央展台与行动席位清晰保留在画面中央偏右，避开左侧 HUD
        this.desiredCamPos.set(-sx * 0.22, 3.35, 5.9);
        this.desiredLookAt.set(sx * 0.28 - 0.35, 1.0, sz * 0.28);
        break;
      }
      case 'gavel':
        this.desiredCamPos.set(1.2, 3.2, 5.6);
        this.desiredLookAt.set(0.1, 1.05, -0.6);
        break;
      case 'finale':
        this.desiredCamPos.set(0, 5.0, 8.4);
        this.desiredLookAt.set(0, 1.0, 0);
        break;
    }
  }

  private spawnGoldenParticles(): void {
    if (this.particles) {
      this.scene.remove(this.particles.points);
      this.particles.points.geometry.dispose();
      (this.particles.points.material as THREE.Material).dispose();
    }

    const count = 72;
    const positions = new Float32Array(count * 3);
    const velocities = new Float32Array(count * 3);

    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 0.6;
      positions[i * 3 + 1] = 1.45 + Math.random() * 0.3;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 0.6;

      const angle = Math.random() * Math.PI * 2;
      const speed = 1.1 + Math.random() * 1.8;
      velocities[i * 3] = Math.cos(angle) * speed;
      velocities[i * 3 + 1] = 2.0 + Math.random() * 2.4;
      velocities[i * 3 + 2] = Math.sin(angle) * speed;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xfde047,
      size: 0.08,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const points = new THREE.Points(geo, mat);
    this.scene.add(points);
    this.particles = { points, velocities, age: 0, maxAge: 1.8 };
  }

  private handleResize(): void {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  private projectPoint(worldPos: THREE.Vector3, width: number, height: number): ProjectedAnchor {
    const v = worldPos.clone().project(this.camera);
    const visible = v.z >= -1 && v.z <= 1;
    return {
      x: (v.x * 0.5 + 0.5) * width,
      y: (-v.y * 0.5 + 0.5) * height,
      visible,
    };
  }

  private animate = (now: number): void => {
    this.rafId = requestAnimationFrame(this.animate);
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    // 1. 中央藏品缓缓自转
    this.turntable.rotation.y += dt * 0.32;

    // 2. 聚光灯亮度（流拍压暗）
    const targetSpotIntensity = this.unsoldDimmed ? 10 : 38;
    this.exhibitSpot.intensity += (targetSpotIntensity - this.exhibitSpot.intensity) * Math.min(1, dt * 6);

    // 3. 落槌敲击动画
    if (this.gavelAnimTime >= 0) {
      this.gavelAnimTime += dt;
      if (this.gavelAnimTime < 0.16) {
        this.gavelPivot.rotation.z = THREE.MathUtils.lerp(-0.35, -0.95, this.gavelAnimTime / 0.16);
      } else if (this.gavelAnimTime < 0.34) {
        const t = (this.gavelAnimTime - 0.16) / 0.18;
        this.gavelPivot.rotation.z = THREE.MathUtils.lerp(-0.95, 0.08, t);
      } else if (this.gavelAnimTime < 0.7) {
        const t = (this.gavelAnimTime - 0.34) / 0.36;
        this.gavelPivot.rotation.z = THREE.MathUtils.lerp(0.08, -0.35, t);
      } else {
        this.gavelPivot.rotation.z = -0.35;
        this.gavelAnimTime = -1;
      }
    }

    // 4. 金色粒子更新
    if (this.particles) {
      this.particles.age += dt;
      const posAttr = this.particles.points.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const vel = this.particles.velocities;
      for (let i = 0; i < arr.length; i += 3) {
        vel[i + 1] -= 4.8 * dt;
        arr[i] += vel[i] * dt;
        arr[i + 1] += vel[i + 1] * dt;
        arr[i + 2] += vel[i + 2] * dt;
      }
      posAttr.needsUpdate = true;
      const mat = this.particles.points.material as THREE.PointsMaterial;
      mat.opacity = Math.max(0, 1 - this.particles.age / this.particles.maxAge);

      if (this.particles.age >= this.particles.maxAge) {
        this.scene.remove(this.particles.points);
        this.particles.points.geometry.dispose();
        mat.dispose();
        this.particles = null;
      }
    }

    // 5. 席位举牌与领先光环
    for (const rig of this.seatRigs) {
      rig.paddleProgress += (rig.targetPaddle - rig.paddleProgress) * Math.min(1, dt * 10);
      rig.paddlePivot.rotation.x = THREE.MathUtils.lerp(0.95, 0.05, rig.paddleProgress);
      rig.paddlePivot.position.y = THREE.MathUtils.lerp(0.76, 1.02, rig.paddleProgress);

      const targetHaloOpacity = rig.isLeading ? 0.85 : 0;
      rig.haloMat.opacity += (targetHaloOpacity - rig.haloMat.opacity) * Math.min(1, dt * 8);
      if (rig.isLeading) {
        rig.haloMesh.rotation.z += dt * 1.4;
      }
    }

    // 6. 自动导播运镜
    if (!this.userIntervened) {
      const lerpFactor = Math.min(1, dt * 3.2);
      this.camera.position.lerp(this.desiredCamPos, lerpFactor);
      this.controls.target.lerp(this.desiredLookAt, lerpFactor);
    }
    this.controls.update();

    this.renderer.render(this.scene, this.camera);

    // 7. 3D-to-2D 投影坐标更新
    if (this.onProjectionUpdate) {
      const w = this.container.clientWidth;
      const h = this.container.clientHeight;
      if (w > 0 && h > 0) {
        const exhibitAnchor = this.projectPoint(new THREE.Vector3(0, 2.05, 0), w, h);
        const seatAnchors = this.seatRigs.map((rig) => this.projectPoint(rig.anchorWorld, w, h));
        this.onProjectionUpdate({ exhibitAnchor, seatAnchors });
      }
    }
  };
}
