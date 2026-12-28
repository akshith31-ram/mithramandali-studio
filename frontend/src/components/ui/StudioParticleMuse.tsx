/*
 * StudioParticleMuse — Mithramandali Studio's Theme-Aware WebGL Particle Presence
 *
 * Adapted from plain-WebGL particle-agent.tsx (zero 3D library, zero dependencies beyond React).
 * Upgrades for Mithramandali Studio:
 *   - Theme-aware shader tinting (uBaseTint = Warm Tungsten Ivory, uGlowTint = Mandali Gold, uErrorTint = Mithra Crimson)
 *   - Live MutationObserver syncing tints whenever any of the 5 WCAG palettes changes
 *   - Unlocked "halo" state with haloStyle 0|1|2|3 (default 2 = Mandali Gold comet arc)
 *   - Adaptive performance variants: "mini" (14k/6k), "card" (28k/10k), "stage" (40k/12k)
 *   - Zero unused limb particles when no rig is passed (ultra-low CPU/GPU)
 *   - Sleek dark cinema-viewfinder chrome with 35mm corner reticles + state telemetry pill
 */

import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { StudioMuseState } from '@/lib/studioMuse';

export type { StudioMuseState };
export type StudioMuseVariant = 'mini' | 'card' | 'stage';

interface Shape {
  pos: Float32Array;
  nor: Float32Array;
}

type Vec3 = [number, number, number];

function mulberry(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

function smooth(a: number, b: number, x: number) {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

function smoothMax(a: number, b: number, k: number) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
}

function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function collect(count: number, each: (i: number) => [Vec3, Vec3]): Shape {
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const [p, n] = each(i);
    pos.set(p, i * 3);
    nor.set(n, i * 3);
  }
  return { pos, nor };
}

/** Parse #hex or rgb(...) CSS color string into normalized linear-ish [0..1] RGB vec3. */
function parseCssColorToVec3(raw: string, fallback: Vec3): Vec3 {
  const s = (raw || '').trim();
  if (!s) return fallback;
  if (s.startsWith('#')) {
    let hex = s.slice(1);
    if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
    if (hex.length >= 6) {
      const n = parseInt(hex.slice(0, 6), 16);
      if (!Number.isNaN(n)) {
        return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
      }
    }
  }
  const m = s.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
  if (m) {
    return [clamp01(Number(m[1]) / 255), clamp01(Number(m[2]) / 255), clamp01(Number(m[3]) / 255)];
  }
  return fallback;
}

const DEFAULT_BASE_TINT: Vec3 = [0.957, 0.937, 0.902]; // #F4EFE6 Warm Tungsten Ivory
const DEFAULT_GLOW_TINT: Vec3 = [0.898, 0.722, 0.361]; // #E5B85C Mandali Gold
const DEFAULT_ERROR_TINT: Vec3 = [0.851, 0.267, 0.212]; // #D94436 Mithra Crimson

function readThemeTints(): { base: Vec3; glow: Vec3; error: Vec3 } {
  if (typeof window === 'undefined') {
    return { base: DEFAULT_BASE_TINT, glow: DEFAULT_GLOW_TINT, error: DEFAULT_ERROR_TINT };
  }
  const cs = getComputedStyle(document.documentElement);
  const isLight = document.documentElement.classList.contains('light');
  // Because the viewfinder stage itself is always dark cinema black (#08090C),
  // keep base tungsten ivory luminous even when the outer app uses Archival Light.
  const baseRaw = isLight ? '#F4EFE6' : cs.getPropertyValue('--text-primary');
  const glowRaw = cs.getPropertyValue('--mandali-gold');
  const errRaw = cs.getPropertyValue('--status-danger') || cs.getPropertyValue('--mithra-red');
  return {
    base: parseCssColorToVec3(baseRaw, DEFAULT_BASE_TINT),
    glow: parseCssColorToVec3(glowRaw, DEFAULT_GLOW_TINT),
    error: parseCssColorToVec3(errRaw, DEFAULT_ERROR_TINT),
  };
}

/* ───────────────────────────── Bust & Eyes ───────────────────────────── */

const BUST_TOP = 1;
const BUST_BOTTOM = -1.1;
const BUST_LIFT = 0.05;
const NECK = 0.16;
const SHOULDER = 1.0;
const COLLAR = -0.1;

function section(y: number) {
  const t = (y - 0.5) / 0.5;
  let hx = 0;
  let hz = 0;
  if (Math.abs(t) < 1) {
    const c = Math.sqrt(1 - t * t);
    hx = 0.37 * c * (1 + 0.3 * t);
    hz = 0.42 * c * (1 + 0.2 * t);
  }
  let bx = 0;
  let bz = 0;
  if (y < 0.3) {
    const slope = NECK + (COLLAR - y) * 1.9;
    bx = -smoothMax(-smoothMax(NECK, slope, 0.16), -SHOULDER, 0.3);
    bz = NECK + 0.14 * smooth(COLLAR, COLLAR - 0.5, y);
  }
  return {
    rx: smoothMax(hx, bx, 0.03),
    rz: smoothMax(hz, bz, 0.03),
    cz: -0.03 + 0.07 * smooth(-0.1, 0.25, y),
    n: 2 + 0.6 * smooth(COLLAR - 0.05, COLLAR - 0.55, y),
  };
}

function bustPoint(y: number, theta: number): Vec3 {
  const { rx, rz, cz, n } = section(y);
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const e = 2 / n;
  return [rx * Math.sign(c) * Math.abs(c) ** e, y, cz + rz * Math.sign(s) * Math.abs(s) ** e];
}

