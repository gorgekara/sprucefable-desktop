import * as THREE from "three";
import { MeetingScenario } from "../types";
import {
  addCartoonOutline,
  INK_COLOR,
  makeCartoonMesh,
  makeToonMaterial,
} from "./toonUtils";

export type InteractivePropId =
  | "stickies"
  | "phone"
  | "notebook"
  | "coffee"
  | "duck"
  | "lamp";

export interface InteractivePropHandle {
  id: InteractivePropId;
  group: THREE.Group;
  basePos: THREE.Vector3;
  baseScale: THREE.Vector3;
  label: string;
}

export class DeskEnvironment {
  public readonly group = new THREE.Group();
  public readonly monitorScreenAnchor = new THREE.Group();
  public readonly interactiveProps: InteractivePropHandle[] = [];
  public readonly lampLight: THREE.PointLight;
  public lampOn = true;

  private readonly webcamLedMat: THREE.MeshBasicMaterial;
  private readonly stickyTexture: THREE.CanvasTexture;
  private readonly stickyCanvas: HTMLCanvasElement;
  private readonly phoneTexture: THREE.CanvasTexture;
  private readonly phoneCanvas: HTMLCanvasElement;
  private readonly notebookTexture: THREE.CanvasTexture;
  private readonly notebookCanvas: HTMLCanvasElement;
  private readonly phoneBadgeMesh: THREE.Mesh;
  private readonly steamPuffs: THREE.Mesh[] = [];

  private coffeeTilt = 0;
  private duckSquash = 0;
  private phoneBuzzTimer = 0;
  private hoveredId: InteractivePropId | null = null;
  private attentionActive = false;

  constructor() {
    // 1. Cozy cartoon room backdrop
    this.buildRoomBackdrop();

    // 2. Chunky wooden desk + desk mat + keyboard + mouse + succulent
    this.buildDeskSurface();

    // 3. Chunky retro-modern 3D monitor casing (holds 2x2 3D coworker grid!)
    this.webcamLedMat = this.buildMonitorCasing();

    // 4. Interactive Sticky Notes Cluster on monitor bezel
    this.stickyCanvas = document.createElement("canvas");
    this.stickyCanvas.width = 512;
    this.stickyCanvas.height = 512;
    this.stickyTexture = new THREE.CanvasTexture(this.stickyCanvas);
    this.stickyTexture.colorSpace = THREE.SRGBColorSpace;
    this.buildStickyNotes();

    // 5. Interactive Buzzing Smartphone on right side of desk
    this.phoneCanvas = document.createElement("canvas");
    this.phoneCanvas.width = 384;
    this.phoneCanvas.height = 640;
    this.phoneTexture = new THREE.CanvasTexture(this.phoneCanvas);
    this.phoneTexture.colorSpace = THREE.SRGBColorSpace;
    this.phoneBadgeMesh = this.buildSmartphone();

    // 6. Interactive Open Spiral Notebook on left side of desk
    this.notebookCanvas = document.createElement("canvas");
    this.notebookCanvas.width = 640;
    this.notebookCanvas.height = 512;
    this.notebookTexture = new THREE.CanvasTexture(this.notebookCanvas);
    this.notebookTexture.colorSpace = THREE.SRGBColorSpace;
    this.buildNotebook();

    // 7. Interactive Steaming Coffee Mug (front-left)
    this.buildCoffeeMug();

    // 8. Interactive Squeaky Rubber Duck (front-right)
    this.buildRubberDuck();

    // 9. Interactive Articulated Cartoon Desk Lamp (back-left)
    this.lampLight = this.buildDeskLamp();

    // Draw initial placeholder textures before Round 1 begins
    this.drawDefaultTextures();
  }

  private registerInteractive(
    id: InteractivePropId,
    group: THREE.Group,
    label: string
  ): void {
    group.traverse((obj) => {
      obj.userData.propId = id;
    });
    this.interactiveProps.push({
      id,
      group,
      basePos: group.position.clone(),
      baseScale: group.scale.clone(),
      label,
    });
  }

