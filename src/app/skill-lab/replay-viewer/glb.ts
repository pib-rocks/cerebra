import * as THREE from "three";

/**
 * A small GLB reader for the robot's link meshes: the robot-model bundle (POSITION only, plain PBR colours)
 * and the Skill Lab twin's own meshes (POSITION, NORMAL, TEXCOORD_0, embedded PNG for pib's eyes, emissive).
 * Triangles only. It stands in for three's GLTFLoader, whose type declarations pull in the WebGPU types
 * that clash with TypeScript's lib.dom in this build.
 */

interface GltfJson {
    scene?: number;
    scenes?: {nodes?: number[]}[];
    nodes?: {
        mesh?: number;
        children?: number[];
        matrix?: number[];
        translation?: number[];
        rotation?: number[];
        scale?: number[];
        name?: string;
    }[];
    meshes?: {
        primitives: {
            attributes: Record<string, number>;
            indices?: number;
            material?: number;
            mode?: number;
        }[];
    }[];
    materials?: {
        pbrMetallicRoughness?: {
            baseColorFactor?: number[];
            metallicFactor?: number;
            roughnessFactor?: number;
            baseColorTexture?: {index: number};
        };
        emissiveFactor?: number[];
        emissiveTexture?: {index: number};
        alphaMode?: string;
        doubleSided?: boolean;
    }[];
    textures?: {source?: number}[];
    images?: {bufferView?: number; mimeType?: string}[];
    accessors?: {
        bufferView?: number;
        byteOffset?: number;
        componentType: number;
        normalized?: boolean;
        count: number;
        type: string;
    }[];
    bufferViews?: {
        buffer: number;
        byteOffset?: number;
        byteLength: number;
        byteStride?: number;
    }[];
}

const COMPONENTS: Record<string, number> = {
    SCALAR: 1,
    VEC2: 2,
    VEC3: 3,
    VEC4: 4,
    MAT4: 16,
};
const ARRAYS: Record<
    number,
    {
        new (buf: ArrayBuffer, off: number, len: number): ArrayLike<number>;
        BYTES_PER_ELEMENT: number;
    }
> = {
    5120: Int8Array,
    5121: Uint8Array,
    5122: Int16Array,
    5123: Uint16Array,
    5125: Uint32Array,
    5126: Float32Array,
};

