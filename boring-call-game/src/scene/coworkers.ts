import * as THREE from "three";
import { COWORKER_LIST } from "../data/scenarios";
import { CoworkerId, CoworkerMood, CoworkerProfile } from "../types";
import {
  addCartoonOutline,
  createComicSprite,
  INK_COLOR,
  makeCartoonMesh,
  makeToonMaterial,
} from "./toonUtils";

export class CoworkerAvatar {
  public readonly id: CoworkerId;
  public readonly profile: CoworkerProfile;
  public readonly group = new THREE.Group();

  private readonly characterRoot = new THREE.Group();
  private readonly headGroup = new THREE.Group();
  private readonly mouthMesh: THREE.Mesh;
  private readonly leftEye: THREE.Group;
  private readonly rightEye: THREE.Group;
  private readonly leftBrow: THREE.Mesh;
  private readonly rightBrow: THREE.Mesh;
  private readonly leftArm: THREE.Group;
  private readonly rightArm: THREE.Group;
  private readonly borderMat: THREE.MeshBasicMaterial;
  private readonly propSpinners: THREE.Object3D[] = [];

  private mood: CoworkerMood = "idle";
  private speaking = false;
  private speakEnergy = 0;
  private blinkTimer = 1.5 + Math.random() * 2.5;
  private blinkPhase = 0;
  private popSprite: THREE.Sprite | null = null;
  private popTimer = 0;
  private leanZ = 0;

