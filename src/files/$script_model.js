// Interactive 3D preview for the Files viewer (files.view): every [data-file-model] element gets a three.js
// scene with the glTF/GLB file at its data-src, orbit controls (drag rotates, wheel zooms, right-drag pans,
// double click resets the view), a play/scrub bar when the file has animation, and on-demand rendering. Bundled locally from the `three` package by the
// $script_ loader, so nothing is fetched from a CDN. The script may run several times (a canvas tab
// re-creates body scripts on refresh): an element is set up once, and a viewer whose element left the page
// releases its WebGL context.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

function status(el, text, tone) {
    const s = el.querySelector("[data-file-model-status]");
    if (!s) return;
    s.textContent = text;
    s.hidden = !text;
    if (tone) s.setAttribute("data-tone", tone); else s.removeAttribute("data-tone");
}

function mount(el) {
    if (el.__model) return;
    el.__model = true;
    const src = el.getAttribute("data-src");
    const canvas = el.querySelector("canvas");
    if (!src || !canvas) return;

    let renderer;
    try {
        renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    } catch (error) {
        status(el, "WebGL is not available in this browser.", "danger");
        return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.001, 1000);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.8);
    key.position.set(1, 2, 3);
    camera.add(key);
    scene.add(camera);

    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = false;
    let home = null;

    let pending = false;
    const render = () => {
        if (pending) return;
        pending = true;
        requestAnimationFrame(() => { pending = false; if (el.isConnected) renderer.render(scene, camera); });
    };
    controls.addEventListener("change", render);

    const resize = () => {
        if (!el.isConnected) { dispose(); return; }
        const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        render();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    // The canvas panel replaces its body on refresh: watch for this viewer leaving the document.
    const gone = new MutationObserver(() => { if (!el.isConnected) dispose(); });
    gone.observe(document.body, { childList: true, subtree: true });

    let disposed = false;
    let stopAnimation = () => {};
    function dispose() {
        if (disposed) return;
        disposed = true;
        stopAnimation();
        ro.disconnect();
        gone.disconnect();
        controls.dispose();
        scene.traverse(o => {
            o.geometry?.dispose?.();
            for (const m of [].concat(o.material ?? [])) m.dispose?.();
        });
        renderer.dispose();
        renderer.forceContextLoss?.();
    }

    const frame = () => {
        if (!home) return;
        camera.position.copy(home.position);
        controls.target.copy(home.target);
        controls.update();
        render();
    };
    canvas.addEventListener("dblclick", frame);

    status(el, "Loading model…");
    const loader = new GLTFLoader();
    loader.load(src, gltf => {
        if (disposed) return;
        const root = gltf.scene || gltf.scenes?.[0];
        if (!root) { status(el, "The file has no scene to show.", "danger"); return; }
        let meshes = 0, triangles = 0;
        root.traverse(o => {
            if (!o.isMesh) return;
            meshes++;
            const g = o.geometry;
            // Scanned and generated meshes often ship positions only: without normals the light finds nothing.
            if (g && !g.attributes.normal) g.computeVertexNormals();
            if (g) triangles += (g.index ? g.index.count : g.attributes.position?.count ?? 0) / 3;
            const mats = [].concat(o.material ?? []);
            for (const m of mats) if (m) m.side = THREE.DoubleSide;
        });
        scene.add(root);

        const box = new THREE.Box3().setFromObject(root);
        if (box.isEmpty()) { status(el, "The model is empty.", "danger"); return; }
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        const radius = Math.max(size.length() / 2, 1e-6);
        const distance = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2));
        camera.near = distance / 1000;
        camera.far = distance * 100;
        camera.updateProjectionMatrix();
        const dir = new THREE.Vector3(1, 0.7, 1.4).normalize();
        home = { position: center.clone().add(dir.multiplyScalar(distance * 1.05)), target: center.clone() };
        frame();
        el.setAttribute("data-loaded", "");
        el.setAttribute("data-meshes", String(meshes));
        el.setAttribute("data-triangles", String(Math.round(triangles)));
        status(el, "");
        if (gltf.animations?.length) stopAnimation = animate(el, root, gltf.animations, render);
        const info = el.querySelector("[data-file-model-info]");
        if (info) {
            info.textContent = `${meshes} mesh${meshes === 1 ? "" : "es"} · ${Math.round(triangles).toLocaleString()} triangles · drag to rotate, scroll to zoom, double-click to reset`;
            info.hidden = false;
        }
    }, undefined, error => {
        console.error("[model]", error);
        status(el, `Could not load the model: ${error?.message ?? error}`, "danger");
        el.setAttribute("data-error", "");
    });
}

// Plays one clip at a time in a loop; the bar is server markup (files.view), hidden until a file has clips.
function animate(el, root, clips, render) {
    const bar = el.querySelector("[data-file-model-player]");
    if (!bar) return () => {};
    const button = bar.querySelector("button"), range = bar.querySelector("input"), select = bar.querySelector("select"), time = bar.querySelector("output");
    const mixer = new THREE.AnimationMixer(root);
    let clip, last = 0, raf = 0;
    const show = () => {
        range.value = String(clip.duration ? mixer.time / clip.duration : 0);
        time.textContent = `${mixer.time.toFixed(1)} / ${clip.duration.toFixed(1)} s`;
        render();
    };
    const seek = t => { mixer.setTime(t); show(); };
    const tick = now => {
        if (!el.isConnected) { stop(); return; }
        const t = mixer.time + Math.min((now - last) / 1000, 0.1);
        last = now;
        seek(clip.duration ? t % clip.duration : 0);
        raf = requestAnimationFrame(tick);
    };
    const label = () => {
        button.textContent = raf ? "Pause" : "Play";
        el.toggleAttribute("data-playing", !!raf);
    };
    const stop = () => { cancelAnimationFrame(raf); raf = 0; label(); };
    const play = () => { last = performance.now(); raf = requestAnimationFrame(tick); label(); };
    const choose = i => {
        mixer.stopAllAction();
        clip = clips[i];
        mixer.clipAction(clip).play();
        seek(0);
    };
    button.addEventListener("click", () => raf ? stop() : play());
    range.addEventListener("input", () => { stop(); seek(Number(range.value) * clip.duration * 0.9999); });
    select.replaceChildren(...clips.map((c, i) => new Option(c.name || `Clip ${i + 1}`, String(i))));
    select.hidden = clips.length < 2;
    select.addEventListener("change", () => choose(Number(select.value)));
    choose(0);
    bar.hidden = false;
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) play(); else label();
    return () => { stop(); mixer.stopAllAction(); };
}

document.querySelectorAll("[data-file-model]").forEach(mount);
