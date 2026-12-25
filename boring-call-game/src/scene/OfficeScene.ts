import * as THREE from "three";
import {
  CameraTarget,
  CoworkerId,
  CoworkerMood,
  MeetingScenario,
} from "../types";
import { CoworkerAvatar, createCoworkerGrid } from "./coworkers";
import { DeskEnvironment, InteractivePropId } from "./deskProps";
import { createComicSprite } from "./toonUtils";

interface CameraPreset {
  pos: THREE.Vector3;
  lookAt: THREE.Vector3;
  fov: number;
}

const CAMERA_PRESETS: Record<CameraTarget, CameraPreset> = {
  desk: {
    pos: new THREE.Vector3(0, 2.38, 5.75),
    lookAt: new THREE.Vector3(0, 1.1, 0.05),
    fov: 48,
  },
  spotlight: {
    pos: new THREE.Vector3(0, 1.92, 5.05),
    lookAt: new THREE.Vector3(0, 1.24, -0.45),
    fov: 46,
  },
  stickies: {
    pos: new THREE.Vector3(1.55, 1.22, 1.75),
    lookAt: new THREE.Vector3(1.58, 0.92, -0.35),
    fov: 42,
  },
  phone: {
    pos: new THREE.Vector3(1.05, 1.15, 2.68),
    lookAt: new THREE.Vector3(1.75, 0.42, 0.92),
    fov: 42,
  },
  notebook: {
    pos: new THREE.Vector3(-1.12, 1.85, 2.38),
    lookAt: new THREE.Vector3(-1.68, 0.08, 0.92),
    fov: 44,
  },
};

interface ConfettiPiece {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  life: number;
}

interface SleepZParticle {
  sprite: THREE.Sprite;
  life: number;
  maxLife: number;
}