  private buildRoomBackdrop(): void {
    // Sunny pastel back wall
    const backWall = new THREE.Mesh(
      new THREE.PlaneGeometry(18, 10),
      makeToonMaterial("#FFF3DC")
    );
    backWall.position.set(0, 3.2, -3.2);
    backWall.receiveShadow = true;
    this.group.add(backWall);

    // Wainscoting stripe along lower wall
    const lowerWall = new THREE.Mesh(
      new THREE.PlaneGeometry(18, 2.2),
      makeToonMaterial("#FDE2B8")
    );
    lowerWall.position.set(0, 0.2, -3.18);
    this.group.add(lowerWall);

    // Side walls to enclose room gently
    const leftWall = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 10),
      makeToonMaterial("#FBE8C8")
    );
    leftWall.rotation.y = Math.PI / 2;
    leftWall.position.set(-5.8, 3.2, 0.5);
    this.group.add(leftWall);

    const rightWall = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 10),
      makeToonMaterial("#FBE8C8")
    );
    rightWall.rotation.y = -Math.PI / 2;
    rightWall.position.set(5.8, 3.2, 0.5);
    this.group.add(rightWall);

    // Funny crooked corporate poster on back wall ("SYNERGY!")
    const posterCanvas = document.createElement("canvas");
    posterCanvas.width = 384;
    posterCanvas.height = 480;
    const ctx = posterCanvas.getContext("2d")!;
    ctx.fillStyle = "#FFF6E5";
    ctx.fillRect(0, 0, 384, 480);
    ctx.strokeStyle = "#1F1D2B";
    ctx.lineWidth = 18;
    ctx.strokeRect(16, 16, 352, 448);
    ctx.fillStyle = "#FF6B4A";
    ctx.beginPath();
    ctx.arc(192, 185, 86, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#FFD166";
    ctx.font = "800 58px 'Fredoka', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("NOD!", 192, 206);
    ctx.fillStyle = "#1F1D2B";
    ctx.font = "800 38px 'Fredoka', sans-serif";
    ctx.fillText("SYNERGY", 192, 336);
    ctx.font = "700 24px 'Nunito', sans-serif";
    ctx.fillText("Hang in there, Alex", 192, 386);

    const posterTex = new THREE.CanvasTexture(posterCanvas);
    posterTex.colorSpace = THREE.SRGBColorSpace;
    const poster = new THREE.Mesh(
      new THREE.BoxGeometry(1.15, 1.42, 0.06),
      [
        makeToonMaterial("#1F1D2B"),
        makeToonMaterial("#1F1D2B"),
        makeToonMaterial("#1F1D2B"),
        makeToonMaterial("#1F1D2B"),
        new THREE.MeshBasicMaterial({ map: posterTex }),
        makeToonMaterial("#1F1D2B"),
      ]
    );
    poster.position.set(3.2, 2.5, -3.12);
    poster.rotation.z = -0.09;
    this.group.add(poster);

    // Sunny cartoon window on back-left wall
    const winGroup = new THREE.Group();
    winGroup.position.set(-3.3, 2.7, -3.14);
    const sky = new THREE.Mesh(
      new THREE.PlaneGeometry(1.75, 1.55),
      new THREE.MeshBasicMaterial({ color: 0x93c5fd })
    );
    winGroup.add(sky);
    const cloud = new THREE.Mesh(
      new THREE.CircleGeometry(0.28, 12),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    cloud.position.set(-0.3, 0.25, 0.01);
    const cloud2 = cloud.clone();
    cloud2.scale.setScalar(0.75);
    cloud2.position.set(-0.05, 0.22, 0.01);
    winGroup.add(cloud, cloud2);

    const frameMat = makeToonMaterial("#FFF6E5");
    const barH = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.12, 0.08), frameMat);
    const barV = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.7, 0.08), frameMat);
    const topF = barH.clone();
    topF.position.y = 0.82;
    const botF = barH.clone();
    botF.position.y = -0.82;
    const leftF = barV.clone();
    leftF.position.x = -0.9;
    const rightF = barV.clone();
    rightF.position.x = 0.9;
    winGroup.add(barH, barV, topF, botF, leftF, rightF);
    this.group.add(winGroup);
  }

  private buildDeskSurface(): void {
    // Chunky warm oak tabletop
    const deskTop = makeCartoonMesh(
      new THREE.BoxGeometry(8.2, 0.24, 4.1),
      "#D99B66",
      { outline: 1.018, castShadow: false, receiveShadow: true }
    );
    deskTop.position.set(0, -0.12, 0.45);
    this.group.add(deskTop);

    // Desk mat
    const mat = makeCartoonMesh(
      new THREE.BoxGeometry(3.9, 0.03, 1.55),
      "#334155",
      { outline: 1.015, castShadow: false, receiveShadow: true }
    );
    mat.position.set(0, 0.015, 0.96);
    this.group.add(mat);

    // Chunky cartoon mechanical keyboard
    const kbGroup = new THREE.Group();
    kbGroup.position.set(-0.15, 0.07, 1.15);
    kbGroup.rotation.x = 0.06;
    const kbBody = makeCartoonMesh(
      new THREE.BoxGeometry(1.75, 0.09, 0.62),
      "#F1F5F9",
      { outline: 1.05 }
    );
    kbGroup.add(kbBody);

    // Colorful cartoon keycaps
    const keyColors = ["#FFF6E5", "#FFF6E5", "#FFD166", "#38BDF8", "#FF6B4A"];
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 10; col++) {
        const isAccent =
          (row === 0 && col === 0) ||
          (row === 2 && col === 9) ||
          (row === 1 && col === 4);
        const colHex = isAccent
          ? keyColors[(row + col) % keyColors.length]
          : "#FFF6E5";
        const key = new THREE.Mesh(
          new THREE.BoxGeometry(0.12, 0.045, 0.12),
          makeToonMaterial(colHex)
        );
        key.position.set(-0.7 + col * 0.155, 0.06, -0.16 + row * 0.16);
        kbGroup.add(key);
      }
    }
    this.group.add(kbGroup);

    // Cartoon mouse
    const mouse = makeCartoonMesh(
      new THREE.CapsuleGeometry(0.11, 0.14, 6, 12),
      "#F8FAFC",
      { outline: 1.08 }
    );
    mouse.rotation.x = Math.PI / 2;
    mouse.scale.set(1, 1, 0.65);
    mouse.position.set(1.06, 0.07, 1.16);
    this.group.add(mouse);

    // Potted succulent on back-right corner
    const potGroup = new THREE.Group();
    potGroup.position.set(2.95, 0.0, -0.45);
    const pot = makeCartoonMesh(
      new THREE.CylinderGeometry(0.24, 0.18, 0.36, 12),
      "#FF6B4A",
      { outline: 1.07 }
    );
    pot.position.y = 0.18;
    potGroup.add(pot);

    const leafPositions = [
      [0, 0.44, 0, 0.22],
      [-0.14, 0.41, 0.08, 0.16],
      [0.14, 0.42, -0.06, 0.17],
      [0.05, 0.49, 0.12, 0.15],
    ];
    for (const [lx, ly, lz, lr] of leafPositions) {
      const puff = makeCartoonMesh(
        new THREE.DodecahedronGeometry(lr, 0),
        "#22C55E",
        { outline: 1.08 }
      );
      puff.position.set(lx, ly, lz);
      potGroup.add(puff);
    }
    this.group.add(potGroup);
  }

  private buildMonitorCasing(): THREE.MeshBasicMaterial {
    const monGroup = new THREE.Group();
    monGroup.position.set(0, 1.56, -0.52);
    this.group.add(monGroup);

    // Monitor stand base + chunky neck
    const base = makeCartoonMesh(
      new THREE.BoxGeometry(1.38, 0.1, 0.72),
      "#334155",
      { outline: 1.05 }
    );
    base.position.set(0, -1.5, -0.1);
    const neck = makeCartoonMesh(
      new THREE.BoxGeometry(0.38, 0.62, 0.24),
      "#475569",
      { outline: 1.06 }
    );
    neck.position.set(0, -1.2, -0.2);
    monGroup.add(base, neck);

    // Outer chunky bezel built around the 2x2 recessed 3D webcam grid
    const innerW = 3.28;
    const innerH = 2.08;
    const bezelT = 0.18;
    const bezelD = 0.92;
    const bezelColor = "#2A2B3D";

    const topBar = makeCartoonMesh(
      new THREE.BoxGeometry(innerW + bezelT * 2, bezelT + 0.06, bezelD),
      bezelColor,
      { outline: 1.03 }
    );
    topBar.position.set(0, innerH / 2 + bezelT / 2, -bezelD / 2 + 0.06);

    const bottomBar = makeCartoonMesh(
      new THREE.BoxGeometry(innerW + bezelT * 2, bezelT + 0.14, bezelD),
      bezelColor,
      { outline: 1.03 }
    );
    bottomBar.position.set(0, -innerH / 2 - bezelT / 2 - 0.03, -bezelD / 2 + 0.06);

    const leftBar = makeCartoonMesh(
      new THREE.BoxGeometry(bezelT, innerH, bezelD),
      bezelColor,
      { outline: 1.03 }
    );
    leftBar.position.set(-innerW / 2 - bezelT / 2, 0, -bezelD / 2 + 0.06);

    const rightBar = makeCartoonMesh(
      new THREE.BoxGeometry(bezelT, innerH, bezelD),
      bezelColor,
      { outline: 1.03 }
    );
    rightBar.position.set(innerW / 2 + bezelT / 2, 0, -bezelD / 2 + 0.06);

    const backPlate = makeCartoonMesh(
      new THREE.BoxGeometry(innerW + bezelT * 2, innerH + bezelT * 2, 0.12),
      "#1E2030",
      { outline: 1.02 }
    );
    backPlate.position.set(0, 0, -bezelD + 0.04);

    monGroup.add(topBar, bottomBar, leftBar, rightBar, backPlate);

    // Cute webcam bump on top bezel + glowing status LED
    const camBump = makeCartoonMesh(
      new THREE.BoxGeometry(0.46, 0.14, 0.18),
      "#1F1D2B",
      { outline: 1.08 }
    );
    camBump.position.set(0, innerH / 2 + bezelT + 0.05, 0.02);
    monGroup.add(camBump);

    const lens = new THREE.Mesh(
      new THREE.CylinderGeometry(0.035, 0.035, 0.04, 12),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
    );
    lens.rotation.x = Math.PI / 2;
    lens.position.set(0, innerH / 2 + bezelT + 0.05, 0.11);
    monGroup.add(lens);

    const ledMat = new THREE.MeshBasicMaterial({ color: 0x22c55e });
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 8), ledMat);
    led.position.set(0.11, innerH / 2 + bezelT + 0.05, 0.11);
    monGroup.add(led);

    // Anchor where the 2x2 3D coworker grid attaches
    this.monitorScreenAnchor.position.set(0, 0, 0.02);
    monGroup.add(this.monitorScreenAnchor);

    return ledMat;
  }

  private buildStickyNotes(): void {
    const group = new THREE.Group();
    // Stuck right onto the right side of the monitor bezel!
    group.position.set(1.94, 0.92, -0.35);
    group.rotation.y = -0.18;

    // Back decorative pink & mint sticky notes fanned behind
    const backPink = makeCartoonMesh(
      new THREE.BoxGeometry(0.56, 0.56, 0.02),
      "#FDA4AF",
      { outline: 1.07 }
    );
    backPink.position.set(0.1, -0.15, -0.02);
    backPink.rotation.z = -0.14;
    group.add(backPink);

    const backMint = makeCartoonMesh(
      new THREE.BoxGeometry(0.54, 0.54, 0.02),
      "#86EFAC",
      { outline: 1.07 }
    );
    backMint.position.set(-0.04, 0.24, -0.025);
    backMint.rotation.z = 0.1;
    group.add(backMint);

    // Main readable dynamic sticky note
    const mainSticky = new THREE.Mesh(
      new THREE.BoxGeometry(0.68, 0.68, 0.024),
      [
        makeToonMaterial("#FDE047"),
        makeToonMaterial("#FDE047"),
        makeToonMaterial("#FDE047"),
        makeToonMaterial("#FDE047"),
        new THREE.MeshBasicMaterial({ map: this.stickyTexture }),
        makeToonMaterial("#FDE047"),
      ]
    );
    mainSticky.castShadow = true;
    mainSticky.rotation.z = 0.04;
    addCartoonOutline(mainSticky, 1.055);
    group.add(mainSticky);

    // Little red pushpin / tape at top
    const tape = makeCartoonMesh(
      new THREE.BoxGeometry(0.22, 0.08, 0.03),
      "#FFF6E5",
      { outline: 1.1 }
    );
    tape.position.set(0, 0.33, 0.018);
    tape.rotation.z = -0.06;
    group.add(tape);

    this.group.add(group);
    this.registerInteractive("stickies", group, "Sticky Notes");
  }

  private buildSmartphone(): THREE.Mesh {
    const group = new THREE.Group();
    group.position.set(2.16, 0.42, 0.92);
    group.rotation.y = -0.45;
    group.rotation.x = -0.26;

    // Cute charging stand wedge tucked cleanly BEHIND the phone
    const stand = makeCartoonMesh(
      new THREE.BoxGeometry(0.48, 0.28, 0.26),
      "#475569",
      { outline: 1.07 }
    );
    stand.position.set(0, -0.28, -0.19);
    stand.rotation.x = 0.26;
    group.add(stand);

    // Chunky cartoon phone body
    const body = makeCartoonMesh(
      new THREE.BoxGeometry(0.58, 0.96, 0.08),
      "#1E293B",
      { outline: 1.06 }
    );
    group.add(body);

    // Glowing chat screen
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.5, 0.84),
      new THREE.MeshBasicMaterial({ map: this.phoneTexture })
    );
    screen.position.z = 0.044;
    group.add(screen);

    // Red floating unread notification badge
    const badge = makeCartoonMesh(
      new THREE.SphereGeometry(0.1, 12, 12),
      "#FF4D4D",
      { outline: 1.15, emissive: "#FF4D4D", emissiveIntensity: 0.35 }
    );
    badge.position.set(0.28, 0.45, 0.08);
    badge.visible = false;
    group.add(badge);

    this.group.add(group);
    this.registerInteractive("phone", group, "Phone DMs");
    return badge;
  }

  private buildNotebook(): void {
    const group = new THREE.Group();
    group.position.set(-2.12, 0.06, 0.92);
    group.rotation.y = 0.34;

    // Cardboard cover
    const cover = makeCartoonMesh(
      new THREE.BoxGeometry(1.52, 0.06, 1.18),
      "#F97316",
      { outline: 1.04 }
    );
    group.add(cover);

    // Open paper spread with dynamic CanvasTexture
    const pages = new THREE.Mesh(
      new THREE.BoxGeometry(1.42, 0.055, 1.08),
      [
        makeToonMaterial("#FFF6E5"),
        makeToonMaterial("#FFF6E5"),
        new THREE.MeshBasicMaterial({ map: this.notebookTexture }),
        makeToonMaterial("#FFF6E5"),
        makeToonMaterial("#FFF6E5"),
        makeToonMaterial("#FFF6E5"),
      ]
    );
    pages.position.y = 0.04;
    pages.castShadow = true;
    pages.receiveShadow = true;
    addCartoonOutline(pages, 1.03);
    group.add(pages);

    // Spiral metal binder rings down the center
    const ringGeo = new THREE.TorusGeometry(0.045, 0.011, 6, 12, Math.PI * 1.4);
    const ringMat = makeToonMaterial("#334155");
    for (let i = -4; i <= 4; i++) {
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.set(0, 0.07, i * 0.11);
      ring.rotation.y = Math.PI / 2;
      group.add(ring);
    }

    // Chunky cartoon pen resting beside notebook
    const pen = makeCartoonMesh(
      new THREE.CylinderGeometry(0.028, 0.028, 0.88, 10),
      "#38BDF8",
      { outline: 1.14 }
    );
    pen.rotation.x = Math.PI / 2;
    pen.rotation.z = 0.18;
    pen.position.set(0.84, 0.05, 0.08);
    group.add(pen);

    this.group.add(group);
    this.registerInteractive("notebook", group, "Desk Notebook");
  }

  private buildCoffeeMug(): void {
    const group = new THREE.Group();
    group.position.set(-1.12, 0.22, 1.54);
    group.rotation.y = 0.35;

    const mugBody = makeCartoonMesh(
      new THREE.CylinderGeometry(0.21, 0.19, 0.42, 16),
      "#FFF6E5",
      { outline: 1.07 }
    );
    group.add(mugBody);

    // Colorful stripe band on mug
    const band = makeCartoonMesh(
      new THREE.CylinderGeometry(0.215, 0.205, 0.12, 16),
      "#FF6B4A",
      { outline: false }
    );
    band.position.y = 0.02;
    group.add(band);

    // Chunky handle
    const handle = makeCartoonMesh(
      new THREE.TorusGeometry(0.11, 0.032, 8, 14, Math.PI),
      "#FFF6E5",
      { outline: 1.12 }
    );
    handle.rotation.z = -Math.PI / 2;
    handle.position.set(0.2, 0.01, 0);
    group.add(handle);

    // Coffee liquid surface
    const coffee = new THREE.Mesh(
      new THREE.CircleGeometry(0.18, 14),
      new THREE.MeshBasicMaterial({ color: 0x451a03 })
    );
    coffee.rotation.x = -Math.PI / 2;
    coffee.position.y = 0.19;
    group.add(coffee);

    // Stylized rising 3D cartoon steam puffs
    const steamMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
    });
    for (let i = 0; i < 3; i++) {
      const puff = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), steamMat);
      puff.position.set((i - 1) * 0.06, 0.3 + i * 0.16, 0);
      puff.userData.phase = i * 2.1;
      this.steamPuffs.push(puff);
      group.add(puff);
    }

    this.group.add(group);
    this.registerInteractive("coffee", group, "Coffee Mug (Wake Up!)");
  }

  private buildRubberDuck(): void {
    const group = new THREE.Group();
    group.position.set(1.22, 0.16, 1.56);
    group.rotation.y = -0.58;

    // Plump yellow body
    const body = makeCartoonMesh(
      new THREE.SphereGeometry(0.19, 14, 12),
      "#FACC15",
      { outline: 1.08 }
    );
    body.scale.set(1.15, 0.85, 0.92);
    group.add(body);

    // Tail tuft
    const tail = makeCartoonMesh(
      new THREE.ConeGeometry(0.07, 0.13, 8),
      "#FACC15",
      { outline: 1.1 }
    );
    tail.position.set(-0.2, 0.08, 0);
    tail.rotation.z = 0.7;
    group.add(tail);

    // Cute round head
    const head = makeCartoonMesh(
      new THREE.SphereGeometry(0.135, 14, 12),
      "#FACC15",
      { outline: 1.08 }
    );
    head.position.set(0.14, 0.21, 0);
    group.add(head);

    // Orange bill
    const bill = makeCartoonMesh(
      new THREE.ConeGeometry(0.062, 0.13, 10),
      "#FB923C",
      { outline: 1.12 }
    );
    bill.rotation.z = -Math.PI / 2;
    bill.scale.set(0.65, 1, 1.15);
    bill.position.set(0.28, 0.19, 0);
    group.add(bill);

    // Eyes
    const eyeMat = new THREE.MeshBasicMaterial({ color: INK_COLOR });
    const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 8), eyeMat);
    eyeL.position.set(0.22, 0.25, 0.09);
    const eyeR = eyeL.clone();
    eyeR.position.z = -0.09;
    group.add(eyeL, eyeR);

    this.group.add(group);
    this.registerInteractive("duck", group, "Squeaky Duck");
  }

  private buildDeskLamp(): THREE.PointLight {
    const group = new THREE.Group();
    group.position.set(-2.95, 0, -0.58);
    group.rotation.y = 0.55;

    const base = makeCartoonMesh(
      new THREE.CylinderGeometry(0.32, 0.36, 0.12, 14),
      "#FFD166",
      { outline: 1.07 }
    );
    base.position.y = 0.06;
    group.add(base);

    const pole1 = makeCartoonMesh(
      new THREE.CylinderGeometry(0.045, 0.045, 1.15, 10),
      "#334155",
      { outline: 1.12 }
    );
    pole1.position.set(-0.1, 0.62, 0);
    pole1.rotation.z = 0.18;
    group.add(pole1);

    const pole2 = makeCartoonMesh(
      new THREE.CylinderGeometry(0.04, 0.04, 0.92, 10),
      "#334155",
      { outline: 1.12 }
    );
    pole2.position.set(0.16, 1.44, 0);
    pole2.rotation.z = -0.56;
    group.add(pole2);

    const shade = makeCartoonMesh(
      new THREE.ConeGeometry(0.34, 0.42, 14),
      "#FFD166",
      { outline: 1.06 }
    );
    shade.position.set(0.55, 1.66, 0.12);
    shade.rotation.z = 0.55;
    group.add(shade);

    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 10, 10),
      new THREE.MeshBasicMaterial({ color: 0xfff8dc })
    );
    bulb.position.set(0.62, 1.54, 0.14);
    group.add(bulb);

    const light = new THREE.PointLight(0xffe1a8, 2.2, 8.5, 1.6);
    light.position.set(0.68, 1.44, 0.25);
    group.add(light);

    this.group.add(group);
    this.registerInteractive("lamp", group, "Desk Lamp");
    return light;
  }

  public setWebcamStatus(mode: "idle" | "live" | "frozen" | "panic"): void {
    if (mode === "frozen") {
      this.webcamLedMat.color.setHex(0x38bdf8);
    } else if (mode === "panic") {
      this.webcamLedMat.color.setHex(0xff3b30);
    } else if (mode === "live") {
      this.webcamLedMat.color.setHex(0x22c55e);
    } else {
      this.webcamLedMat.color.setHex(0xfacc15);
    }
  }

  public triggerCoffeeSlurp(): void {
    this.coffeeTilt = 1.0;
  }

  public triggerDuckSqueak(): void {
    this.duckSquash = 1.0;
  }

  public triggerPhoneBuzz(unread: boolean): void {
    this.phoneBuzzTimer = 1.1;
    this.phoneBadgeMesh.visible = unread;
  }

  public setPhoneUnread(unread: boolean): void {
    this.phoneBadgeMesh.visible = unread;
  }

  public toggleLamp(): boolean {
    this.lampOn = !this.lampOn;
    this.lampLight.intensity = this.lampOn ? 2.2 : 0.0;
    return this.lampOn;
  }

  public setHovered(id: InteractivePropId | null): void {
    this.hoveredId = id;
  }

  public setClueAttention(active: boolean): void {
    this.attentionActive = active;
  }

  private drawDefaultTextures(): void {
    const sCtx = this.stickyCanvas.getContext("2d")!;
    sCtx.fillStyle = "#FDE047";
    sCtx.fillRect(0, 0, 512, 512);
    sCtx.fillStyle = "#1F1D2B";
    sCtx.font = "800 52px 'Fredoka', sans-serif";
    sCtx.fillText("MEETING", 46, 120);
    sCtx.fillText("SURVIVAL", 46, 185);
    sCtx.font = "700 34px 'Patrick Hand', cursive, sans-serif";
    sCtx.fillText("1. Nod along", 46, 285);
    sCtx.fillText("2. Check desk clues!", 46, 345);
    sCtx.fillText("3. Do not panic!", 46, 405);
    this.stickyTexture.needsUpdate = true;

    const pCtx = this.phoneCanvas.getContext("2d")!;
    pCtx.fillStyle = "#0F172A";
    pCtx.fillRect(0, 0, 384, 640);
    pCtx.fillStyle = "#38BDF8";
    pCtx.fillRect(0, 0, 384, 90);
    pCtx.fillStyle = "#1F1D2B";
    pCtx.font = "800 36px 'Fredoka', sans-serif";
    pCtx.fillText("Team Chat", 28, 58);
    pCtx.fillStyle = "#1E293B";
    pCtx.beginPath();
    pCtx.roundRect(24, 130, 336, 130, 24);
    pCtx.fill();
    pCtx.fillStyle = "#FFF6E5";
    pCtx.font = "700 28px 'Nunito', sans-serif";
    pCtx.fillText("Sam: Ready for this", 42, 186);
    pCtx.fillText("2-hour sync? lol", 42, 228);
    this.phoneTexture.needsUpdate = true;

    const nCtx = this.notebookCanvas.getContext("2d")!;
    nCtx.fillStyle = "#FFFDF7";
    nCtx.fillRect(0, 0, 640, 512);
    nCtx.strokeStyle = "#CBD5E1";
    nCtx.lineWidth = 2;
    for (let y = 70; y < 490; y += 38) {
      nCtx.beginPath();
      nCtx.moveTo(20, y);
      nCtx.lineTo(620, y);
      nCtx.stroke();
    }
    nCtx.fillStyle = "#1F1D2B";
    nCtx.font = "800 40px 'Fredoka', sans-serif";
    nCtx.fillText("ALEX'S NOTES", 42, 62);
    nCtx.font = "700 30px 'Patrick Hand', cursive, sans-serif";
    nCtx.fillText("Click to inspect charts", 42, 145);
    nCtx.fillText("during the call!", 42, 190);
    this.notebookTexture.needsUpdate = true;
  }

  public updateScenarioClues(scenario: MeetingScenario): void {
    // 1. Redraw Sticky Note Canvas
    const sCtx = this.stickyCanvas.getContext("2d")!;
    const bgMap = {
      yellow: "#FDE047",
      pink: "#FDA4AF",
      mint: "#86EFAC",
    };
    sCtx.fillStyle = bgMap[scenario.clues.sticky.accent];
    sCtx.fillRect(0, 0, 512, 512);
    sCtx.strokeStyle = "rgba(31,29,43,0.16)";
    sCtx.lineWidth = 6;
    sCtx.strokeRect(18, 18, 476, 476);

    sCtx.fillStyle = "#1F1D2B";
    sCtx.font = "800 44px 'Fredoka', sans-serif";
    sCtx.fillText(scenario.clues.sticky.title.slice(0, 18), 36, 98);

    sCtx.beginPath();
    sCtx.moveTo(36, 122);
    sCtx.lineTo(465, 122);
    sCtx.lineWidth = 5;
    sCtx.strokeStyle = "#1F1D2B";
    sCtx.stroke();

    sCtx.font = "700 34px 'Patrick Hand', cursive, sans-serif";
    let sy = 190;
    for (const line of scenario.clues.sticky.lines) {
      this.drawWrapped(sCtx, line, 36, sy, 440, 42);
      sy += 96;
    }
    this.stickyTexture.needsUpdate = true;

    // 2. Redraw Phone DM Canvas
    const pCtx = this.phoneCanvas.getContext("2d")!;
    pCtx.fillStyle = "#111827";
    pCtx.fillRect(0, 0, 384, 640);
    pCtx.fillStyle = "#A78BFA";
    pCtx.fillRect(0, 0, 384, 96);
    pCtx.fillStyle = "#1F1D2B";
    pCtx.font = "800 32px 'Fredoka', sans-serif";
    pCtx.fillText(scenario.clues.phone.sender.slice(0, 16), 24, 58);

    let py = 128;
    for (const msg of scenario.clues.phone.messages) {
      pCtx.fillStyle = msg.urgent ? "#FF6B4A" : "#1E293B";
      pCtx.beginPath();
      pCtx.roundRect(22, py, 340, 192, 22);
      pCtx.fill();

      pCtx.fillStyle = msg.urgent ? "#1F1D2B" : "#FFF6E5";
      pCtx.font = "800 26px 'Nunito', sans-serif";
      this.drawWrapped(pCtx, msg.text, 40, py + 44, 304, 34);
      py += 216;
    }
    this.phoneTexture.needsUpdate = true;

    // 3. Redraw Spiral Notebook Canvas (left page = heading + notes, right page = doodle chart!)
    const nCtx = this.notebookCanvas.getContext("2d")!;
    nCtx.fillStyle = "#FFFDF7";
    nCtx.fillRect(0, 0, 640, 512);

    // Subtle ruled lines
    nCtx.strokeStyle = "#DBEAFE";
    nCtx.lineWidth = 2;
    for (let y = 66; y < 492; y += 36) {
      nCtx.beginPath();
      nCtx.moveTo(20, y);
      nCtx.lineTo(620, y);
      nCtx.stroke();
    }

    // Spine shadow
    nCtx.fillStyle = "rgba(31,29,43,0.08)";
    nCtx.fillRect(308, 0, 24, 512);

    // Left page
    nCtx.fillStyle = "#1F1D2B";
    nCtx.font = "800 30px 'Fredoka', sans-serif";
    this.drawWrapped(nCtx, scenario.clues.notebook.heading, 28, 56, 265, 36);

    nCtx.fillStyle = "#FF6B4A";
    nCtx.font = "700 28px 'Patrick Hand', cursive, sans-serif";
    this.drawWrapped(nCtx, scenario.clues.notebook.marginNote, 28, 178, 260, 36);

    // Right page doodle bars
    let by = 90;
    for (const item of scenario.clues.notebook.chartItems) {
      nCtx.fillStyle = "#1F1D2B";
      nCtx.font = "800 22px 'Nunito', sans-serif";
      nCtx.fillText(item.label.slice(0, 18), 352, by);

      nCtx.fillStyle = item.highlight ? "#FF6B4A" : "#38BDF8";
      const barW = Math.max(24, (item.value / 100) * 240);
      nCtx.fillRect(352, by + 12, barW, 28);
      nCtx.strokeStyle = "#1F1D2B";
      nCtx.lineWidth = 4;
      nCtx.strokeRect(352, by + 12, barW, 28);

      if (item.note) {
        nCtx.fillStyle = "#1F1D2B";
        nCtx.font = "700 20px 'Patrick Hand', cursive, sans-serif";
        nCtx.fillText(item.note.slice(0, 24), 352, by + 66);
      }
      by += 126;
    }
    this.notebookTexture.needsUpdate = true;
  }

  private drawWrapped(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    maxWidth: number,
    lineHeight: number
  ): void {
    const words = text.split(" ");
    let line = "";
    let cy = y;
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > maxWidth && line) {
        ctx.fillText(line, x, cy);
        line = w;
        cy += lineHeight;
      } else {
        line = test;
      }
    }
    if (line) {
      ctx.fillText(line, x, cy);
    }
  }

  public update(dt: number, elapsed: number): void {
    // Animate coffee steam puffs
    for (const puff of this.steamPuffs) {
      const t = (elapsed * 0.75 + (puff.userData.phase as number)) % 1;
      puff.position.y = 0.24 + t * 0.52;
      puff.position.x = Math.sin(elapsed * 2.5 + (puff.userData.phase as number)) * 0.06;
      const sc = 0.55 + Math.sin(t * Math.PI) * 0.65;
      puff.scale.setScalar(sc);
    }

    // Hover scale & bouncy interactive cues
    for (const prop of this.interactiveProps) {
      const isHovered = this.hoveredId === prop.id;
      const isClue =
        prop.id === "stickies" || prop.id === "phone" || prop.id === "notebook";
      const attentionPulse =
        this.attentionActive && isClue
          ? 1 + Math.sin(elapsed * 7 + (prop.id === "phone" ? 1 : 0)) * 0.045
          : 1;
      const targetScale = (isHovered ? 1.09 : 1.0) * attentionPulse;

      prop.group.scale.x +=
        (prop.baseScale.x * targetScale - prop.group.scale.x) * Math.min(1, dt * 12);
      prop.group.scale.y +=
        (prop.baseScale.y * targetScale - prop.group.scale.y) * Math.min(1, dt * 12);
      prop.group.scale.z +=
        (prop.baseScale.z * targetScale - prop.group.scale.z) * Math.min(1, dt * 12);

      // Reset base pos before per-prop jiggle
      prop.group.position.copy(prop.basePos);
      if (isHovered && prop.id !== "lamp") {
        prop.group.position.y += 0.045;
      }
    }

    // Coffee slurp tilt animation
    const coffeeProp = this.interactiveProps.find((p) => p.id === "coffee");
    if (coffeeProp && this.coffeeTilt > 0) {
      this.coffeeTilt = Math.max(0, this.coffeeTilt - dt * 2.2);
      const arc = Math.sin(this.coffeeTilt * Math.PI);
      coffeeProp.group.position.y += arc * 0.45;
      coffeeProp.group.rotation.z = arc * 0.55;
    } else if (coffeeProp) {
      coffeeProp.group.rotation.z = 0;
    }

    // Rubber duck squash & stretch
    const duckProp = this.interactiveProps.find((p) => p.id === "duck");
    if (duckProp && this.duckSquash > 0) {
      this.duckSquash = Math.max(0, this.duckSquash - dt * 3.5);
      const bounce = Math.sin(this.duckSquash * Math.PI * 2);
      duckProp.group.scale.set(1 + bounce * 0.28, 1 - bounce * 0.32, 1 + bounce * 0.28);
      duckProp.group.position.y += Math.max(0, -bounce) * 0.18;
    }

    // Buzzing phone vibration
    const phoneProp = this.interactiveProps.find((p) => p.id === "phone");
    if (phoneProp && this.phoneBuzzTimer > 0) {
      this.phoneBuzzTimer = Math.max(0, this.phoneBuzzTimer - dt);
      phoneProp.group.position.x += Math.sin(elapsed * 65) * 0.035;
      phoneProp.group.position.y += Math.abs(Math.sin(elapsed * 32)) * 0.025;
    }

    // Pulsing unread badge
    if (this.phoneBadgeMesh.visible) {
      const s = 1 + Math.sin(elapsed * 9) * 0.18;
      this.phoneBadgeMesh.scale.setScalar(s);
    }
  }
}
