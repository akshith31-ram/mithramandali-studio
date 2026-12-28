import React, { useEffect, useRef, useState } from 'react';
import { Camera, RotateCw, Sun } from 'lucide-react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Button } from '@/components/ui/primitives';

interface Props {
  src: string;
  alt: string;
  onCapturePng?: (blob: Blob) => Promise<void>;
}

/**
 * 100% Offline Three.js .glb/.gltf turntable preview.
 * Zero CDN decoders, zero Draco remote fetches.
 * Dispatches mm:webgl-foreground to pause StudioAmbientBackdrop while mounted.
 */
const LazyModelViewer: React.FC<Props> = ({ src, alt, onCapturePng }) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<any>(null);
  const controlsRef = useRef<any>(null);
  const sceneRef = useRef<any>(null);
  const cameraRef = useRef<any>(null);
  const modelRootRef = useRef<any>(null);

  const [autoRotate, setAutoRotate] = useState(true);
  const [exposure, setExposure] = useState(1.15);
  const [lightBackdrop, setLightBackdrop] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const autoRotateRef = useRef(autoRotate);
  useEffect(() => {
    autoRotateRef.current = autoRotate;
    if (controlsRef.current) {
      controlsRef.current.autoRotate = autoRotate;
    }
  }, [autoRotate]);

  useEffect(() => {
    if (rendererRef.current) {
      rendererRef.current.toneMappingExposure = exposure;
    }
  }, [exposure]);

  useEffect(() => {
    if (sceneRef.current) {
      sceneRef.current.background = new THREE.Color(lightBackdrop ? 0xe5e7eb : 0x0e1015);
    }
  }, [lightBackdrop]);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    // Pause background Particle Muse WebGL loop while turntable is active
    window.dispatchEvent(new CustomEvent('mm:webgl-foreground', { detail: { active: true } }));

    const width = Math.max(240, container.clientWidth || 480);
    const height = Math.max(220, container.clientHeight || 288);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(lightBackdrop ? 0xe5e7eb : 0x0e1015);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.05, 200);
    camera.position.set(0, 1.4, 3.6);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: 'default',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = exposure;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    rendererRef.current = renderer;

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const hemi = new THREE.HemisphereLight(0xffffff, 0x222633, 1.1);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff4e0, 1.8);
    keyLight.position.set(3, 5, 4);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xd4af37, 0.7);
    rimLight.position.set(-4, 3, -3);
    scene.add(rimLight);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.autoRotate = autoRotateRef.current;
    controls.autoRotateSpeed = 1.6;
    controlsRef.current = controls;

    setLoading(true);
    setLoadError(null);
    const loader = new GLTFLoader();
    let disposed = false;

    loader.load(
      src,
      (gltf: any) => {
        if (disposed) return;
        const root = gltf.scene || gltf.scenes?.[0];
        if (!root) {
          setLoadError('Empty 3D scene in file.');
          setLoading(false);
          return;
        }
        const box = new THREE.Box3().setFromObject(root);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);

        const maxDim = Math.max(size.x, size.y, size.z, 0.001);
        const scale = 2.0 / maxDim;
        root.scale.setScalar(scale);
        root.position.sub(center.multiplyScalar(scale));

        scene.add(root);
        modelRootRef.current = root;

        camera.position.set(0, 0.65, 3.2);
        controls.target.set(0, 0, 0);
        controls.update();
        setLoading(false);
      },
      undefined,
      () => {
        if (disposed) return;
        setLoadError(
          'Could not load .glb/.gltf offline. Note: Draco-compressed GLBs require uncompressed export (offline mode disables CDN decoders).'
        );
        setLoading(false);
      }
    );

    let rafId = 0;
    const renderLoop = () => {
      if (disposed) return;
      rafId = requestAnimationFrame(renderLoop);
      if (document.hidden) return;
      controls.update();
      renderer.render(scene, camera);
    };
    renderLoop();

    const onResize = () => {
      if (!container || disposed) return;
      const w = Math.max(240, container.clientWidth || 480);
      const h = Math.max(220, container.clientHeight || 288);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      controls.dispose();
      renderer.dispose();
      scene.traverse((obj: any) => {
        if (obj.geometry) obj.geometry.dispose?.();
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach((m: any) => m.dispose?.());
        }
      });
      modelRootRef.current = null;
      rendererRef.current = null;
      controlsRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      window.dispatchEvent(new CustomEvent('mm:webgl-foreground', { detail: { active: false } }));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  const handleCapture = async () => {
    const renderer = rendererRef.current;
    if (!renderer?.domElement || !onCapturePng) return;
    setCapturing(true);
    try {
      renderer.render(sceneRef.current, cameraRef.current);
      const blob = await new Promise<Blob | null>((resolve) =>
        renderer.domElement.toBlob((b: Blob | null) => resolve(b), 'image/png')
      );
      if (blob) await onCapturePng(blob);
    } finally {
      setCapturing(false);
    }
  };

  return (
    <div className="w-full space-y-2" data-testid="offline-three-glb-viewer">
      <div
        className={`relative w-full h-72 rounded border border-[var(--border-subtle)] overflow-hidden ${
          lightBackdrop ? 'bg-[#E5E7EB]' : 'bg-[#0E1015]'
        }`}
      >
        <div ref={hostRef} aria-label={alt} className="w-full h-full" />
        {loading && !loadError && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-zinc-400">
            Loading local 3D model…
          </div>
        )}
        {loadError && (
          <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-xs text-amber-300 bg-black/75">
            {loadError}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant={autoRotate ? 'gold' : 'secondary'}
            onClick={() => setAutoRotate((v) => !v)}
          >
            <RotateCw className="w-3 h-3" /> Auto-Rotate
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => setLightBackdrop((v) => !v)}
          >
            <Sun className="w-3 h-3" /> {lightBackdrop ? 'Dark Studio' : 'Light Studio'}
          </Button>
          <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
            Exposure
            <input
              type="range"
              min={0.4}
              max={2.2}
              step={0.1}
              value={exposure}
              onChange={(e) => setExposure(Number(e.target.value))}
              className="w-20"
            />
          </label>
        </div>

        {onCapturePng && (
          <Button type="button" size="sm" variant="gold" disabled={capturing || Boolean(loadError)} onClick={handleCapture}>
            <Camera className="w-3 h-3" /> {capturing ? 'Capturing...' : 'Capture Angle as PNG'}
          </Button>
        )}
      </div>
    </div>
  );
};

export default LazyModelViewer;