function buildBust(count: number): Shape {
  const rand = mulberry(7);
  const STEPS = 520;
  const dy = (BUST_TOP - BUST_BOTTOM) / STEPS;
  const cdf = new Float32Array(STEPS);
  let total = 0;
  for (let i = 0; i < STEPS; i++) {
    const a = section(BUST_TOP - i * dy);
    const b = section(BUST_TOP - (i + 1) * dy);
    const girth = a.rx + a.rz + b.rx + b.rz;
    const slope = Math.hypot(dy, (b.rx + b.rz - a.rx - a.rz) / 2);
    total += girth * slope;
    cdf[i] = total;
  }
  const EPS = 0.004;
  return collect(count, () => {
    const pick = rand() * total;
    let lo = 0;
    let hi = STEPS - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdf[mid] < pick) lo = mid + 1;
      else hi = mid;
    }
    const y = BUST_TOP - (lo + rand()) * dy;
    const { rx, rz } = section(y);
    const big = Math.max(rx, rz) || 1;
    let theta = 0;
    for (let tries = 0; tries < 12; tries++) {
      theta = rand() * Math.PI * 2;
      const speed = Math.hypot(rx * Math.sin(theta), rz * Math.cos(theta));
      if (rand() * big <= speed) break;
    }
    const p = bustPoint(y, theta);
    const a = bustPoint(y, theta + EPS);
    const b = bustPoint(y, theta - EPS);
    const c = bustPoint(y + EPS, theta);
    const d = bustPoint(y - EPS, theta);
    const tu: Vec3 = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const tv: Vec3 = [c[0] - d[0], c[1] - d[1], c[2] - d[2]];
    let n = normalize([
      tu[1] * tv[2] - tu[2] * tv[1],
      tu[2] * tv[0] - tu[0] * tv[2],
      tu[0] * tv[1] - tu[1] * tv[0],
    ]);
    const out = p[0] * n[0] + (Math.max(0, y - 0.5) + 0.05) * n[1] + (p[2] - section(y).cz) * n[2];
    if (out < 0) n = [-n[0], -n[1], -n[2]];
    p[1] += BUST_LIFT;
    return [p, n];
  });
}

const EYE = {
  x: 0.15,
  y: BUST_LIFT + 0.47,
  halfWidth: 0.066,
  halfHeight: 0.02,
};

function buildEyes(count: number): Shape {
  const rand = mulberry(83);
  return collect(count, (i) => {
    const side = i % 2 === 0 ? 1 : -1;
    let u = 0;
    let v = 0;
    do {
      u = rand() * 2 - 1;
      v = rand() * 2 - 1;
    } while (Math.abs(v) > (1 - u * u) ** 0.7);
    const x = side * (EYE.x + u * EYE.halfWidth);
    const y = EYE.y + v * EYE.halfHeight + 0.012 * u;
    const { rx, rz, cz, n } = section(y - BUST_LIFT);
    const fx = Math.min(0.999, Math.abs(x) / rx);
    const depth = (1 - fx ** n) ** (1 / n);
    const z = cz + rz * depth + 0.006;
    return [[x, y, z], normalize([x / (rx * rx), 0, (rz * depth) / (rz * rz)])];
  });
}

/* ───────────────────────────── WebGL Shaders ───────────────────────────── */

