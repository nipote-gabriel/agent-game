// 3D chase view (three.js). Sim world (x, y up in 2D, meters) maps to three.js as
// x -> x, y -> -z, with +y up. A skater facing heading h has rotation.y = h, and
// its local axes are: +x forward, +y up, -z = the skater's left (the inside).
(() => {
  if (!window.THREE) return;
  const T = THREE;
  const { RINK, R, Lh } = Sim;

  window.createView3D = function createView3D({ canvas, rinkImg, colors }) {
    let renderer;
    try {
      renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
    } catch {
      return null; // no WebGL: the game keeps the top-down view
    }
    // Arena backdrop: deep blue up top fading to a lighter haze at the horizon.
    renderer.setClearColor(0x1a2f5c);
    const scene = new T.Scene();
    const sky = document.createElement("canvas");
    sky.width = 2;
    sky.height = 256;
    const sg = sky.getContext("2d");
    const grad = sg.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, "#0b1730");
    grad.addColorStop(0.75, "#22407a");
    grad.addColorStop(1, "#3a5f9e");
    sg.fillStyle = grad;
    sg.fillRect(0, 0, 2, 256);
    scene.background = new T.CanvasTexture(sky);
    scene.fog = new T.Fog(0x2a4a85, 30, 75);
    const camera = new T.PerspectiveCamera(68, 1, 0.1, 200);

    // Lights: soft arena lighting.
    scene.add(new T.HemisphereLight(0xffffff, 0x8aa4c8, 0.85));
    const sun = new T.DirectionalLight(0xffffff, 0.55);
    sun.position.set(10, 30, 15);
    scene.add(sun);

    // Ice: the same texture as the top-down view.
    const iceTex = new T.CanvasTexture(rinkImg);
    iceTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    iceTex.encoding = T.sRGBEncoding;
    const ice = new T.Mesh(
      new T.PlaneGeometry(RINK.hx * 2, RINK.hy * 2),
      new T.MeshStandardMaterial({ map: iceTex, roughness: 0.35, metalness: 0.05 })
    );
    ice.rotation.x = -Math.PI / 2;
    scene.add(ice);
    // Dark floor beyond the boards.
    const floor = new T.Mesh(new T.PlaneGeometry(400, 400), new T.MeshBasicMaterial({ color: 0x14254a }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.02;
    scene.add(floor);

    // Crash pads: a 1 m thick, 1.1 m tall rounded wall around the rink.
    const roundRectShape = (hx, hy, r, path = new T.Shape()) => {
      path.moveTo(-hx + r, -hy);
      path.lineTo(hx - r, -hy);
      path.quadraticCurveTo(hx, -hy, hx, -hy + r);
      path.lineTo(hx, hy - r);
      path.quadraticCurveTo(hx, hy, hx - r, hy);
      path.lineTo(-hx + r, hy);
      path.quadraticCurveTo(-hx, hy, -hx, hy - r);
      path.lineTo(-hx, -hy + r);
      path.quadraticCurveTo(-hx, -hy, -hx + r, -hy);
      return path;
    };
    const padShape = roundRectShape(RINK.hx, RINK.hy, RINK.r);
    padShape.holes.push(roundRectShape(RINK.hx - 1, RINK.hy - 1, RINK.r - 1, new T.Path()));
    const pads = new T.Mesh(
      new T.ExtrudeGeometry(padShape, { depth: 1.1, bevelEnabled: false, curveSegments: 24 }),
      new T.MeshStandardMaterial({ color: 0x1f4fa8, roughness: 0.8 })
    );
    pads.rotation.x = -Math.PI / 2; // extrude upward
    scene.add(pads);
    // A white stripe along the top inside edge of the pads.
    const stripeShape = roundRectShape(RINK.hx - 0.95, RINK.hy - 0.95, RINK.r - 0.95);
    stripeShape.holes.push(roundRectShape(RINK.hx - 1.05, RINK.hy - 1.05, RINK.r - 1.05, new T.Path()));
    const stripe = new T.Mesh(new T.ShapeGeometry(stripeShape, 24), new T.MeshBasicMaterial({ color: 0xffffff }));
    stripe.rotation.x = -Math.PI / 2;
    stripe.position.y = 1.11;
    scene.add(stripe);

    // Blocks.
    const blockGeo = new T.CylinderGeometry(0.13, 0.2, 0.16, 14);
    const blockMeshes = [];
    const ensureBlocks = (blocks) => {
      while (blockMeshes.length < blocks.length) {
        const m = new T.Mesh(blockGeo, new T.MeshStandardMaterial({ color: 0x1d1f26, roughness: 0.6 }));
        scene.add(m);
        blockMeshes.push(m);
      }
    };

    // Skaters: simple crouched figures.
    const capsule = (r, len, color) =>
      new T.Mesh(new T.CapsuleGeometry(r, len, 4, 10), new T.MeshStandardMaterial({ color, roughness: 0.5 }));
    const UP = new T.Vector3(0, 1, 0);
    function limb(mesh, from, to) {
      const dir = to.clone().sub(from);
      const len = dir.length();
      mesh.position.copy(from).addScaledVector(dir, 0.5);
      mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
      mesh.scale.set(1, len / mesh.userData.len, 1);
    }
    function makeSkater(color, helmet) {
      const root = new T.Group(); // position + heading
      const body = new T.Group(); // lean / fall
      root.add(body);
      const suit = new T.Color(color);
      const dark = suit.clone().multiplyScalar(0.55);
      const torso = capsule(0.15, 0.4, suit);
      torso.position.set(0.06, 0.84, 0);
      torso.rotation.z = -1.15; // bent well forward
      torso.scale.set(1, 1, 1.25); // a bit wider at the shoulders than deep
      body.add(torso);
      const stripe = new T.Mesh(new T.BoxGeometry(0.5, 0.03, 0.05), new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }));
      stripe.position.set(0.06, 0.93, 0);
      stripe.rotation.z = -0.42;
      body.add(stripe);
      const head = new T.Mesh(new T.SphereGeometry(0.12, 16, 12), new T.MeshStandardMaterial({ color: helmet, roughness: 0.3 }));
      head.position.set(0.4, 0.98, 0);
      body.add(head);
      const visor = new T.Mesh(new T.SphereGeometry(0.08, 12, 8), new T.MeshStandardMaterial({ color: 0x9fdcff, roughness: 0.1, metalness: 0.3 }));
      visor.position.set(0.48, 0.97, 0);
      visor.scale.set(0.55, 0.7, 1.15);
      body.add(visor);
      const legs = [], blades = [], arms = [];
      for (let i = 0; i < 2; i++) {
        const leg = capsule(0.065, 0.6, dark);
        leg.userData.len = 0.6 + 0.13;
        body.add(leg);
        legs.push(leg);
        const blade = new T.Mesh(new T.BoxGeometry(0.42, 0.03, 0.025), new T.MeshStandardMaterial({ color: 0xc9d3df, metalness: 0.6, roughness: 0.3 }));
        body.add(blade);
        blades.push(blade);
        const arm = capsule(0.045, 0.5, suit);
        arm.userData.len = 0.5 + 0.09;
        body.add(arm);
        arms.push(arm);
      }
      const glove = new T.Mesh(new T.SphereGeometry(0.07, 8, 6), new T.MeshStandardMaterial({ color: 0xffffff }));
      body.add(glove);
      const shadow = new T.Mesh(
        new T.CircleGeometry(0.55, 20),
        new T.MeshBasicMaterial({ color: 0x0a1e3c, transparent: true, opacity: 0.18, depthWrite: false })
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = 0.01;
      shadow.scale.set(1.2, 0.8, 1);
      root.add(shadow);
      scene.add(root);
      return { root, body, legs, blades, arms, glove, shadow, torso, head };
    }
    let figures = [];
    let figuresFor = null;

    const v3 = (x, y, z) => new T.Vector3(x, y, z);
    function poseSkater(f, sk) {
      f.root.position.set(sk.x, 0, -sk.y);
      f.root.rotation.y = sk.h;
      if (sk.fallen > 0) {
        // sliding on your side
        f.body.rotation.set(-1.3, 0, 0);
        f.body.position.set(0, 0.25, 0);
        f.glove.visible = false;
        return;
      }
      f.body.position.set(0, 0, 0);
      const lean = Math.min(1.3, sk.load) * 0.42; // lean into the turn (toward -z)
      f.body.rotation.set(-lean, 0, 0);
      const hip = v3(-0.14, 0.7, 0);
      const phase = sk.strokeAnim;
      for (let i = 0; i < 2; i++) {
        const side = i === 0 ? -1 : 1; // -1 = left leg (-z)
        const pushing = (side === -1 ? -1 : 1) === sk.strokeLeg;
        const ext = pushing ? 0.2 + phase * 0.5 : 0.12;
        const out = pushing ? 0.2 + phase * 0.35 : 0.14;
        const foot = v3(-ext, 0.06, side * out);
        limb(f.legs[i], hip.clone().add(v3(0, 0, side * 0.1)), foot);
        f.blades[i].position.copy(foot).add(v3(0.02, -0.04, 0));
      }
      const shoulderL = v3(0.24, 0.92, -0.17), shoulderR = v3(0.24, 0.92, 0.17);
      if (sk.hand) {
        // left hand trailing on the ice, inside the turn
        const hand = v3(0.15, 0.04 + lean * 0.3, -0.75);
        limb(f.arms[0], shoulderL, hand);
        f.glove.visible = true;
        f.glove.position.copy(hand);
      } else {
        limb(f.arms[0], shoulderL, v3(-0.2, 0.95, -0.08)); // tucked behind the back
        f.glove.visible = false;
      }
      limb(f.arms[1], shoulderR, Math.abs(sk.steer) > 0.35 ? v3(0.1, 0.55, 0.42) : v3(-0.2, 0.95, 0.08));
    }

    // Camera rig state
    const cam = { x: 0, y: 0, h: 0, fov: 68, ready: false };
    const tmp = new T.Vector3();

    function resize(w, h, dpr) {
      renderer.setPixelRatio(dpr);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      lastOffset = null; // re-apply the portrait offset at the new size
      camera.updateProjectionMatrix();
    }

    let lastOffset = null;
    function render({ race, me, menu, dt, portrait }) {
      // Portrait: shift the picture up so your skater sits above the controls
      // (the picture's center lands about a third of the way down the screen).
      const offset = portrait && !menu ? 0.3 : 0;
      if (offset !== lastOffset) {
        lastOffset = offset;
        const { width: w, height: h } = renderer.getSize(new T.Vector2());
        if (offset) camera.setViewOffset(w, h * (1 + offset), 0, h * offset, w, h);
        else camera.clearViewOffset();
      }
      if (race && figuresFor !== race) {
        for (const f of figures) scene.remove(f.root);
        figures = race.skaters.map((s, i) => makeSkater(s.color, (colors[i] && colors[i].helmet) || "#ffffff"));
        figuresFor = race;
        cam.ready = false;
      }
      if (race) {
        race.skaters.forEach((s, i) => poseSkater(figures[i], s));
        ensureBlocks(race.blocks);
        race.blocks.forEach((b, i) => {
          const m = blockMeshes[i];
          m.position.set(b.x + b.hit * 0.15, 0.08, -b.y);
          m.rotation.z = b.hit * 0.8;
          m.material.color.setHex(b.hit > 0 ? 0xff8a3d : 0x1d1f26);
        });
      }

      // Chase camera: low, behind your shoulder, looking down the track.
      let fx, fy, fh, speed = 0;
      if (menu || !me) {
        const t = performance.now() / 1000;
        const p = Sim.pointAt(t * 7, 2);
        fx = p.x; fy = p.y; fh = p.h; speed = 7;
      } else {
        fx = me.x; fy = me.y;
        speed = Math.hypot(me.vx, me.vy);
        // Look mostly where your skater is heading (their own perspective), with a
        // little pull toward where the track goes so you still see round a bend.
        const lane = Math.max(0, Sim.innerDist(me.x, me.y));
        const ahead = Sim.pointAt(Sim.trackS(me.x, me.y) + 7, lane);
        const trackDir = Math.atan2(ahead.y - me.y, ahead.x - me.x);
        const skaterDir = speed > 1.5 ? Math.atan2(me.vy, me.vx) : me.h;
        fh = me.fallen > 0 ? cam.h : skaterDir + Sim.wrap(trackDir - skaterDir) * 0.25;
      }
      if (!cam.ready) {
        Object.assign(cam, { x: fx, y: fy, h: fh, ready: true });
      }
      const k = Math.min(1, dt * 8);
      cam.x += (fx - cam.x) * k;
      cam.y += (fy - cam.y) * k;
      cam.h += Sim.wrap(fh - cam.h) * Math.min(1, dt * 7);
      const back = 4.2, height = 3.1;
      camera.position.set(cam.x - Math.cos(cam.h) * back, height, -(cam.y - Math.sin(cam.h) * back));
      tmp.set(cam.x + Math.cos(cam.h) * 8, 0, -(cam.y + Math.sin(cam.h) * 8));
      camera.lookAt(tmp);
      // Widen the view a little with speed.
      const fov = 66 + Math.min(14, speed * 0.9);
      cam.fov += (fov - cam.fov) * Math.min(1, dt * 3);
      if (Math.abs(camera.fov - cam.fov) > 0.05) {
        camera.fov = cam.fov;
        camera.updateProjectionMatrix();
      }
      renderer.render(scene, camera);
    }

    // Screen position (CSS px) of a world point, or null if behind the camera.
    function project(x, y, z, w, h) {
      tmp.set(x, z, -y).project(camera);
      if (tmp.z > 1 || tmp.z < -1) return null;
      return { x: (tmp.x * 0.5 + 0.5) * w, y: (-tmp.y * 0.5 + 0.5) * h };
    }

    return { render, resize, project };
  };
})();