function readAccessor(
    json: GltfJson,
    bin: ArrayBuffer,
    binOffset: number,
    index: number,
): {array: ArrayLike<number>; itemSize: number; normalized: boolean} {
    const acc = json.accessors![index];
    const itemSize = COMPONENTS[acc.type] ?? 1;
    const Ctor = ARRAYS[acc.componentType];
    if (!Ctor || acc.bufferView === undefined) {
        throw new Error(`unsupported accessor ${index}`);
    }
    const view = json.bufferViews![acc.bufferView];
    const start = binOffset + (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    const elemBytes = Ctor.BYTES_PER_ELEMENT * itemSize;
    const stride =
        view.byteStride && view.byteStride !== elemBytes ? view.byteStride : 0;
    if (!stride) {
        // copy into an aligned buffer (the BIN chunk offsets need not be aligned for the type)
        const bytes = new Uint8Array(bin, start, acc.count * elemBytes).slice();
        return {
            array: new Ctor(bytes.buffer, 0, acc.count * itemSize),
            itemSize,
            normalized: !!acc.normalized,
        };
    }
    const out = new (Ctor as unknown as {
        new (n: number): number[] & ArrayLike<number>;
    })(acc.count * itemSize);
    const dv = new DataView(bin);
    const get = (off: number): number => {
        switch (acc.componentType) {
            case 5126:
                return dv.getFloat32(off, true);
            case 5125:
                return dv.getUint32(off, true);
            case 5123:
                return dv.getUint16(off, true);
            case 5122:
                return dv.getInt16(off, true);
            case 5121:
                return dv.getUint8(off);
            default:
                return dv.getInt8(off);
        }
    };
    for (let i = 0; i < acc.count; i++) {
        for (let c = 0; c < itemSize; c++) {
            (out as unknown as number[])[i * itemSize + c] = get(
                start + i * stride + c * Ctor.BYTES_PER_ELEMENT,
            );
        }
    }
    return {array: out, itemSize, normalized: !!acc.normalized};
}

/** The GLB's scene; embedded textures arrive later (see loadGlb, which waits for them). */
export function parseGlb(data: ArrayBuffer): THREE.Group {
    return readGlb(data).root;
}

function readGlb(data: ArrayBuffer): {
    root: THREE.Group;
    ready: Promise<unknown>;
} {
    const dv = new DataView(data);
    if (dv.getUint32(0, true) !== 0x46546c67) {
        throw new Error("not a GLB file");
    }
    let offset = 12;
    let json: GltfJson | null = null;
    let binOffset = -1;
    while (offset + 8 <= data.byteLength) {
        const len = dv.getUint32(offset, true);
        const type = dv.getUint32(offset + 4, true);
        if (type === 0x4e4f534a) {
            json = JSON.parse(
                new TextDecoder().decode(new Uint8Array(data, offset + 8, len)),
            );
        } else if (type === 0x004e4942) {
            binOffset = offset + 8;
        }
        offset += 8 + len;
    }
    if (!json) {
        throw new Error("GLB without JSON chunk");
    }
    const pending: Promise<unknown>[] = [];
    const textures = (json.textures ?? []).map((tx) => {
        const tex = new THREE.Texture();
        tex.flipY = false; // glTF texture coordinates
        tex.colorSpace = THREE.SRGBColorSpace;
        const img = tx.source !== undefined ? json!.images?.[tx.source] : null;
        if (img && img.bufferView !== undefined) {
            const view = json!.bufferViews![img.bufferView];
            const bytes = new Uint8Array(
                data,
                binOffset + (view.byteOffset ?? 0),
                view.byteLength,
            ).slice();
            pending.push(
                createImageBitmap(
                    new Blob([bytes], {type: img.mimeType ?? "image/png"}),
                )
                    .then((bmp) => {
                        tex.image = bmp;
                        tex.needsUpdate = true;
                    })
                    .catch(() => undefined),
            );
        }
        return tex;
    });
    const materials = (json.materials ?? []).map((m) => {
        const pbr = m.pbrMetallicRoughness ?? {};
        const c = pbr.baseColorFactor ?? [1, 1, 1, 1];
        const mat = new THREE.MeshStandardMaterial({
            metalness: pbr.metallicFactor ?? 0.1,
            roughness: pbr.roughnessFactor ?? 0.7,
            side: m.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
            transparent: c[3] < 1 || m.alphaMode === "BLEND",
            opacity: c[3],
        });
        mat.color.setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace);
        if (pbr.baseColorTexture) {
            mat.map = textures[pbr.baseColorTexture.index] ?? null;
        }
        const e = m.emissiveFactor;
        if (e) {
            mat.emissive.setRGB(e[0], e[1], e[2], THREE.LinearSRGBColorSpace);
        }
        if (m.emissiveTexture) {
            mat.emissiveMap = textures[m.emissiveTexture.index] ?? null;
        }
        return mat;
    });
    const flat = new Map<THREE.Material, THREE.Material>();
    const flatVariant = (m: THREE.Material): THREE.Material => {
        let f = flat.get(m);
        if (!f) {
            f = (m as THREE.MeshStandardMaterial).clone();
            (f as THREE.MeshStandardMaterial).flatShading = true;
            flat.set(m, f);
        }
        return f;
    };
    const defaultMat = new THREE.MeshStandardMaterial({
        color: 0xcccccc,
        roughness: 0.7,
    });
    const meshes = (json.meshes ?? []).map((mesh) => {
        const g = new THREE.Group();
        for (const prim of mesh.primitives) {
            if (prim.mode !== undefined && prim.mode !== 4) {
                continue;
            }
            const geo = new THREE.BufferGeometry();
            for (const [name, accIndex] of Object.entries(prim.attributes)) {
                const key =
                    name === "POSITION"
                        ? "position"
                        : name === "NORMAL"
                        ? "normal"
                        : name === "COLOR_0"
                        ? "color"
                        : name === "TEXCOORD_0"
                        ? "uv"
                        : null;
                if (!key) {
                    continue;
                }
                const a = readAccessor(json!, data, binOffset, accIndex);
                geo.setAttribute(
                    key,
                    new THREE.BufferAttribute(
                        a.array as unknown as THREE.TypedArray,
                        a.itemSize,
                        a.normalized,
                    ),
                );
            }
            if (prim.indices !== undefined) {
                const ix = readAccessor(json!, data, binOffset, prim.indices);
                geo.setIndex(
                    new THREE.BufferAttribute(
                        ix.array as unknown as THREE.TypedArray,
                        1,
                    ),
                );
            }
            let mat: THREE.Material =
                prim.material !== undefined
                    ? materials[prim.material]
                    : defaultMat;
            if (geo.getAttribute("color")) {
                mat = (mat as THREE.MeshStandardMaterial).clone();
                (mat as THREE.MeshStandardMaterial).vertexColors = true;
            }
            if (!geo.getAttribute("normal")) {
                // As three's GLTFLoader does (and so the Movement tab): a mesh without normals is drawn
                // flat-shaded. Smoothing CAD meshes across their sharp edges gives dark smears.
                mat = flatVariant(mat);
            }
            g.add(new THREE.Mesh(geo, mat));
        }
        return g;
    });
    const build = (index: number): THREE.Object3D => {
        const n = json!.nodes![index];
        const obj =
            n.mesh !== undefined
                ? meshes[n.mesh].clone()
                : new THREE.Object3D();
        obj.name = n.name ?? "";
        if (n.matrix) {
            obj.applyMatrix4(new THREE.Matrix4().fromArray(n.matrix));
        } else {
            if (n.translation) {
                obj.position.fromArray(n.translation);
            }
            if (n.rotation) {
                obj.quaternion.fromArray(n.rotation);
            }
            if (n.scale) {
                obj.scale.fromArray(n.scale);
            }
        }
        for (const c of n.children ?? []) {
            obj.add(build(c));
        }
        return obj;
    };
    const root = new THREE.Group();
    const scene = json.scenes?.[json.scene ?? 0];
    const roots = scene?.nodes ?? (json.nodes ?? []).map((_, i) => i);
    for (const i of roots) {
        root.add(build(i));
    }
    return {root, ready: Promise.all(pending)};
}

export async function loadGlb(url: string): Promise<THREE.Group> {
    const res = await fetch(url);
    if (!res.ok) {
        throw new Error(`${url}: ${res.status} ${res.statusText}`);
    }
    const {root, ready} = readGlb(await res.arrayBuffer());
    await ready;
    return root;
}