const VERT = `
attribute vec3 aPos;
attribute vec3 aNor;
attribute vec3 aSeed;
attribute float aKind;

uniform vec2 uCenter;
uniform vec2 uScale;
uniform float uSize;
uniform float uTime;

uniform vec2 uBody;
uniform vec2 uHead;
uniform float uRoll;
uniform vec3 uPointer;
uniform vec2 uRipple;

uniform float uListen;
uniform float uThink;
uniform float uGrid;
uniform float uRows;
uniform float uBars;
uniform float uVoice;
uniform float uEyes;
uniform float uHalo;
uniform float uHaloStyle;
uniform float uSpeak;
uniform float uGlitch;
uniform float uSleep;
uniform float uShed;
uniform float uLevel;
uniform float uDensity;

uniform vec3 uBaseTint;
uniform vec3 uGlowTint;
uniform vec3 uErrorTint;

varying float vAlpha;
varying vec3 vColor;

const float CAMERA = 5.0;
const float CHIN = ${BUST_LIFT.toFixed(3)};
const vec2 EYE = vec2(${EYE.x.toFixed(3)}, ${EYE.y.toFixed(3)});
const vec2 EYE_HALF = vec2(${EYE.halfWidth.toFixed(3)}, ${EYE.halfHeight.toFixed(3)});

float hash(float n) {
  return fract(sin(n * 12.9898) * 43758.5453);
}

vec3 turn(vec3 v, vec2 by) {
  float cy = cos(by.x);
  float sy = sin(by.x);
  float cp = cos(by.y);
  float sp = sin(by.y);
  vec3 a = vec3(cy * v.x + sy * v.z, v.y, -sy * v.x + cy * v.z);
  return vec3(a.x, cp * a.y - sp * a.z, sp * a.y + cp * a.z);
}

void main() {
  vec3 n0 = normalize(aNor + 0.0001);
  float surface = 1.0 - step(0.5, aKind);
  float isEye = step(0.5, aKind) * (1.0 - step(1.5, aKind));
  float isRing = step(1.5, aKind);

  float hy = aPos.y - CHIN;
  float head = smoothstep(0.08, 0.26, hy);
  float front = smoothstep(0.0, 0.6, n0.z);
  float around = atan(aPos.x, aPos.z);

  float glow = 0.0;
  float lift = 0.0;

  // LISTENING
  glow += uListen * head * front * 0.22;

  // RIPPLE (Mandali Gold ring pulse on save/create)
  float reach = distance(aPos, vec3(0.0, CHIN + 0.5, 0.35));
  float ring = exp(-pow((reach - uRipple.x * 1.7) * 8.0, 2.0)) * exp(-uRipple.x * 2.1) * uRipple.y;
  glow += ring * 0.95;
  lift += ring * 0.05;

  // THINKING
  float band = floor(hy * 10.0);
  float speed = (hash(band) - 0.5) * 5.0;
  float streak = pow(0.5 + 0.5 * sin(around * 2.0 + uTime * speed + hash(band + 7.0) * 6.283), 5.0);
  float climb = pow(0.5 + 0.5 * sin(aPos.y * 7.0 - uTime * 4.5), 10.0);
  glow += uThink * mix(climb * 0.6, streak * 1.15, head);
  lift += uThink * head * streak * 0.035 * (0.5 + aSeed.z);

  // RESEARCH
  float lat = smoothstep(0.9, 1.0, abs(sin(hy * 22.0)));
  float lon = smoothstep(0.9, 1.0, abs(sin(around * 4.0 + uTime * 0.5)));
  glow += uGrid * max(lat, lon) * mix(0.35, 1.0, head) * 0.95;

  // REVIEW (scanning beam + lines of script)
  float row = floor(aPos.y * 14.0);
  float inked = step(fract(aPos.y * 14.0), 0.3) * step(0.12, hash(row + 3.0));
  float belowChin = CHIN - aPos.y;
  float pageHalf = max(
    0.4 * smoothstep(0.1, -0.05, belowChin),
    clamp(0.16 + (belowChin - 0.1) * 1.9, 0.2, 1.0)
  );
  float across = mix(aPos.x / (pageHalf * 1.8), around / 3.7, head) + 0.5;
  float text = inked * step(0.0, across) * step(across, 0.7 + 0.3 * hash(row));
  float page = mix(front, smoothstep(-0.45, 0.0, n0.z), head);
  float pass = min(fract(uTime * 0.28) / 0.6, 1.0);
  float beamY = 1.15 - pass * 2.4;
  float beam = exp(-pow((aPos.y - beamY) * 14.0, 2.0));
  float ink = mix(0.62, 0.34, head);
  glow += uRows * page * (text * smoothstep(beamY, beamY + 0.05, aPos.y) * ink + beam * 0.55);

  // ANALYSE
  float cell = aPos.x * 8.0 + 0.5;
  float level = -1.0 + (0.45 + 0.55 * (0.5 + 0.5 * sin(uTime * 1.6 + hash(floor(cell)) * 6.283))) * 2.0;
  float inColumn = step(0.18, fract(cell));
  float cap = exp(-pow((aPos.y - level) * 18.0, 2.0));
  glow += uBars * front * inColumn * (step(aPos.y, level) * 0.42 + cap * 0.95);

  // VOICE
  float heard = distance(vec3(abs(aPos.x), aPos.yz), vec3(0.34, CHIN + 0.5, 0.0));
  float spread = pow(0.5 + 0.5 * sin(heard * 26.0 - uTime * 6.0), 4.0) * exp(-heard * 0.9);
  float entry = exp(-heard * heard * 40.0);
  glow += uVoice * (spread * (1.1 + uLevel * 1.5) + entry * (0.4 + uLevel * 0.9));
  lift += uVoice * spread * uLevel * 0.08;

  // READING (eyes open, blink & scan along lines)
  float blinkAt = fract(uTime * 0.23);
  float shut = smoothstep(0.0, 0.03, blinkAt) * (1.0 - smoothstep(0.03, 0.09, blinkAt));
  float open = uEyes * (1.0 - 0.93 * shut);
  float stop = floor(fract(uTime * 0.42) * 5.0) / 4.0;
  float gaze = (stop - 0.5) * 0.05 * uEyes;
  vec3 home = aPos;
  if (isEye > 0.5) {
    home.y = EYE.y + (home.y - EYE.y) * open;
    home.x += gaze;
  }
  float eyeSide = sign(aPos.x - gaze + 0.0001);
  vec2 fromEye = vec2(abs(aPos.x - gaze) - EYE.x, aPos.y - EYE.y);
  vec2 eyeSq = EYE_HALF * EYE_HALF;
  float eHalo = exp(-(fromEye.x * fromEye.x / (3.2 * eyeSq.x) + fromEye.y * fromEye.y / (10.0 * eyeSq.y)));
  float drawn = open * exp(-(fromEye.x * fromEye.x / (2.0 * eyeSq.x) + fromEye.y * fromEye.y / (4.4 * eyeSq.y))) * front * head * surface;
  float lineX = clamp(fromEye.x, -EYE_HALF.x * 0.8, EYE_HALF.x * 0.8);
  float outer = smoothstep(EYE.x - 1.7 * EYE_HALF.x, EYE.x - 0.9 * EYE_HALF.x, abs(aPos.x - gaze));
  float bridge = exp(-(aPos.x * aPos.x / (0.5 * EYE.x * EYE.x) + fromEye.y * fromEye.y / (14.0 * eyeSq.y)));
  home.x += eyeSide * (lineX - fromEye.x) * drawn * 0.55 * outer;
  home.y -= fromEye.y * drawn * 0.55 * outer;
  glow += drawn * 0.72 + open * (eHalo * 0.46 + bridge * 0.24) * front * head * surface;
  lift -= open * eHalo * outer * front * head * 0.03;
  vec2 inEye = vec2(abs(aPos.x) - EYE.x, aPos.y - EYE.y) / EYE_HALF;
  float core = exp(-(inEye.x * inEye.x * 1.1 + inEye.y * inEye.y * 2.6));

  // SPEAKING
  float babble = abs(sin(uTime * 7.0) * sin(uTime * 2.3 + 1.0)) * (0.6 + 0.4 * sin(uTime * 13.0));
  float mouthHalf = 0.21;
  float mouthX = aPos.x / mouthHalf;
  float lips = max(0.0, 1.0 - abs(mouthX));
  float waveform = (0.01 + 0.075 * babble * abs(sin(aPos.x * 46.0 + uTime * 9.0))) * lips;
  float mouthY = abs(aPos.y - (CHIN + 0.3));
  glow += uSpeak * step(mouthY, waveform) * front * surface * 1.3;

  // ERROR (Mithra Crimson glitch slices)
  float slice = floor(aPos.y * 16.0);
  float beat = floor(uTime * 7.0);
  float slip = (hash(slice + beat * 1.7) - 0.5) * step(0.72, hash(slice * 3.1 + beat));
  home.x += uGlitch * slip * 0.22 * surface;
  float errFlare = uGlitch * abs(slip) * 1.4;
  glow += errFlare * 0.75;

  // ASLEEP
  home *= 1.0 + uSleep * 0.012 * sin(uTime * 1.2);

  // STREAMING
  float leaving = uShed * step(aSeed.x, 0.32) * head * surface * smoothstep(0.1, 0.3, abs(aPos.x));
  float trip = fract(uTime * 0.25 + aSeed.y);
  home += leaving * 0.9 * vec3(
    sign(aPos.x) * trip * (0.5 + aSeed.z),
    trip * trip * 0.35 + (aSeed.z - 0.5) * trip * 0.3,
    (aSeed.x - 0.16) * trip
  );
  glow += leaving * (1.0 - trip) * 0.7;
  float fade = 1.0 - leaving * trip;

  // HALO (unlocked celebration ring in Mandali Gold)
  float isDisc = step(0.5, uHaloStyle) * step(uHaloStyle, 1.5);
  float isComet = step(1.5, uHaloStyle) * step(uHaloStyle, 2.5);
  float isCrown = step(2.5, uHaloStyle);
  float ringTip = 0.22 - 0.02 * isDisc - 0.14 * isCrown;
  float ringSwing = uTime * (0.45 - 0.15 * isDisc - 0.2 * isComet - 0.15 * isCrown);
  vec3 ringAxis = vec3(sin(ringTip) * cos(ringSwing), cos(ringTip), sin(ringTip) * sin(ringSwing));
  vec3 ringU = normalize(cross(vec3(0.0, 1.0, 0.0), ringAxis));
  vec3 ringV = cross(ringAxis, ringU);
  vec3 ringC = vec3(0.0, CHIN + 1.17 + 0.04 * isDisc + 0.03 * isCrown + 0.015 * sin(uTime * 0.9), 0.0);
  float ringR = uHalo * (0.42 + 0.08 * isDisc - 0.15 * isCrown);
  float ringHalf = 0.016 + 0.08 * isDisc - 0.004 * isCrown;
  float cometSpeed = 0.32;

  vec3 fromRing = aPos - ringC;
  float off = dot(fromRing, ringAxis);
  vec3 inPlane = fromRing - off * ringAxis;
  float gap = max(abs(length(inPlane) - ringR) - ringHalf, 0.0);
  float shine = exp(-(gap * gap + off * off) / 0.03);
  float castTail = pow(fract(atan(dot(inPlane, ringV), dot(inPlane, ringU)) / 6.283 - uTime * cometSpeed), 2.5);
  glow += uHalo * surface * shine * mix(0.5, 1.35 * castTail, isComet);

  float trail = 0.0;
  if (isRing > 0.5) {
    float angle = aSeed.x * 6.283;
    float across = aSeed.y * 2.0 - 1.0;
    float run = fract(aSeed.x - uTime * cometSpeed);
    float tail = pow(run, 2.5);
    float width = ringHalf * mix(1.0, (0.25 + 1.5 * tail) * sqrt(smoothstep(1.0, 0.965, run)), isComet);
    float radius = ringR + uHalo * across * width;
    home = ringC
      + radius * (cos(angle) * ringU + sin(angle) * ringV)
      + ringAxis * (aSeed.z - 0.5) * 0.008;
    float body = 1.0 - across * across;
    float bandH = body * (0.7 + 0.2 * sin(angle - uTime * 1.1));
    float groove = smoothstep(-0.2, 0.3, sin(across * 11.0 + 1.0));
    float disc = (0.05 + 0.17 * groove) * (1.0 - 0.45 * aSeed.y) * smoothstep(1.0, 0.8, abs(across));
    float comet = body * (0.05 + 1.55 * tail);
    float crown = body * (0.85 + 0.15 * sin(uTime * 1.6));
    trail = uHalo * mix(mix(mix(bandH, disc, isDisc), comet, isComet), crown, isCrown);
    vec2 inHead = vec2(home.x / 0.48, (home.y - CHIN - 0.52) / 0.56);
    float hidden = smoothstep(0.02, -0.06, home.z) * smoothstep(1.0, 0.86, dot(inHead, inHead));
    trail *= (1.0 - hidden) * mix(0.55, 1.0, smoothstep(-0.3, 0.2, home.z));
  }

  vec3 drift = vec3(
    sin(uTime * (0.5 + aSeed.x) + aSeed.y * 6.283),
    cos(uTime * (0.4 + aSeed.y) + aSeed.z * 6.283),
    sin(uTime * (0.45 + aSeed.z) + aSeed.x * 6.283)
  );
  vec3 p = home + (drift * 0.007 + n0 * lift) * surface;

  float bend = smoothstep(-0.05, 0.3, hy);
  vec3 pivot = vec3(0.0, CHIN + 0.02, 0.0);
  p = turn(p - pivot, uHead * bend);
  vec3 n = turn(n0, uHead * bend);
  float cr = cos(uRoll * bend);
  float sr = sin(uRoll * bend);
  p = vec3(cr * p.x - sr * p.y, sr * p.x + cr * p.y, p.z) + pivot;
  n = vec3(cr * n.x - sr * n.y, sr * n.x + cr * n.y, n.z);
  p = turn(p, uBody);
  n = turn(n, uBody);

  float persp = CAMERA / (CAMERA - p.z);
  vec2 screen = p.xy * persp;

  vec2 away = screen - uPointer.xy;
  float near = exp(-dot(away, away) * 14.0) * uPointer.z;
  screen += normalize(away + 0.0001) * near * 0.09;

  gl_Position = vec4(uCenter + screen * uScale, 0.0, 1.0);

  vec3 toCamera = normalize(vec3(-p.xy, CAMERA - p.z));
  float facing = dot(n, toCamera);
  float rim = pow(1.0 - clamp(abs(facing), 0.0, 1.0), 2.4);
  float key = max(dot(n, normalize(vec3(-0.5, 0.8, 0.55))), 0.0);
  float bounce = max(dot(n, normalize(vec3(0.0, -0.85, 0.5))), 0.0);
  float light = 0.08 + 0.45 * key * key + 1.15 * rim + 0.72 * pow(bounce, 3.0);
  light *= 1.0 - 0.3 * max(max(uGrid, uRows), max(uBars, max(uThink, max(uVoice, uEyes))));
  light += glow + near * 0.45;
  light = mix(light, 0.85 * open * core, isEye);
  light *= mix(1.0, 0.3 + 0.14 * sin(uTime * 1.2), uSleep);
  light *= fade;
  light *= mix(0.1, 1.0, smoothstep(-0.2, 0.15, facing));
  float hem = smoothstep(-1.0, -0.3, aPos.y);
  hem = mix(hem, smoothstep(-0.92, -0.62, aPos.y), uRows);
  light *= hem;
  light *= 0.86 + 0.14 * sin(uTime * 1.3 + aSeed.x * 40.0);
  light = mix(light, trail, isRing);
  light *= uDensity;

  // Theme-aware Cinema Shading: Tungsten Ivory base -> Mandali Gold glow -> Mithra Crimson error
  float glowMix = clamp(glow * 1.15 + near * 0.55 + isRing * 0.92 + isEye * 0.55, 0.0, 1.0);
  vec3 tint = mix(uBaseTint, uGlowTint, glowMix);
  float errMix = clamp(uGlitch * 0.52 + errFlare * 0.9, 0.0, 1.0);
  tint = mix(tint, uErrorTint, errMix);
  vColor = tint;

  float bodySize = max(1.0, uSize * (0.82 + 0.68 * light) * persp * (0.75 + 0.5 * aSeed.y) * (1.0 + isRing * (1.0 + 3.0 * isDisc)));
  gl_PointSize = bodySize;
  vAlpha = clamp(light, 0.0, 1.0);
}
`;

