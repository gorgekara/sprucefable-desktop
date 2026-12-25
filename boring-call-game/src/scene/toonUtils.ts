import * as THREE from "three";

let sharedGradientMap: THREE.DataTexture | null = null;
const outlineMaterials = new Map<number, THREE.MeshBasicMaterial>();

export const INK_COLOR = 0x1f1d2b;

export function getToonGradientMap(): THREE.DataTexture {
  if (sharedGradientMap) return sharedGradientMap;

  // 4-band crisp cel-shading ramp
  const bands = [96, 158, 214, 255];
  const data = new Uint8Array(bands.length * 4);
  for (let i = 0; i < bands.length; i++) {
    const v = bands[i];
    data[i * 4 + 0] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }

  const tex = new THREE.DataTexture(data, bands.length, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  sharedGradientMap = tex;
  return tex;
}

export function getOutlineMaterial(color = INK_COLOR): THREE.MeshBasicMaterial {
  let mat = outlineMaterials.get(color);
  if (!mat) {
    mat = new THREE.MeshBasicMaterial({
      color,
      side: THREE.BackSide,
    });
    outlineMaterials.set(color, mat);
  }
  return mat;
}

export function makeToonMaterial(
  color: THREE.ColorRepresentation,
  extra?: Partial<THREE.MeshToonMaterialParameters>
): THREE.MeshToonMaterial {
  return new THREE.MeshToonMaterial({
    color,
    gradientMap: getToonGradientMap(),
    ...extra,
  });
}

export function addCartoonOutline(
  mesh: THREE.Mesh,
  thickness = 1.06,
  color = INK_COLOR
): THREE.Mesh {
  const outline = new THREE.Mesh(mesh.geometry, getOutlineMaterial(color));
  outline.scale.setScalar(thickness);
  outline.castShadow = false;
  outline.receiveShadow = false;
  // Never block raycasts on the parent prop
  outline.raycast = () => {};
  mesh.add(outline);
  return outline;
}

export function makeCartoonMesh(
  geometry: THREE.BufferGeometry,
  color: THREE.ColorRepresentation,
  options?: {
    outline?: number | false;
    castShadow?: boolean;
    receiveShadow?: boolean;
    emissive?: THREE.ColorRepresentation;
    emissiveIntensity?: number;
  }
): THREE.Mesh {
  const mat = makeToonMaterial(color, {
    emissive: options?.emissive,
    emissiveIntensity: options?.emissiveIntensity,
  });
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.castShadow = options?.castShadow ?? true;
  mesh.receiveShadow = options?.receiveShadow ?? true;
  const outlineScale = options?.outline === undefined ? 1.055 : options.outline;
  if (outlineScale && outlineScale > 1) {
    addCartoonOutline(mesh, outlineScale);
  }
  return mesh;
}

export function createComicSprite(
  text: string,
  bgColor = "#FFD166",
  textColor = "#1F1D2B",
  borderColor = "#1F1D2B"
): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext("2d")!;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Comic pill with hard offset shadow
  const drawRoundedRect = (
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  };

  drawRoundedRect(26, 26, 212, 82, 26);
  ctx.fillStyle = borderColor;
  ctx.fill();

  drawRoundedRect(18, 18, 212, 82, 26);
  ctx.fillStyle = bgColor;
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = borderColor;
  ctx.stroke();

  ctx.fillStyle = textColor;
  ctx.font = "800 44px 'Fredoka', 'Arial Rounded MT Bold', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 124, 62);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.68, 0.34, 1);
  return sprite;
}