export class OfficeScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly desk: DeskEnvironment;
  private readonly avatars: Record<CoworkerId, CoworkerAvatar>;
  private readonly panicLight: THREE.PointLight;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();

  private readonly currentLookAt = new THREE.Vector3(0, 1.24, -0.35);
  private cameraTarget: CameraTarget = "desk";
  private mouseParallax = { x: 0, y: 0 };
  private shakeTime = 0;
  private shakeIntensity = 0;
  private panicLevel = 0;
  private boredomLevel = 0;

  private readonly confetti: ConfettiPiece[] = [];
  private readonly sleepZs: SleepZParticle[] = [];
  private zSpawnCooldown = 0;

  private hoveredProp: InteractivePropId | null = null;
  private onPropClick: (id: InteractivePropId) => void;
  private onHoverChange: (label: string | null, id: InteractivePropId | null) => void;

  private rafId = 0;
  private lastTime = performance.now();
  private elapsed = 0;

  constructor(
    container: HTMLElement,
    callbacks: {
      onPropClick: (id: InteractivePropId) => void;
      onHoverChange: (label: string | null, id: InteractivePropId | null) => void;
    }
  ) {
    this.onPropClick = callbacks.onPropClick;
    this.onHoverChange = callbacks.onHoverChange;

    this.scene.background = new THREE.Color("#FFEED2");
    this.scene.fog = new THREE.Fog("#FFEED2", 9.5, 19);

    this.camera = new THREE.PerspectiveCamera(
      46,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.1,
      40
    );
    this.camera.position.copy(CAMERA_PRESETS.desk.pos);
    this.camera.lookAt(CAMERA_PRESETS.desk.lookAt);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    // Bright cartoon lighting rig
    const hemi = new THREE.HemisphereLight(0xfff8eb, 0xd8b4fe, 1.15);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff2d6, 1.55);
    keyLight.position.set(-3.2, 6.4, 5.2);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 16;
    keyLight.shadow.camera.left = -5;
    keyLight.shadow.camera.right = 5;
    keyLight.shadow.camera.top = 5;
    keyLight.shadow.camera.bottom = -4;
    keyLight.shadow.bias = -0.001;
    this.scene.add(keyLight);

    const screenFill = new THREE.PointLight(0xbae6fd, 0.9, 6.5, 1.4);
    screenFill.position.set(0, 1.6, 0.95);
    this.scene.add(screenFill);

    this.panicLight = new THREE.PointLight(0xff4d4d, 0, 8, 1.3);
    this.panicLight.position.set(0, 2.3, 1.6);
    this.scene.add(this.panicLight);

    // Desk & 3D Coworker Grid
    this.desk = new DeskEnvironment();
    this.scene.add(this.desk.group);

    const { gridGroup, avatars } = createCoworkerGrid();
    this.avatars = avatars;
    this.desk.monitorScreenAnchor.add(gridGroup);

    // Events
    window.addEventListener("resize", this.handleResize);
    this.renderer.domElement.addEventListener("pointermove", this.handlePointerMove);
    this.renderer.domElement.addEventListener("pointerdown", this.handlePointerDown);

    this.animate();
  }

  public setCameraTarget(target: CameraTarget): void {
    this.cameraTarget = target;
  }

  public getCameraTarget(): CameraTarget {
    return this.cameraTarget;
  }

  public triggerShake(intensity = 0.12, duration = 0.35): void {
    this.shakeIntensity = intensity;
    this.shakeTime = duration;
  }

  public setPanicLevel(level: number): void {
    this.panicLevel = THREE.MathUtils.clamp(level, 0, 1);
  }

  public setBoredomLevel(level: number): void {
    this.boredomLevel = THREE.MathUtils.clamp(level, 0, 1);
  }

  public setAllMoods(mood: CoworkerMood): void {
    (Object.values(this.avatars) as CoworkerAvatar[]).forEach((av) => {
      av.setMood(mood);
    });
  }

  public setCoworkerMood(id: CoworkerId, mood: CoworkerMood): void {
    this.avatars[id].setMood(mood);
  }

  public setActiveSpeaker(id: CoworkerId | null): void {
    (Object.values(this.avatars) as CoworkerAvatar[]).forEach((av) => {
      av.setSpeaking(av.id === id);
    });
  }

  public pulseSpeaker(id: CoworkerId): void {
    this.avatars[id].pulseSpeech();
  }

  public showCoworkerPop(
    id: CoworkerId,
    text: string,
    bgColor = "#FFD166",
    duration = 1.6
  ): void {
    this.avatars[id].showPop(text, bgColor, duration);
  }

  public updateScenarioClues(scenario: MeetingScenario): void {
    this.desk.updateScenarioClues(scenario);
  }

  public setWebcamStatus(mode: "idle" | "live" | "frozen" | "panic"): void {
    this.desk.setWebcamStatus(mode);
  }

  public triggerPhoneBuzz(unread: boolean): void {
    this.desk.triggerPhoneBuzz(unread);
  }

  public setPhoneUnread(unread: boolean): void {
    this.desk.setPhoneUnread(unread);
  }

  public triggerCoffeeSlurp(): void {
    this.desk.triggerCoffeeSlurp();
  }

  public triggerDuckSqueak(): void {
    this.desk.triggerDuckSqueak();
  }

  public toggleLamp(): boolean {
    return this.desk.toggleLamp();
  }

  public setClueAttention(active: boolean): void {
    this.desk.setClueAttention(active);
  }

  public spawnConfettiBurst(): void {
    const colors = [0xff6b4a, 0xffd166, 0x34d399, 0x38bdf8, 0xa78bfa];
    const geo = new THREE.BoxGeometry(0.09, 0.06, 0.02);
    for (let i = 0; i < 36; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: colors[i % colors.length],
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(
        (Math.random() - 0.5) * 1.4,
        1.5 + Math.random() * 0.5,
        0.5 + Math.random() * 0.5
      );
      this.scene.add(mesh);
      this.confetti.push({
        mesh,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * 3.4,
          2.2 + Math.random() * 2.6,
          (Math.random() - 0.3) * 2.2
        ),
        rotVel: new THREE.Vector3(
          Math.random() * 9,
          Math.random() * 9,
          Math.random() * 9
        ),
        life: 1.8 + Math.random() * 0.7,
      });
    }
  }

  private spawnSleepZ(): void {
    const sprite = createComicSprite("Zzz", "#FFF6E5", "#6366F1", "#1F1D2B");
    sprite.scale.set(0.45, 0.24, 1);
    const side = Math.random() < 0.5 ? -1 : 1;
    sprite.position.set(
      side * (1.8 + Math.random() * 0.7),
      1.3 + Math.random() * 0.6,
      1.3
    );
    this.scene.add(sprite);
    this.sleepZs.push({ sprite, life: 1.8, maxLife: 1.8 });
  }

  private handleResize = (): void => {
    const parent = this.renderer.domElement.parentElement;
    if (!parent) return;
    const w = parent.clientWidth;
    const h = Math.max(1, parent.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private handlePointerMove = (e: PointerEvent): void => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    this.mouseParallax.x = this.pointer.x;
    this.mouseParallax.y = this.pointer.y;

    this.raycaster.setFromCamera(this.pointer, this.camera);
    const propGroups = this.desk.interactiveProps.map((p) => p.group);
    const hits = this.raycaster.intersectObjects(propGroups, true);

    let hitId: InteractivePropId | null = null;
    for (const hit of hits) {
      const id = hit.object.userData.propId as InteractivePropId | undefined;
      if (id) {
        hitId = id;
        break;
      }
    }

    if (hitId !== this.hoveredProp) {
      this.hoveredProp = hitId;
      this.desk.setHovered(hitId);
      const found = this.desk.interactiveProps.find((p) => p.id === hitId);
      this.renderer.domElement.style.cursor = hitId ? "pointer" : "default";
      this.onHoverChange(found ? found.label : null, hitId);
    }
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    // Update raycast right on click too (supports touch/fast click)
    this.handlePointerMove(e);
    if (this.hoveredProp) {
      this.onPropClick(this.hoveredProp);
    }
  };

  private animate = (): void => {
    this.rafId = requestAnimationFrame(this.animate);

    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;
    this.elapsed += dt;

    // 1. Update 3D coworkers
    const list = Object.values(this.avatars) as CoworkerAvatar[];
    list.forEach((av, idx) => av.update(dt, this.elapsed, idx * 1.4));

    // 2. Update desk props
    this.desk.update(dt, this.elapsed);

    // 3. Panic pulse light
    if (this.panicLevel > 0.05) {
      const pulse = 0.65 + Math.sin(this.elapsed * 9.5) * 0.35;
      this.panicLight.intensity = this.panicLevel * 2.4 * pulse;
    } else {
      this.panicLight.intensity += (0 - this.panicLight.intensity) * Math.min(1, dt * 6);
    }

    // 4. Floating Zzzs when bored during ramble
    if (this.boredomLevel > 0.45) {
      this.zSpawnCooldown -= dt;
      if (this.zSpawnCooldown <= 0) {
        this.spawnSleepZ();
        this.zSpawnCooldown = 1.1 - this.boredomLevel * 0.45;
      }
    }
    for (let i = this.sleepZs.length - 1; i >= 0; i--) {
      const z = this.sleepZs[i];
      z.life -= dt;
      z.sprite.position.y += dt * 0.48;
      z.sprite.position.x += Math.sin(this.elapsed * 3 + i) * dt * 0.16;
      z.sprite.material.opacity = Math.max(0, z.life / z.maxLife);
      if (z.life <= 0) {
        this.scene.remove(z.sprite);
        z.sprite.material.map?.dispose();
        z.sprite.material.dispose();
        this.sleepZs.splice(i, 1);
      }
    }

    // 5. Confetti particles
    for (let i = this.confetti.length - 1; i >= 0; i--) {
      const c = this.confetti[i];
      c.life -= dt;
      c.vel.y -= 6.8 * dt;
      c.mesh.position.addScaledVector(c.vel, dt);
      c.mesh.rotation.x += c.rotVel.x * dt;
      c.mesh.rotation.y += c.rotVel.y * dt;
      c.mesh.rotation.z += c.rotVel.z * dt;
      if (c.life <= 0) {
        this.scene.remove(c.mesh);
        (c.mesh.material as THREE.Material).dispose();
        this.confetti.splice(i, 1);
      }
    }

    // 6. Camera choreography (smooth spring lerp + subtle parallax + bored sway + shake)
    const preset = CAMERA_PRESETS[this.cameraTarget];
    const parallaxAmt = this.cameraTarget === "desk" ? 0.18 : 0.06;
    const boredSwayX =
      this.boredomLevel > 0.2 && this.cameraTarget === "desk"
        ? Math.sin(this.elapsed * 0.9) * 0.16 * this.boredomLevel
        : 0;
    const boredDroopY =
      this.boredomLevel > 0.2 && this.cameraTarget === "desk"
        ? -0.1 * this.boredomLevel + Math.sin(this.elapsed * 1.4) * 0.04
        : 0;

    const desiredPos = preset.pos.clone();
    desiredPos.x += this.mouseParallax.x * parallaxAmt + boredSwayX;
    desiredPos.y += this.mouseParallax.y * parallaxAmt * 0.65 + boredDroopY;

    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
      const decay = this.shakeTime / 0.35;
      desiredPos.x += (Math.random() - 0.5) * this.shakeIntensity * decay;
      desiredPos.y += (Math.random() - 0.5) * this.shakeIntensity * decay;
    }

    const lerpRate = Math.min(1, dt * 6.5);
    this.camera.position.lerp(desiredPos, lerpRate);
    this.currentLookAt.lerp(preset.lookAt, lerpRate);
    this.camera.lookAt(this.currentLookAt);

    if (Math.abs(this.camera.fov - preset.fov) > 0.05) {
      this.camera.fov += (preset.fov - this.camera.fov) * lerpRate;
      this.camera.updateProjectionMatrix();
    }

    this.renderer.render(this.scene, this.camera);
  };

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener("resize", this.handleResize);
    this.renderer.domElement.removeEventListener(
      "pointermove",
      this.handlePointerMove
    );
    this.renderer.domElement.removeEventListener(
      "pointerdown",
      this.handlePointerDown
    );
    this.renderer.dispose();
  }
}