const FRAG = `
precision mediump float;
varying float vAlpha;
varying vec3 vColor;

void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.25, d) * vAlpha;
  gl_FragColor = vec4(vColor * a, a);
}
`;

const PATTERNS = {
  listening: 'uListen',
  thinking: 'uThink',
  research: 'uGrid',
  review: 'uRows',
  analyse: 'uBars',
  voice: 'uVoice',
  reading: 'uEyes',
  halo: 'uHalo',
  speaking: 'uSpeak',
  error: 'uGlitch',
  asleep: 'uSleep',
  streaming: 'uShed',
} as const;

type PatternState = keyof typeof PATTERNS;

const POSE: Partial<Record<StudioMuseState, { yaw: number; pitch: number; roll: number; follow: number }>> = {
  listening: { yaw: 0, pitch: 0.16, roll: 0, follow: 0.5 },
  thinking: { yaw: 0.34, pitch: -0.16, roll: 0, follow: 0.15 },
  voice: { yaw: 0, pitch: 0.05, roll: 0.12, follow: 0.2 },
  reading: { yaw: 0, pitch: 0.1, roll: 0, follow: 0.45 },
  halo: { yaw: 0, pitch: -0.06, roll: 0, follow: 0.6 },
  error: { yaw: 0, pitch: 0.04, roll: -0.1, follow: 0.3 },
  asleep: { yaw: 0, pitch: 0.34, roll: 0.1, follow: 0 },
  streaming: { yaw: 0.25, pitch: -0.04, roll: 0, follow: 0.3 },
};
const REST = { yaw: 0, pitch: 0, roll: 0, follow: 1 };

