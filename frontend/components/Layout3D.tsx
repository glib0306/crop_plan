/**
 * 3D view (FR-007) built with Three.js from the SAME layout document as the 2D
 * designer, so the two can never disagree. Mapping: layout x (east) -> three x,
 * layout y (north) -> three -z, height -> three y. When the document carries a
 * terrain grid, the ground is a height-mapped mesh and every object sits on it.
 * Browser-only component.
 */
import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls';
import { generatePlantRows, heightAt, LayoutDocument } from '../../shared/layout';
import { TYPE_STYLE } from './LayoutCanvas2D';

export default function Layout3D({ doc, cropColors, visibleTypes }: { doc: LayoutDocument; cropColors: Record<string, string>; visibleTypes?: Set<string> }) {
  const host = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const W = doc.field.width, L = doc.field.length;
    const size = Math.max(W, L);
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.shadowMap.enabled = true;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#dfe9f3');
    const camera = new THREE.PerspectiveCamera(50, el.clientWidth / el.clientHeight, 0.05, size * 20);
    camera.position.set(W * 0.5 - size * 0.6, size * 0.7, size * 0.9);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(W / 2, 0, -L / 2);
    controls.maxPolarAngle = Math.PI / 2 - 0.02;
    controls.update();

    scene.add(new THREE.HemisphereLight(0xffffff, 0x556b2f, 0.8));
    const sun = new THREE.DirectionalLight(0xffffff, 0.8);
    sun.position.set(W * 0.3, size, size * 0.2);
    sun.castShadow = true;
    scene.add(sun);

    const t = doc.terrain && doc.terrain.z && doc.terrain.z.length === doc.terrain.nx * doc.terrain.ny && doc.terrain.nx > 1 && doc.terrain.ny > 1 ? doc.terrain : undefined;
    const zAt = (x: number, y: number) => heightAt(t, x, y);
    if (t) {
      // height-mapped ground: PlaneGeometry rows run from +y (north) to -y, so row r of the plane is terrain row ny-1-r
      const gw = (t.nx - 1) * t.cell, gl = (t.ny - 1) * t.cell;
      const geo = new THREE.PlaneGeometry(gw, gl, t.nx - 1, t.ny - 1);
      const pos = geo.attributes.position as THREE.BufferAttribute;
      let zmin = Infinity, zmax = -Infinity;
      for (const v of t.z) { zmin = Math.min(zmin, v); zmax = Math.max(zmax, v); }
      const colors = new Float32Array(pos.count * 3);
      const lo = new THREE.Color('#9ccc65'), hi = new THREE.Color('#a1887f'), c = new THREE.Color();
      for (let r = 0; r < t.ny; r++) {
        for (let col = 0; col < t.nx; col++) {
          const k = r * t.nx + col;
          const z = t.z[(t.ny - 1 - r) * t.nx + col];
          pos.setZ(k, z);
          c.copy(lo).lerp(hi, zmax > zmin ? (z - zmin) / (zmax - zmin) : 0);
          colors.set([c.r, c.g, c.b], k * 3);
        }
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.computeVertexNormals();
      const ground = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
      ground.rotation.x = -Math.PI / 2;
      ground.position.set(gw / 2, 0, -gl / 2);
      ground.receiveShadow = true;
      scene.add(ground);
      // field outline draped at terrain height
      const pts: THREE.Vector3[] = [];
      for (const [x, y] of [[0, 0], [W, 0], [W, L], [0, L], [0, 0]]) pts.push(new THREE.Vector3(x, zAt(x, y) + 0.05, -y));
      scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: '#33691e' })));
    } else {
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(W, L), new THREE.MeshLambertMaterial({ color: '#c5d9a5' }));
      ground.rotation.x = -Math.PI / 2;
      ground.position.set(W / 2, 0, -L / 2);
      ground.receiveShadow = true;
      scene.add(ground);
      const gridHelper = new THREE.GridHelper(size, Math.min(200, Math.round(size / (doc.grid || 1))), 0x9ccc65, 0xdcedc8);
      gridHelper.position.set(W / 2, 0.002, -L / 2);
      scene.add(gridHelper);
    }

    const disposables: { dispose: () => void }[] = [];
    const mat = (color: string, opacity = 1) => {
      const m = new THREE.MeshLambertMaterial({ color, transparent: opacity < 1, opacity });
      disposables.push(m);
      return m;
    };

    let plantBudget = 30000;
    const plantGeo = new THREE.ConeGeometry(0.08, 0.25, 6);
    disposables.push(plantGeo);

    for (const o of doc.objects) {
      if (visibleTypes && !visibleTypes.has(o.type)) continue;
      const st = TYPE_STYLE[o.type] || TYPE_STYLE.bed;
      const h = o.height != null ? o.height : st.h;
      const color = o.color || (o.crop_code && cropColors[o.crop_code]) || st.fill;
      const cx = o.x + o.w / 2, cz = -(o.y + o.l / 2);
      const base = zAt(cx, o.y + o.l / 2); // objects stand on the terrain at their centre
      const rot = ((o.rotation || 0) * Math.PI) / 180;
      let mesh: THREE.Object3D;
      if (o.type === 'water_tank') {
        const g = new THREE.CylinderGeometry(o.w / 2, o.w / 2, h, 24); disposables.push(g);
        mesh = new THREE.Mesh(g, mat(color)); mesh.position.set(cx, h / 2, cz);
      } else if (o.type === 'tree') {
        const grp = new THREE.Group();
        const trunkG = new THREE.CylinderGeometry(0.12, 0.18, h * 0.4, 8); disposables.push(trunkG);
        const trunk = new THREE.Mesh(trunkG, mat('#6D4C41')); trunk.position.y = h * 0.2; grp.add(trunk);
        const crownG = new THREE.SphereGeometry(Math.min(o.w, o.l) / 2, 16, 12); disposables.push(crownG);
        const crown = new THREE.Mesh(crownG, mat(color)); crown.position.y = h * 0.65; crown.scale.y = 0.8; grp.add(crown);
        grp.position.set(cx, 0, cz); mesh = grp;
      } else if (o.type === 'greenhouse') {
        const grp = new THREE.Group();
        const bodyG = new THREE.BoxGeometry(o.w, h * 0.7, o.l); disposables.push(bodyG);
        const body = new THREE.Mesh(bodyG, mat(color, 0.35)); body.position.y = h * 0.35; grp.add(body);
        const roofG = new THREE.CylinderGeometry(o.w / 2, o.w / 2, o.l, 24, 1, true, -Math.PI / 2, Math.PI); disposables.push(roofG);
        const roof = new THREE.Mesh(roofG, mat(color, 0.35)); roof.rotation.x = Math.PI / 2; roof.rotation.y = Math.PI; roof.scale.set(1, 1, (h * 0.3) / (o.w / 2));
        roof.position.y = h * 0.7; (roof.material as THREE.Material).side = THREE.DoubleSide; grp.add(roof);
        grp.position.set(cx, 0, cz); mesh = grp;
      } else {
        const g = new THREE.BoxGeometry(o.w, Math.max(h, 0.01), o.l); disposables.push(g);
        mesh = new THREE.Mesh(g, mat(color, o.type === 'path' || o.type === 'road' ? 1 : 0.95));
        mesh.position.set(cx, Math.max(h, 0.01) / 2, cz);
      }
      mesh.position.y += base;
      mesh.rotation.y = rot; // CCW in plan view = CCW about +y in three
      mesh.castShadow = true;
      scene.add(mesh);

      if ((o.type === 'bed' || o.type === 'hydro_channel' || o.type === 'tree_row') && plantBudget > 0) {
        const src = o.type === 'tree_row' ? { ...o, row_spacing: o.row_spacing || o.w, plant_spacing: o.plant_spacing || 4 } : o;
        const pts = generatePlantRows(src).flatMap((r) => r.plants);
        if (!pts.length || pts.length > plantBudget) continue;
        plantBudget -= pts.length;
        const isTree = o.type === 'tree_row';
        const geo = isTree ? new THREE.SphereGeometry(Math.min(1.5, (o.plant_spacing || 4) / 2.5), 10, 8) : plantGeo;
        if (isTree) disposables.push(geo);
        const inst = new THREE.InstancedMesh(geo, mat(isTree ? '#2E7D32' : '#33691E'), pts.length);
        const m = new THREE.Matrix4();
        const top = isTree ? h * 0.7 : h + 0.12;
        pts.forEach(([x, y], i) => { m.makeTranslation(x, top + base, -y); inst.setMatrixAt(i, m); });
        inst.castShadow = true;
        scene.add(inst);
      }
    }

    let raf = 0;
    const loop = () => { raf = requestAnimationFrame(loop); controls.update(); renderer.render(scene, camera); };
    loop();
    const onResize = () => {
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(el.clientWidth, el.clientHeight);
    };
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      controls.dispose();
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      el.removeChild(renderer.domElement);
    };
  }, [doc, cropColors, visibleTypes]);

  return <div ref={host} style={{ width: '100%', height: '100%' }} />;
}