  constructor(profile: CoworkerProfile) {
    this.id = profile.id;
    this.profile = profile;

    const boothW = 1.56;
    const boothH = 0.98;
    const boothD = 0.72;

    // Mini 3D webcam room (back, side, floor, ceiling panels)
    const wallMat = makeToonMaterial(profile.wallHex);
    const sideMat = makeToonMaterial(
      new THREE.Color(profile.wallHex).multiplyScalar(0.92)
    );
    const floorMat = makeToonMaterial(
      new THREE.Color(profile.wallHex).multiplyScalar(0.84)
    );

    const backWall = new THREE.Mesh(
      new THREE.PlaneGeometry(boothW, boothH),
      wallMat
    );
    backWall.position.set(0, 0, -boothD);
    backWall.receiveShadow = true;
    this.group.add(backWall);

    const leftWall = new THREE.Mesh(
      new THREE.PlaneGeometry(boothD, boothH),
      sideMat
    );
    leftWall.rotation.y = Math.PI / 2;
    leftWall.position.set(-boothW / 2, 0, -boothD / 2);
    this.group.add(leftWall);

    const rightWall = new THREE.Mesh(
      new THREE.PlaneGeometry(boothD, boothH),
      sideMat
    );
    rightWall.rotation.y = -Math.PI / 2;
    rightWall.position.set(boothW / 2, 0, -boothD / 2);
    this.group.add(rightWall);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(boothW, boothD),
      floorMat
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, -boothH / 2, -boothD / 2);
    this.group.add(floor);

    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(boothW, boothD),
      sideMat
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, boothH / 2, -boothD / 2);
    this.group.add(ceiling);

    // Individual background props inside each webcam booth
    this.buildBoothDecor(profile.id, boothW, boothH, boothD);

    // Speaking highlight rim around front of webcam booth
    this.borderMat = new THREE.MeshBasicMaterial({ color: INK_COLOR });
    const frameThick = 0.042;
    const topRim = new THREE.Mesh(
      new THREE.BoxGeometry(boothW + frameThick, frameThick, 0.04),
      this.borderMat
    );
    topRim.position.set(0, boothH / 2, 0.01);
    const botRim = topRim.clone();
    botRim.position.y = -boothH / 2;
    const leftRim = new THREE.Mesh(
      new THREE.BoxGeometry(frameThick, boothH + frameThick, 0.04),
      this.borderMat
    );
    leftRim.position.set(-boothW / 2, 0, 0.01);
    const rightRim = leftRim.clone();
    rightRim.position.x = boothW / 2;
    this.group.add(topRim, botRim, leftRim, rightRim);

    // Nameplate sticker at bottom-left of booth
    const tagSprite = this.createNameTag(profile.name, profile.badgeColor);
    tagSprite.position.set(-boothW / 2 + 0.34, -boothH / 2 + 0.11, 0.05);
    this.group.add(tagSprite);

    // Character root centered inside the booth
    this.characterRoot.position.set(0, -0.34, -0.32);
    this.group.add(this.characterRoot);

    // Torso
    const torso = makeCartoonMesh(
      new THREE.CylinderGeometry(0.2, 0.27, 0.42, 14),
      profile.shirtHex,
      { outline: 1.07 }
    );
    torso.position.y = 0.14;
    this.characterRoot.add(torso);

    // Shirt collar / tie detail
    if (profile.id === "greg") {
      const tie = makeCartoonMesh(
        new THREE.ConeGeometry(0.05, 0.24, 4),
        profile.accentHex,
        { outline: 1.1 }
      );
      tie.rotation.z = Math.PI;
      tie.position.set(0, 0.18, 0.22);
      this.characterRoot.add(tie);
    } else if (profile.id === "brenda") {
      const collar = makeCartoonMesh(
        new THREE.TorusGeometry(0.13, 0.032, 8, 16),
        "#FFF6E5",
        { outline: 1.08 }
      );
      collar.rotation.x = Math.PI / 2;
      collar.position.set(0, 0.34, 0.02);
      this.characterRoot.add(collar);
    } else if (profile.id === "priya") {
      // Studio headphones around neck
      const band = makeCartoonMesh(
        new THREE.TorusGeometry(0.16, 0.028, 8, 18, Math.PI * 1.35),
        "#1F1D2B",
        { outline: false }
      );
      band.rotation.x = Math.PI / 2 + 0.25;
      band.rotation.z = -Math.PI * 0.18;
      band.position.set(0, 0.34, 0.03);
      this.characterRoot.add(band);

      const cupGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.04, 12);
      const cupL = makeCartoonMesh(cupGeo, "#FFD166", { outline: 1.1 });
      cupL.rotation.z = Math.PI / 2;
      cupL.position.set(-0.15, 0.3, 0.11);
      const cupR = makeCartoonMesh(cupGeo, "#FFD166", { outline: 1.1 });
      cupR.rotation.z = Math.PI / 2;
      cupR.position.set(0.15, 0.3, 0.11);
      this.characterRoot.add(cupL, cupR);
    }

    // Arms (cute stubby waving cartoon arms)
    this.leftArm = this.buildArm(-1, profile.shirtHex, profile.skinHex);
    this.rightArm = this.buildArm(1, profile.shirtHex, profile.skinHex);
    this.characterRoot.add(this.leftArm, this.rightArm);

    // Head group
    this.headGroup.position.set(0, 0.54, 0.02);
    this.characterRoot.add(this.headGroup);

    const headGeo = new THREE.SphereGeometry(0.24, 18, 16);
    const head = makeCartoonMesh(headGeo, profile.skinHex, { outline: 1.065 });
    head.scale.set(1.0, 1.04, 0.96);
    this.headGroup.add(head);

    // Ears
    const earGeo = new THREE.SphereGeometry(0.055, 10, 10);
    const earL = makeCartoonMesh(earGeo, profile.skinHex, { outline: 1.12 });
    earL.position.set(-0.23, 0, -0.01);
    const earR = makeCartoonMesh(earGeo, profile.skinHex, { outline: 1.12 });
    earR.position.set(0.23, 0, -0.01);
    this.headGroup.add(earL, earR);

    // Cute cartoon nose
    const nose = makeCartoonMesh(
      new THREE.SphereGeometry(0.042, 10, 10),
      new THREE.Color(profile.skinHex).multiplyScalar(0.92),
      { outline: 1.14 }
    );
    nose.position.set(0, -0.015, 0.23);
    this.headGroup.add(nose);

    // Rosy cartoon cheeks
    const cheekMat = makeToonMaterial("#FF8FA3");
    const cheekGeo = new THREE.CircleGeometry(0.038, 12);
    const cheekL = new THREE.Mesh(cheekGeo, cheekMat);
    cheekL.position.set(-0.135, -0.05, 0.205);
    cheekL.rotation.y = -0.35;
    const cheekR = new THREE.Mesh(cheekGeo, cheekMat);
    cheekR.position.set(0.135, -0.05, 0.205);
    cheekR.rotation.y = 0.35;
    this.headGroup.add(cheekL, cheekR);

    // Eyes
    this.leftEye = this.buildEye();
    this.leftEye.position.set(-0.088, 0.045, 0.2);
    this.rightEye = this.buildEye();
    this.rightEye.position.set(0.088, 0.045, 0.2);
    this.headGroup.add(this.leftEye, this.rightEye);

    // Eyebrows
    const browGeo = new THREE.BoxGeometry(0.095, 0.026, 0.028);
    const browColor = profile.id === "greg" ? "#E2E8F0" : profile.hairHex;
    this.leftBrow = makeCartoonMesh(browGeo, browColor, { outline: 1.14 });
    this.leftBrow.position.set(-0.088, 0.125, 0.21);
    this.rightBrow = makeCartoonMesh(browGeo, browColor, { outline: 1.14 });
    this.rightBrow.position.set(0.088, 0.125, 0.21);
    this.headGroup.add(this.leftBrow, this.rightBrow);

    // Animated mouth
    this.mouthMesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.032, 0.045, 6, 10),
      new THREE.MeshBasicMaterial({ color: INK_COLOR })
    );
    this.mouthMesh.rotation.z = Math.PI / 2;
    this.mouthMesh.position.set(0, -0.105, 0.215);
    this.mouthMesh.scale.set(0.55, 1.0, 0.6);
    this.headGroup.add(this.mouthMesh);

    // Character-specific hair & signature accessories
    this.buildHairAndAccessories(profile);
  }

  private buildArm(
    side: -1 | 1,
    shirtHex: string,
    skinHex: string
  ): THREE.Group {
    const arm = new THREE.Group();
    arm.position.set(side * 0.24, 0.25, 0.02);

    const sleeve = makeCartoonMesh(
      new THREE.CapsuleGeometry(0.052, 0.16, 6, 10),
      shirtHex,
      { outline: 1.1 }
    );
    sleeve.position.set(side * 0.05, -0.08, 0.04);
    sleeve.rotation.z = side * 0.35;
    arm.add(sleeve);

    const hand = makeCartoonMesh(
      new THREE.SphereGeometry(0.055, 10, 10),
      skinHex,
      { outline: 1.1 }
    );
    hand.position.set(side * 0.1, -0.18, 0.1);
    arm.add(hand);

    return arm;
  }

  private buildEye(): THREE.Group {
    const g = new THREE.Group();
    const sclera = new THREE.Mesh(
      new THREE.SphereGeometry(0.048, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    addCartoonOutline(sclera, 1.14, INK_COLOR);
    g.add(sclera);

    const pupil = new THREE.Mesh(
      new THREE.SphereGeometry(0.025, 10, 10),
      new THREE.MeshBasicMaterial({ color: INK_COLOR })
    );
    pupil.position.set(0, 0, 0.032);
    g.add(pupil);

    const glint = new THREE.Mesh(
      new THREE.SphereGeometry(0.009, 6, 6),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    glint.position.set(0.012, 0.014, 0.052);
    g.add(glint);

    return g;
  }

  private buildHairAndAccessories(profile: CoworkerProfile): void {
    const hair = profile.hairHex;

    if (profile.id === "brenda") {
      // Hair dome + cute high bun + oversized round glasses
      const dome = makeCartoonMesh(
        new THREE.SphereGeometry(0.25, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
        hair,
        { outline: 1.06 }
      );
      dome.position.set(0, 0.03, -0.02);
      this.headGroup.add(dome);

      const bun = makeCartoonMesh(new THREE.SphereGeometry(0.11, 12, 12), hair, {
        outline: 1.08,
      });
      bun.position.set(0, 0.29, -0.05);
      this.headGroup.add(bun);

      const band = makeCartoonMesh(
        new THREE.TorusGeometry(0.075, 0.018, 8, 14),
        "#FFD166",
        { outline: false }
      );
      band.rotation.x = Math.PI / 2;
      band.position.set(0, 0.24, -0.05);
      this.headGroup.add(band);

      // Oversized glasses
      const glassMat = new THREE.MeshBasicMaterial({ color: INK_COLOR });
      const ringGeo = new THREE.TorusGeometry(0.072, 0.011, 8, 18);
      const glL = new THREE.Mesh(ringGeo, glassMat);
      glL.position.set(-0.088, 0.045, 0.235);
      const glR = new THREE.Mesh(ringGeo, glassMat);
      glR.position.set(0.088, 0.045, 0.235);
      const bridge = new THREE.Mesh(
        new THREE.BoxGeometry(0.05, 0.014, 0.014),
        glassMat
      );
      bridge.position.set(0, 0.05, 0.235);
      this.headGroup.add(glL, glR, bridge);
    } else if (profile.id === "chad") {
      // Spiky golden surfer hair + neon sunglasses perched on forehead
      const spikes = [
        { x: -0.11, y: 0.23, z: 0.06, rz: 0.45, s: 1.0 },
        { x: -0.03, y: 0.28, z: 0.08, rz: 0.12, s: 1.15 },
        { x: 0.06, y: 0.27, z: 0.06, rz: -0.22, s: 1.1 },
        { x: 0.14, y: 0.21, z: 0.02, rz: -0.55, s: 0.9 },
        { x: 0, y: 0.23, z: -0.08, rz: 0.0, s: 1.1 },
      ];
      for (const sp of spikes) {
        const cone = makeCartoonMesh(
          new THREE.ConeGeometry(0.075 * sp.s, 0.16 * sp.s, 7),
          hair,
          { outline: 1.08 }
        );
        cone.position.set(sp.x, sp.y, sp.z);
        cone.rotation.z = sp.rz;
        cone.rotation.x = 0.2;
        this.headGroup.add(cone);
      }

      // Sunglasses perched up on forehead
      const shadeMat = makeToonMaterial("#F472B6");
      const lensGeo = new THREE.BoxGeometry(0.095, 0.055, 0.025);
      const sL = new THREE.Mesh(lensGeo, shadeMat);
      sL.position.set(-0.075, 0.185, 0.185);
      sL.rotation.x = -0.35;
      addCartoonOutline(sL, 1.12);
      const sR = new THREE.Mesh(lensGeo, shadeMat);
      sR.position.set(0.075, 0.185, 0.185);
      sR.rotation.x = -0.35;
      addCartoonOutline(sR, 1.12);
      this.headGroup.add(sL, sR);
    } else if (profile.id === "priya") {
      // Sleek dark hair cap + swoopy side bangs + energetic ponytail
      const cap = makeCartoonMesh(
        new THREE.SphereGeometry(0.255, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.48),
        hair,
        { outline: 1.05 }
      );
      cap.position.set(0, 0.085, -0.02);
      this.headGroup.add(cap);

      const bang = makeCartoonMesh(
        new THREE.CapsuleGeometry(0.04, 0.14, 6, 8),
        hair,
        { outline: 1.06 }
      );
      bang.position.set(0.11, 0.205, 0.15);
      bang.rotation.z = 1.08;
      this.headGroup.add(bang);

      const tail = makeCartoonMesh(
        new THREE.CapsuleGeometry(0.068, 0.22, 6, 10),
        hair,
        { outline: 1.08 }
      );
      tail.position.set(-0.23, 0.09, -0.14);
      tail.rotation.z = 0.45;
      this.headGroup.add(tail);
    } else if (profile.id === "greg") {
      // Sculpted executive silver hair + side temples + glorious cartoon mustache!
      const hairCap = makeCartoonMesh(
        new THREE.SphereGeometry(0.255, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.46),
        hair,
        { outline: 1.06 }
      );
      hairCap.position.set(0, 0.065, -0.015);
      this.headGroup.add(hairCap);

      const waveFront = makeCartoonMesh(
        new THREE.CapsuleGeometry(0.062, 0.22, 8, 12),
        hair,
        { outline: 1.07 }
      );
      waveFront.rotation.z = Math.PI / 2 - 0.14;
      waveFront.position.set(-0.02, 0.245, 0.11);
      this.headGroup.add(waveFront);

      const puffSide = makeCartoonMesh(
        new THREE.SphereGeometry(0.085, 10, 10),
        hair,
        { outline: 1.08 }
      );
      puffSide.scale.set(1.15, 0.85, 1.05);
      puffSide.position.set(0.14, 0.21, 0.05);
      this.headGroup.add(puffSide);

      // Bushy executive mustache
      const stacheL = makeCartoonMesh(
        new THREE.CapsuleGeometry(0.034, 0.085, 6, 8),
        "#E2E8F0",
        { outline: 1.12 }
      );
      stacheL.rotation.z = Math.PI / 2 - 0.22;
      stacheL.position.set(-0.065, -0.068, 0.225);
      const stacheR = makeCartoonMesh(
        new THREE.CapsuleGeometry(0.034, 0.085, 6, 8),
        "#E2E8F0",
        { outline: 1.12 }
      );
      stacheR.rotation.z = Math.PI / 2 + 0.22;
      stacheR.position.set(0.065, -0.068, 0.225);
      this.headGroup.add(stacheL, stacheR);
    }
  }

  private buildBoothDecor(
    id: CoworkerId,
    boothW: number,
    boothH: number,
    boothD: number
  ): void {
    const zBack = -boothD + 0.08;
    if (id === "brenda") {
      // Floating shelf + mini plant + framed sticky board
      const shelf = makeCartoonMesh(
        new THREE.BoxGeometry(0.55, 0.04, 0.14),
        "#D97706",
        { outline: 1.08 }
      );
      shelf.position.set(0.42, 0.16, zBack + 0.04);
      this.group.add(shelf);

      const pot = makeCartoonMesh(
        new THREE.CylinderGeometry(0.055, 0.04, 0.08, 10),
        "#FF6B4A",
        { outline: 1.1 }
      );
      pot.position.set(0.48, 0.22, zBack + 0.04);
      const leaf = makeCartoonMesh(
        new THREE.DodecahedronGeometry(0.075, 0),
        "#22C55E",
        { outline: 1.09 }
      );
      leaf.position.set(0.48, 0.3, zBack + 0.04);
      this.group.add(pot, leaf);

      const frame = makeCartoonMesh(
        new THREE.BoxGeometry(0.32, 0.24, 0.03),
        "#FFF6E5",
        { outline: 1.08 }
      );
      frame.position.set(-0.46, 0.2, zBack);
      this.group.add(frame);
    } else if (id === "chad") {
      // Glowing neon ring-light + hustle bar chart
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.24, 0.025, 10, 24),
        new THREE.MeshBasicMaterial({ color: 0xf472b6 })
      );
      ring.position.set(-0.44, 0.16, zBack + 0.02);
      this.group.add(ring);

      const board = makeCartoonMesh(
        new THREE.BoxGeometry(0.44, 0.3, 0.03),
        "#FFFFFF",
        { outline: 1.06 }
      );
      board.position.set(0.46, 0.18, zBack);
      this.group.add(board);

      const bar1 = makeCartoonMesh(
        new THREE.BoxGeometry(0.06, 0.08, 0.04),
        "#38BDF8",
        { outline: false }
      );
      bar1.position.set(0.36, 0.11, zBack + 0.02);
      const bar2 = makeCartoonMesh(
        new THREE.BoxGeometry(0.06, 0.18, 0.04),
        "#22C55E",
        { outline: false }
      );
      bar2.position.set(0.47, 0.16, zBack + 0.02);
      this.group.add(bar1, bar2);
    } else if (id === "priya") {
      // Glowing code monitor on background desk
      const miniScreen = makeCartoonMesh(
        new THREE.BoxGeometry(0.48, 0.3, 0.04),
        "#1E293B",
        { outline: 1.07 }
      );
      miniScreen.position.set(-0.44, 0.1, zBack + 0.04);
      const glow = new THREE.Mesh(
        new THREE.PlaneGeometry(0.4, 0.22),
        new THREE.MeshBasicMaterial({ color: 0x34d399 })
      );
      glow.position.set(-0.44, 0.1, zBack + 0.07);
      this.group.add(miniScreen, glow);

      // Tiny background duck
      const miniDuck = makeCartoonMesh(
        new THREE.SphereGeometry(0.06, 10, 10),
        "#FFD166",
        { outline: 1.12 }
      );
      miniDuck.position.set(0.5, -0.25, zBack + 0.08);
      this.group.add(miniDuck);
    } else if (id === "greg") {
      // Executive spinning mini globe + golden award plaque
      const stand = makeCartoonMesh(
        new THREE.CylinderGeometry(0.05, 0.07, 0.08, 10),
        "#92400E",
        { outline: 1.1 }
      );
      stand.position.set(0.5, -0.12, zBack + 0.1);
      const globe = makeCartoonMesh(
        new THREE.IcosahedronGeometry(0.11, 1),
        "#38BDF8",
        { outline: 1.08 }
      );
      globe.position.set(0.5, 0.02, zBack + 0.1);
      this.propSpinners.push(globe);
      this.group.add(stand, globe);

      const plaque = makeCartoonMesh(
        new THREE.BoxGeometry(0.32, 0.24, 0.03),
        "#FBBF24",
        { outline: 1.08 }
      );
      plaque.position.set(-0.48, 0.2, zBack);
      this.group.add(plaque);
    }
    void boothW;
    void boothH;
  }

  private createNameTag(name: string, badgeColor: string): THREE.Sprite {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 72;
    const ctx = canvas.getContext("2d")!;

    ctx.fillStyle = "#1F1D2B";
    ctx.beginPath();
    ctx.roundRect(10, 10, 236, 54, 16);
    ctx.fill();

    ctx.fillStyle = badgeColor;
    ctx.beginPath();
    ctx.arc(38, 37, 12, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#FFF6E5";
    ctx.font = "800 32px 'Fredoka', sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(name, 62, 39);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: tex, transparent: true })
    );
    sprite.scale.set(0.56, 0.16, 1);
    return sprite;
  }

  public setMood(mood: CoworkerMood): void {
    this.mood = mood;
  }

  public setSpeaking(speaking: boolean): void {
    this.speaking = speaking;
    if (speaking) {
      this.speakEnergy = 1;
    }
  }

  public pulseSpeech(): void {
    this.speakEnergy = 1;
  }

  public showPop(
    text: string,
    bgColor = "#FFD166",
    duration = 1.6
  ): void {
    if (this.popSprite) {
      this.group.remove(this.popSprite);
      this.popSprite.material.map?.dispose();
      this.popSprite.material.dispose();
    }
    this.popSprite = createComicSprite(text, bgColor, "#1F1D2B", "#1F1D2B");
    this.popSprite.position.set(0.45, 0.28, 0.12);
    this.group.add(this.popSprite);
    this.popTimer = duration;
  }

  public update(dt: number, elapsed: number, idxOffset: number): void {
    // Background props
    for (const s of this.propSpinners) {
      s.rotation.y += dt * 0.7;
    }

    // Active border glow
    if (this.speaking) {
      this.borderMat.color.setHex(0x34d399);
    } else if (this.mood === "staring") {
      this.borderMat.color.setHex(0xff6b4a);
    } else if (this.mood === "happy") {
      this.borderMat.color.setHex(0xffd166);
    } else {
      this.borderMat.color.setHex(INK_COLOR);
    }

    // Decay speech energy
    this.speakEnergy = Math.max(0, this.speakEnergy - dt * 5.2);

    // Target lean & posture by mood
    const targetLean =
      this.mood === "staring"
        ? 0.24
        : this.mood === "shocked"
          ? -0.14
          : this.speaking
            ? 0.08
            : 0;
    this.leanZ += (targetLean - this.leanZ) * Math.min(1, dt * 8);
    this.characterRoot.position.z = -0.32 + this.leanZ;

    // Idle breathing / excitement bounce
    const bounceSpeed = this.mood === "happy" ? 11 : this.speaking ? 7 : 2.1;
    const bounceAmp = this.mood === "happy" ? 0.055 : this.speaking ? 0.022 : 0.012;
    this.characterRoot.position.y =
      -0.34 + Math.sin(elapsed * bounceSpeed + idxOffset) * bounceAmp;

    // Head bob & orientation
    if (this.mood === "staring") {
      this.headGroup.rotation.y = Math.sin(elapsed * 2.5 + idxOffset) * 0.04;
      this.headGroup.rotation.x = 0.08;
      this.headGroup.rotation.z = Math.sin(elapsed * 1.8) * 0.06;
    } else if (this.mood === "suspicious") {
      this.headGroup.rotation.y = 0.14;
      this.headGroup.rotation.z = -0.16;
      this.headGroup.rotation.x = 0.04;
    } else if (this.mood === "shocked") {
      this.headGroup.rotation.x = -0.16;
      this.headGroup.rotation.z = Math.sin(elapsed * 26) * 0.05;
      this.headGroup.rotation.y = 0;
    } else if (this.mood === "happy") {
      this.headGroup.rotation.x = Math.sin(elapsed * 9) * 0.12;
      this.headGroup.rotation.z = Math.sin(elapsed * 5 + idxOffset) * 0.1;
      this.headGroup.rotation.y = 0;
    } else {
      this.headGroup.rotation.y = Math.sin(elapsed * 0.9 + idxOffset) * 0.12;
      this.headGroup.rotation.x = Math.sin(elapsed * 1.4 + idxOffset) * 0.04;
      this.headGroup.rotation.z = this.speaking
        ? Math.sin(elapsed * 8) * 0.09
        : Math.sin(elapsed * 0.7 + idxOffset) * 0.04;
    }

    // Mouth flap
    if (this.mood === "shocked") {
      this.mouthMesh.scale.set(1.35, 0.95, 0.9);
    } else if (this.speaking) {
      const flap =
        0.55 + Math.abs(Math.sin(elapsed * 24 + idxOffset)) * (0.7 + this.speakEnergy * 0.7);
      this.mouthMesh.scale.set(flap, 1.08, 0.7);
    } else if (this.mood === "happy") {
      this.mouthMesh.scale.set(0.85, 1.25, 0.7);
    } else if (this.mood === "staring" || this.mood === "suspicious") {
      this.mouthMesh.scale.set(0.32, 0.95, 0.5);
    } else {
      this.mouthMesh.scale.set(0.42, 0.9, 0.5);
    }

    // Eyebrows expression
    if (this.mood === "staring") {
      this.leftBrow.rotation.z = -0.26;
      this.rightBrow.rotation.z = 0.26;
      this.leftBrow.position.y = 0.115;
      this.rightBrow.position.y = 0.115;
    } else if (this.mood === "suspicious") {
      this.leftBrow.rotation.z = 0.25;
      this.rightBrow.rotation.z = -0.18;
      this.leftBrow.position.y = 0.145;
      this.rightBrow.position.y = 0.105;
    } else if (this.mood === "shocked") {
      this.leftBrow.rotation.z = 0.22;
      this.rightBrow.rotation.z = -0.22;
      this.leftBrow.position.y = 0.165;
      this.rightBrow.position.y = 0.165;
    } else if (this.mood === "happy") {
      this.leftBrow.rotation.z = 0.12;
      this.rightBrow.rotation.z = -0.12;
      this.leftBrow.position.y = 0.145;
      this.rightBrow.position.y = 0.145;
    } else {
      this.leftBrow.rotation.z = 0;
      this.rightBrow.rotation.z = 0;
      this.leftBrow.position.y = 0.128;
      this.rightBrow.position.y = 0.128;
    }

    // Blink animation
    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0) {
      this.blinkPhase = 0.16;
      this.blinkTimer = 2.0 + Math.random() * 3.2;
    }
    let eyeScaleY = 1;
    if (this.blinkPhase > 0) {
      this.blinkPhase = Math.max(0, this.blinkPhase - dt);
      eyeScaleY = Math.max(0.12, Math.abs((this.blinkPhase / 0.16) * 2 - 1));
    } else if (this.mood === "suspicious") {
      eyeScaleY = 0.58;
    } else if (this.mood === "shocked") {
      eyeScaleY = 1.25;
    }
    this.leftEye.scale.y = eyeScaleY;
    this.rightEye.scale.y = eyeScaleY;

    // Arms gesturing
    if (this.mood === "happy") {
      this.leftArm.rotation.z = -1.1 + Math.sin(elapsed * 12) * 0.25;
      this.rightArm.rotation.z = 1.1 - Math.sin(elapsed * 12) * 0.25;
      this.leftArm.rotation.x = -0.4;
      this.rightArm.rotation.x = -0.4;
    } else if (this.speaking) {
      this.leftArm.rotation.x = -0.45 + Math.sin(elapsed * 9 + idxOffset) * 0.35;
      this.rightArm.rotation.x = -0.45 + Math.cos(elapsed * 8 + idxOffset) * 0.35;
      this.leftArm.rotation.z = -0.2;
      this.rightArm.rotation.z = 0.2;
    } else if (this.mood === "staring") {
      this.leftArm.rotation.x = -0.65;
      this.rightArm.rotation.x = -0.65;
      this.leftArm.rotation.z = 0.22;
      this.rightArm.rotation.z = -0.22;
    } else if (this.mood === "shocked") {
      this.leftArm.rotation.z = -1.45;
      this.rightArm.rotation.z = 1.45;
      this.leftArm.rotation.x = -0.8;
      this.rightArm.rotation.x = -0.8;
    } else {
      this.leftArm.rotation.x = -0.1;
      this.rightArm.rotation.x = -0.1;
      this.leftArm.rotation.z = Math.sin(elapsed * 1.5 + idxOffset) * 0.06;
      this.rightArm.rotation.z = -Math.sin(elapsed * 1.5 + idxOffset) * 0.06;
    }

    // Pop sprite fade & float
    if (this.popSprite) {
      this.popTimer -= dt;
      this.popSprite.position.y += dt * 0.08;
      const pulse = 1 + Math.sin(elapsed * 14) * 0.06;
      this.popSprite.scale.set(0.68 * pulse, 0.34 * pulse, 1);
      if (this.popTimer <= 0) {
        this.group.remove(this.popSprite);
        this.popSprite.material.map?.dispose();
        this.popSprite.material.dispose();
        this.popSprite = null;
      }
    }
  }
}

export function createCoworkerGrid(): {
  gridGroup: THREE.Group;
  avatars: Record<CoworkerId, CoworkerAvatar>;
} {
  const gridGroup = new THREE.Group();
  const avatars = {} as Record<CoworkerId, CoworkerAvatar>;

  const positions: [number, number][] = [
    [-0.82, 0.53], // Brenda (top-left)
    [0.82, 0.53], // Chad (top-right)
    [-0.82, -0.53], // Priya (bottom-left)
    [0.82, -0.53], // Greg (bottom-right)
  ];

  COWORKER_LIST.forEach((profile, index) => {
    const avatar = new CoworkerAvatar(profile);
    const [x, y] = positions[index];
    avatar.group.position.set(x, y, 0);
    gridGroup.add(avatar.group);
    avatars[profile.id] = avatar;
  });

  return { gridGroup, avatars };
}