const VARIANT_BUDGETS: Record<StudioMuseVariant, { surface: number; eyes: number; rings: number }> = {
  mini: { surface: 14000, eyes: 1200, rings: 6000 },
  card: { surface: 28000, eyes: 1800, rings: 10000 },
  stage: { surface: 40000, eyes: 2400, rings: 12000 },
};

interface PointerState {
  x: number;
  y: number;
  on: boolean;
}

export type StudioMuseMode = 'card' | 'ambient-bg';

interface FigureEngine {
  setState(state: StudioMuseState): void;
  setHaloStyle(index: number): void;
  setPaused(paused: boolean): void;
  syncTints(): void;
  ripple(strength: number): void;
  pulse(): void;
  setFrame(width: number, height: number, cx: number, cy: number, unit: number): void;
  destroy(): void;
}

function compile(gl: WebGLRenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
}

function createMuseEngine(
  canvas: HTMLCanvasElement,
  variant: StudioMuseVariant,
  {
    mode,
    reduced,
    pointer,
    level,
    lastMoveRef,
  }: {
    mode: StudioMuseMode;
    reduced: boolean;
    pointer: { readonly current: PointerState };
    level: { readonly current: number };
    lastMoveRef: { readonly current: number };
  }
): FigureEngine | null {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: true });
  if (!gl) return null;

  const vert = compile(gl, gl.VERTEX_SHADER, VERT);
  const frag = compile(gl, gl.FRAGMENT_SHADER, FRAG);
  const program = gl.createProgram();
  if (!vert || !frag || !program) return null;
  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);

  const { surface, eyes, rings } = VARIANT_BUDGETS[variant];
  const count = surface + eyes + rings;

  const bust = buildBust(surface);
  const eyeShape = buildEyes(eyes);
  const target = { pos: new Float32Array(count * 3), nor: new Float32Array(count * 3) };
  target.pos.set(bust.pos);
  target.pos.set(eyeShape.pos, surface * 3);
  target.nor.set(bust.nor);
  target.nor.set(eyeShape.nor, surface * 3);
  for (let i = surface + eyes; i < count; i++) {
    target.pos[i * 3 + 1] = BUST_LIFT + 0.86;
    target.nor[i * 3 + 1] = 1;
  }

  const kind = new Float32Array(count);
  kind.fill(1, surface, surface + eyes);
  kind.fill(2, surface + eyes, count);

  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const vel = new Float32Array(count * 3);
  const stiff = new Float32Array(count);
  const seed = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    stiff[i] = 14 + Math.random() * 26;
    for (let k = 0; k < 3; k++) seed[i * 3 + k] = Math.random();
  }
  nor.set(target.nor);
  if (reduced) {
    pos.set(target.pos);
  } else {
    for (let i = 0; i < count * 3; i++) pos[i] = (Math.random() - 0.5) * 4.5;
  }

  const attribute = (name: string, data: Float32Array, usage: number, size = 3) => {
    const buffer = gl.createBuffer();
    const location = gl.getAttribLocation(program, name);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
    return buffer;
  };

  const posBuffer = attribute('aPos', pos, gl.DYNAMIC_DRAW);
  attribute('aNor', nor, gl.STATIC_DRAW);
  attribute('aSeed', seed, gl.STATIC_DRAW);
  attribute('aKind', kind, gl.STATIC_DRAW, 1);

  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const uCenter = uniform('uCenter');
  const uScale = uniform('uScale');
  const uSize = uniform('uSize');
  const uTime = uniform('uTime');
  const uBody = uniform('uBody');
  const uHead = uniform('uHead');
  const uRoll = uniform('uRoll');
  const uPointer = uniform('uPointer');
  const uRipple = uniform('uRipple');
  const uLevel = uniform('uLevel');
  const uHaloStyle = uniform('uHaloStyle');
  const uDensity = uniform('uDensity');
  const uBaseTint = uniform('uBaseTint');
  const uGlowTint = uniform('uGlowTint');
  const uErrorTint = uniform('uErrorTint');

  const patternNames = Object.keys(PATTERNS) as PatternState[];
  const patternUniforms = patternNames.map((name) => uniform(PATTERNS[name]));
  const weights = patternNames.map(() => 0);

  const uploadTints = () => {
    const { base, glow, error } = readThemeTints();
    gl.uniform3f(uBaseTint, base[0], base[1], base[2]);
    gl.uniform3f(uGlowTint, glow[0], glow[1], glow[2]);
    gl.uniform3f(uErrorTint, error[0], error[1], error[2]);
  };
  uploadTints();
  gl.uniform1f(uHaloStyle, 2);

  gl.disable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);

  let state: StudioMuseState = 'idle';
  let frame = { width: 0, height: 0, cx: 0, cy: 0, unit: 80 };
  let dpr = 1;
  let time = 0;

  let headYaw = 0;
  let headPitch = 0;
  let headRoll = 0;
  let follow = 1;
  let lookX = 0;
  let lookY = 0;
  let pointerX = 0;
  let pointerY = 0;
  let presence = 0;
  let rippleAge = 100;
  let rippleStrength = 0;
  let loud = 0;

  const step = (dt: number) => {
    const damp = Math.exp(-dt * 7);
    const tp = target.pos;
    for (let i = 0; i < count; i++) {
      const k = stiff[i] * dt;
      for (let j = i * 3, end = j + 3; j < end; j++) {
        const v = (vel[j] + (tp[j] - pos[j]) * k) * damp;
        vel[j] = v;
        pos[j] += v * dt;
      }
    }

    const ease = Math.min(1, dt * 2.6);
    patternNames.forEach((name, i) => {
      weights[i] += ((state === name ? 1 : 0) - weights[i]) * ease;
    });
    const pose = POSE[state] ?? REST;
    headYaw += (pose.yaw - headYaw) * ease;
    headPitch += (pose.pitch - headPitch) * ease;
    headRoll += (pose.roll - headRoll) * ease;
    follow += (pose.follow - follow) * ease;

    const heard = state === 'voice' ? clamp(level.current, 0, 1) : 0;
    loud += (heard - loud) * Math.min(1, dt * (heard > loud ? 20 : 6));

    const { x, y, on } = pointer.current;
    const rect = canvas.getBoundingClientRect();
    const ux = (x - rect.left - frame.cx) / frame.unit;
    const uy = -(y - rect.top - frame.cy) / frame.unit;
    presence += ((on ? 1 : 0) - presence) * Math.min(1, dt * 5);
    if (on) {
      const quick = Math.min(1, dt * 12);
      pointerX += (ux - pointerX) * quick;
      pointerY += (uy - pointerY) * quick;
    }
    const lazy = Math.min(1, dt * 3);
    if (mode === 'ambient-bg') {
      lookX += ((on ? clamp(ux / 4.2, -0.55, 0.55) : 0) - lookX) * lazy;
      lookY += ((on ? clamp(-uy / 3.8, -0.45, 0.45) : 0) - lookY) * lazy;
    } else {
      lookX += ((on ? clamp(ux / 3.5, -1, 1) : 0) - lookX) * lazy;
      lookY += ((on ? clamp(-uy / 3, -1, 1) : 0) - lookY) * lazy;
    }

    rippleAge += dt;
  };

  const draw = () => {
    if (!frame.width) return;
    gl.clear(gl.COLOR_BUFFER_BIT);
    const { width, height, cx, cy, unit } = frame;
    gl.uniform2f(uCenter, (cx / width) * 2 - 1, 1 - (cy / height) * 2);
    gl.uniform2f(uScale, (unit * 2) / width, (unit * 2) / height);
    gl.uniform1f(uSize, Math.max(1.0, unit * (variant === 'mini' ? 0.015 : 0.0085)) * dpr);
    gl.uniform1f(uDensity, clamp((unit / 120) ** 0.72, 0.28, 1));
    gl.uniform1f(uTime, time);
    gl.uniform2f(uHead, headYaw + lookX * 0.5 * follow, headPitch + lookY * 0.24 * follow);
    gl.uniform2f(uBody, lookX * 0.12 * follow + Math.sin(time * 0.4) * 0.05, lookY * 0.05 * follow + Math.sin(time * 0.31) * 0.02);
    gl.uniform1f(uRoll, headRoll);
    gl.uniform1f(uLevel, loud);
    gl.uniform3f(uPointer, pointerX, pointerY, presence);
    gl.uniform2f(uRipple, rippleAge, rippleStrength);
    patternUniforms.forEach((location, i) => gl.uniform1f(location, weights[i]));
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, pos);
    gl.drawArrays(gl.POINTS, 0, count);
  };

  let raf = 0;
  let last = 0;
  let lastDraw = 0;
  let paused = false;
  let inView = false;

  const canRun = () => !reduced && !paused && inView && document.visibilityState === 'visible';

  const tick = (now: number) => {
    if (!canRun()) {
      raf = 0;
      return;
    }
    const isCalmIdle =
      mode === 'ambient-bg' &&
      state === 'idle' &&
      rippleAge > 2.5 &&
      now - lastMoveRef.current > 2000;
    if (isCalmIdle && now - lastDraw < 33) {
      raf = requestAnimationFrame(tick);
      return;
    }
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
    last = now;
    lastDraw = now;
    time += dt;
    step(dt);
    draw();
    raf = requestAnimationFrame(tick);
  };
  const start = () => {
    if (raf || !canRun()) return;
    last = performance.now();
    raf = requestAnimationFrame(tick);
  };
  const stop = () => {
    cancelAnimationFrame(raf);
    raf = 0;
  };
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') stop();
    else start();
  };
  document.addEventListener('visibilitychange', onVisibility);
  const watcher = new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    if (inView) start();
    else stop();
  });
  watcher.observe(canvas);

  return {
    setState(next) {
      state = next;
      if (!reduced) return;
      patternNames.forEach((name, i) => (weights[i] = next === name ? 1 : 0));
      const pose = POSE[next] ?? REST;
      headYaw = pose.yaw;
      headPitch = pose.pitch;
      headRoll = pose.roll;
      draw();
    },
    setHaloStyle(index) {
      gl.uniform1f(uHaloStyle, index);
      if (reduced) draw();
    },
    setPaused(next) {
      paused = next;
      if (paused) stop();
      else start();
    },
    syncTints() {
      uploadTints();
      if (reduced) draw();
    },
    ripple(strength) {
      if (reduced) return;
      rippleAge = 0;
      rippleStrength = strength;
    },
    pulse() {
      if (reduced) return;
      const tn = target.nor;
      for (let i = 0; i < count; i++) {
        const kick = 0.45 + Math.random() * 1.05;
        for (let j = i * 3, end = j + 3; j < end; j++) vel[j] += tn[j] * kick;
      }
    },
    setFrame(width, height, cx, cy, unit) {
      dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      const w = Math.max(1, Math.round(width * dpr));
      const h = Math.max(1, Math.round(height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
      frame = { width, height, cx, cy, unit };
      if (reduced) draw();
    },
    destroy() {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
      watcher.disconnect();
      const loseExt = gl.getExtension('WEBGL_lose_context');
      if (loseExt) loseExt.loseContext();
    },
  };
}

/* ───────────────────────────── React Component ───────────────────────────── */

const REDUCED_QUERY = '(prefers-reduced-motion: reduce)';

function subscribeReduced(onChange: () => void) {
  const query = window.matchMedia(REDUCED_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

function useReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReduced,
    () => window.matchMedia(REDUCED_QUERY).matches,
    () => false
  );
}

const DEFAULT_STATE_LABELS: Record<StudioMuseState, string> = {
  idle: 'READY • STUDIO',
  listening: 'LISTENING',
  thinking: 'THINKING',
  research: 'RESEARCH',
  review: 'REVIEW',
  analyse: 'ANALYSE',
  voice: 'VOICE • LIVE',
  reading: 'READING • SCRIPT',
  halo: 'MILESTONE • DONE',
  speaking: 'SPEAKING',
  error: 'ALERT • CHECK',
  asleep: 'ASLEEP • OFFLINE',
  streaming: 'STREAMING',
};

const UNITS_PER_SLOT = 2.25;

export interface StudioParticleMuseProps {
  state?: StudioMuseState;
  variant?: StudioMuseVariant;
  mode?: StudioMuseMode;
  paused?: boolean;
  zenMode?: boolean;
  haloStyle?: 0 | 1 | 2 | 3;
  level?: number;
  pulseSeq?: number;
  rippleEvent?: { seq: number; strength: number };
  followCursor?: boolean;
  label?: string;
  showTelemetry?: boolean;
  className?: string;
}

export const StudioParticleMuse: React.FC<StudioParticleMuseProps> = ({
  state = 'idle',
  variant = 'card',
  mode = 'card',
  paused = false,
  zenMode = false,
  haloStyle = 2,
  level,
  pulseSeq = 0,
  rippleEvent,
  followCursor = true,
  label,
  showTelemetry = true,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<FigureEngine | null>(null);
  const pointerRef = useRef<PointerState>({ x: 0, y: 0, on: false });
  const lastMoveRef = useRef<number>(0);
  const loudnessRef = useRef(0);
  const reduced = useReducedMotion();
  const [isLightTheme, setIsLightTheme] = useState<boolean>(() =>
    typeof document !== 'undefined'
      ? document.documentElement.classList.contains('light') ||
        document.documentElement.getAttribute('data-palette') === 'archival-paper'
      : false
  );

  useEffect(() => {
    const el = canvasRef.current;
    const home = slotRef.current;
    if (!el || !home) return;
    const figure = createMuseEngine(el, variant, {
      mode,
      reduced,
      pointer: pointerRef,
      level: loudnessRef,
      lastMoveRef,
    });
    if (!figure) return;
    engineRef.current = figure;
    figure.setPaused(paused);

    const measure = () => {
      const c = el.getBoundingClientRect();
      const s = home.getBoundingClientRect();
      if (!c.width || !c.height) return;
      figure.setFrame(
        c.width,
        c.height,
        s.left - c.left + s.width / 2,
        s.top - c.top + s.height / 2,
        s.height / UNITS_PER_SLOT
      );
    };

    const resizeObs = new ResizeObserver(measure);
    resizeObs.observe(el);
    resizeObs.observe(home);
    measure();

    // Live theme-tint sync whenever palette or color mode changes on <html>
    const syncThemeMode = () => {
      figure.syncTints();
      setIsLightTheme(
        document.documentElement.classList.contains('light') ||
          document.documentElement.getAttribute('data-palette') === 'archival-paper'
      );
    };
    const themeObs = new MutationObserver(syncThemeMode);
    themeObs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-palette', 'class', 'data-glass-mode'],
    });
    syncThemeMode();

    return () => {
      themeObs.disconnect();
      resizeObs.disconnect();
      figure.destroy();
      engineRef.current = null;
    };
  }, [variant, mode, reduced]);

  useEffect(() => {
    engineRef.current?.setPaused(paused);
  }, [paused]);

  useEffect(() => {
    engineRef.current?.setState(state);
  }, [state, reduced]);

  useEffect(() => {
    engineRef.current?.setHaloStyle(haloStyle);
  }, [haloStyle]);

  useEffect(() => {
    if (pulseSeq > 0) engineRef.current?.pulse();
  }, [pulseSeq]);

  useEffect(() => {
    if (rippleEvent && rippleEvent.seq > 0) {
      engineRef.current?.ripple(rippleEvent.strength || 0.85);
    }
  }, [rippleEvent?.seq]);

  useEffect(() => {
    if (state !== 'voice') {
      loudnessRef.current = 0;
      return;
    }
    if (level !== undefined) {
      loudnessRef.current = level;
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = (now - start) / 1000;
      const phrase = Math.max(0, Math.sin(t * 1.3)) ** 0.4;
      const syllable = 0.5 + 0.5 * Math.sin(t * 17 + Math.sin(t * 5.3) * 2);
      loudnessRef.current = 0.12 + 0.55 * phrase * syllable;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [state, level]);

  const resting = followCursor && state === 'idle';
  useEffect(() => {
    if (!resting) pointerRef.current = { ...pointerRef.current, on: false };
  }, [resting]);

  useEffect(() => {
    if (mode !== 'ambient-bg') return;
    const onWinPointerMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      lastMoveRef.current = performance.now();
      pointerRef.current = { x: event.clientX, y: event.clientY, on: resting };
    };
    const onWinPointerLeave = () => {
      pointerRef.current = { ...pointerRef.current, on: false };
    };
    window.addEventListener('pointermove', onWinPointerMove, { passive: true });
    document.addEventListener('pointerleave', onWinPointerLeave);
    return () => {
      window.removeEventListener('pointermove', onWinPointerMove);
      document.removeEventListener('pointerleave', onWinPointerLeave);
    };
  }, [mode, resting]);

  if (mode === 'ambient-bg') {
    const ambientOpacity = zenMode ? 0.08 : isLightTheme ? 0.2 : 0.3;
    return (
      <div
        className={`relative h-full w-full pointer-events-none select-none overflow-hidden ${className}`}
        style={{
          opacity: ambientOpacity,
          transition: 'opacity 500ms ease',
          maskImage: 'radial-gradient(ellipse 68% 68% at 50% 50%, #000 42%, transparent 100%)',
          WebkitMaskImage: 'radial-gradient(ellipse 68% 68% at 50% 50%, #000 42%, transparent 100%)',
        }}
        data-testid="studio-particle-muse-ambient-bg"
        data-muse-state={state}
        aria-hidden="true"
      >
        <canvas ref={canvasRef} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" />
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div ref={slotRef} className="h-[78vh] max-h-[680px] w-full" />
        </div>
      </div>
    );
  }

  const telemetryText = label || DEFAULT_STATE_LABELS[state];
  const dotColor =
    state === 'error'
      ? 'bg-[var(--status-danger)]'
      : state === 'asleep'
        ? 'bg-[var(--text-muted)]'
        : state === 'halo' || state === 'streaming'
          ? 'bg-[var(--status-success)]'
          : 'bg-[var(--mandali-gold)]';

  return (
    <div
      className={`relative overflow-hidden rounded-[16px] border border-[var(--lg-border)] bg-[#08090C] select-none ${
        variant === 'mini'
          ? 'h-[116px] w-full'
          : variant === 'stage'
            ? 'h-[210px] w-full'
            : 'h-[180px] w-full'
      } ${className}`}
      onPointerMove={(event) => {
        if (event.pointerType === 'touch') return;
        pointerRef.current = { x: event.clientX, y: event.clientY, on: resting };
      }}
      onPointerLeave={() => {
        pointerRef.current = { ...pointerRef.current, on: false };
      }}
      data-testid={`studio-particle-muse-${variant}`}
      data-muse-state={state}
    >
      {/* Subtle radial cinema depth backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 42%, rgba(216,176,100,0.08) 0%, transparent 62%), radial-gradient(circle at 50% 100%, rgba(166,28,36,0.09) 0%, transparent 55%)',
        }}
      />

      {/* 35mm Viewfinder Corner Reticle Ticks */}
      <span aria-hidden="true" className="pointer-events-none absolute top-2 left-2 w-2.5 h-2.5 border-t border-l border-white/25" />
      <span aria-hidden="true" className="pointer-events-none absolute top-2 right-2 w-2.5 h-2.5 border-t border-r border-white/25" />
      <span aria-hidden="true" className="pointer-events-none absolute bottom-2 left-2 w-2.5 h-2.5 border-b border-l border-white/25" />
      <span aria-hidden="true" className="pointer-events-none absolute bottom-2 right-2 w-2.5 h-2.5 border-b border-r border-white/25" />

      {/* Plain WebGL Particle Canvas */}
      <canvas ref={canvasRef} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" />
      <div className="pointer-events-none absolute inset-0 grid place-items-center">
        <div ref={slotRef} className={variant === 'mini' ? 'h-[90%] w-full' : 'h-[86%] w-full'} />
      </div>

      {/* Tiny Cinema State Telemetry Pill */}
      {showTelemetry && (
        <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-black/68 border border-white/12 backdrop-blur-sm text-[9px] font-mono-time tracking-[0.12em] uppercase text-[#F4EFE6]/90 whitespace-nowrap">
          <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} aria-hidden="true" />
          <span>{telemetryText}</span>
        </div>
      )}
    </div>
  );
};
