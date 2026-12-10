// Illustrated Spy-Agent bust with 60fps spring-physics rage escalation:
// Stage 0 (Chill): Cool secret agent wearing glossy tactical shades, cocky smirk, calm sway.
// Stage 1 (Vexed): Shades slide halfway down his nose to reveal an annoyed twitching glare + cheek flush + vein.
// Stage 2 (Furious): Shades blast off, crimson heat rises, blazing wide eyes, roaring clenched jaw, bristling hair, steam & embers.

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function lerpRgb(c1: [number, number, number], c2: [number, number, number], t: number): string {
  return `rgb(${Math.round(lerp(c1[0], c2[0], t))},${Math.round(lerp(c1[1], c2[1], t))},${Math.round(lerp(c1[2], c2[2], t))})`;
}

const SKIN_0: [number, number, number] = [235, 206, 178]; // natural warm studio skin
const SKIN_1: [number, number, number] = [242, 178, 138]; // warm annoyed flush
const SKIN_2: [number, number, number] = [236, 92, 54]; // heated furious crimson-orange

const SKIN_HI_0: [number, number, number] = [249, 229, 208];
const SKIN_HI_1: [number, number, number] = [252, 205, 168];
const SKIN_HI_2: [number, number, number] = [255, 138, 86];

const BG_0: [number, number, number] = [34, 37, 45]; // cool spy-base slate medallion
const BG_1: [number, number, number] = [56, 38, 34]; // warm tense dusk
const BG_2: [number, number, number] = [110, 28, 22]; // heated crimson alert

export class RageFace {
  readonly el: SVGSVGElement;

  private bgCircle: SVGCircleElement;
  private auraRing: SVGCircleElement;
  private agentGroup: SVGGElement;
  private headGroup: SVGGElement;
  private skinStopHi: SVGStopElement;
  private skinStopLo: SVGStopElement;
  private cheekL: SVGEllipseElement;
  private cheekR: SVGEllipseElement;
  private eyeL: SVGGElement;
  private eyeR: SVGGElement;
  private pupilL: SVGCircleElement;
  private pupilR: SVGCircleElement;
  private lidL: SVGRectElement;
  private lidR: SVGRectElement;
  private browL: SVGPathElement;
  private browR: SVGPathElement;
  private shadesGroup: SVGGElement;
  private shadeGlint: SVGPathElement;
  private mouthLine: SVGPathElement;
  private teethGroup: SVGGElement;
  private hairTuft: SVGPathElement;
  private vein: SVGGElement;
  private steamL: SVGGElement;
  private steamR: SVGGElement;
  private embers: SVGGElement;

  private target = 0;
  private val = 0;
  private vel = 0;
  private turn = 0;
  private turnVel = 0;
  private squash = 0;
  private squashVel = 0;
  private nextBlinkAt = performance.now() + 2000;
  private blinkUntil = 0;

  constructor(initialLevel = 0) {
    this.target = initialLevel;
    this.val = initialLevel;

    const wrap = document.createElement('div');
    wrap.innerHTML = `
      <svg class="rage-face" viewBox="0 0 180 132" width="180" height="132" fill="none" aria-hidden="true">
        <defs>
          <clipPath id="rf-badge-clip"><circle cx="90" cy="68" r="54"/></clipPath>
          <clipPath id="rf-eye-l"><ellipse cx="74" cy="64" rx="7.2" ry="6.4"/></clipPath>
          <clipPath id="rf-eye-r"><ellipse cx="106" cy="64" rx="7.2" ry="6.4"/></clipPath>
          <radialGradient id="rf-skin-grad" cx="42%" cy="34%" r="65%">
            <stop class="rf-skin-hi" offset="0%" stop-color="#f9e5d0"/>
            <stop class="rf-skin-lo" offset="100%" stop-color="#ebceb2"/>
          </radialGradient>
          <linearGradient id="rf-hair-grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#343844"/>
            <stop offset="55%" stop-color="#1b1d24"/>
            <stop offset="100%" stop-color="#101217"/>
          </linearGradient>
          <linearGradient id="rf-suit-grad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#272b35"/>
            <stop offset="100%" stop-color="#15171d"/>
          </linearGradient>
          <linearGradient id="rf-lens-grad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#292e3b"/>
            <stop offset="100%" stop-color="#0d0f14"/>
          </linearGradient>
        </defs>

        <!-- Outer spy medallion frame + heat pulse ring -->
        <circle class="rf-aura" cx="90" cy="68" r="57" stroke="#ef5323" stroke-width="2.5" opacity="0"/>
        <circle class="rf-bg" cx="90" cy="68" r="54" fill="#22252d" stroke="#17181c" stroke-width="3"/>

        <!-- Subtle crosshair reticle etched in medallion background -->
        <g stroke="rgba(255,255,255,0.06)" stroke-width="1.2" clip-path="url(#rf-badge-clip)">
          <circle cx="90" cy="68" r="36"/>
          <path d="M90 14 V122 M36 68 H144"/>
        </g>

        <!-- Rising heat embers inside medallion at high rage -->
        <g class="rf-embers" clip-path="url(#rf-badge-clip)" opacity="0">
          <circle cx="52" cy="94" r="2.4" fill="#ffd166"/>
          <circle cx="128" cy="88" r="2.1" fill="#ff9f43"/>
          <circle cx="64" cy="42" r="1.9" fill="#ffd166"/>
          <circle cx="122" cy="46" r="2.5" fill="#ef5323"/>
          <circle cx="46" cy="64" r="1.8" fill="#ff9f43"/>
          <circle cx="136" cy="66" r="2" fill="#ffd166"/>
        </g>

        <!-- Clipped spy-agent bust -->
        <g clip-path="url(#rf-badge-clip)">
          <g class="rf-agent">
            <!-- Tailored dark spy suit shoulders, crisp white collar & range-orange tie -->
            <path d="M40 128 C44 102 64 94 90 94 C116 94 136 102 140 128 Z" fill="url(#rf-suit-grad)" stroke="#17181c" stroke-width="2.5"/>
            <!-- White shirt V -->
            <polygon points="78,94 90,119 102,94" fill="#f7f7f4"/>
            <!-- Suit lapels -->
            <polygon points="78,94 67,104 75,110 70,126 89,122" fill="#1d2028" stroke="#17181c" stroke-width="1.6" stroke-linejoin="round"/>
            <polygon points="102,94 113,104 105,110 110,126 91,122" fill="#1d2028" stroke="#17181c" stroke-width="1.6" stroke-linejoin="round"/>
            <!-- Tactical range-orange tie -->
            <polygon points="86,98 94,98 92,104 88,104" fill="#ef5323" stroke="#17181c" stroke-width="1.2"/>
            <polygon points="88,104 92,104 94.5,123 90,127 85.5,123" fill="#ef5323" stroke="#17181c" stroke-width="1.2"/>

            <!-- Coiled spy earpiece wire curving down to collar -->
            <path d="M120 74 Q124 85 117 95 Q113 101 116 108" stroke="#17181c" stroke-width="2" stroke-dasharray="2.5 1.8" stroke-linecap="round"/>

            <!-- Neck with crisp cast shadow -->
            <path d="M80 86 H100 V98 Q90 103 80 98 Z" fill="url(#rf-skin-grad)" stroke="#17181c" stroke-width="2.2"/>
            <path d="M81 88 Q90 95 99 88 V93 Q90 98 81 93 Z" fill="rgba(23,24,28,0.22)"/>

            <!-- Animated head group -->
            <g class="rf-head-group">
              <!-- Ears + metallic spy earpiece on right ear -->
              <ellipse cx="57" cy="65" rx="5.5" ry="7.5" fill="url(#rf-skin-grad)" stroke="#17181c" stroke-width="2.2"/>
              <ellipse cx="123" cy="65" rx="5.5" ry="7.5" fill="url(#rf-skin-grad)" stroke="#17181c" stroke-width="2.2"/>
              <rect x="120" y="62" width="5.5" height="9" rx="2.2" fill="#2d323e" stroke="#17181c" stroke-width="1.5"/>
              <circle cx="122.8" cy="65" r="1.2" fill="#ef5323"/>

              <!-- Sculpted jawline / head contour -->
              <path d="M60 56 C60 36 73 29 90 29 C107 29 120 36 120 56 C120 75 111 89 90 91 C69 89 60 75 60 56 Z"
                    fill="url(#rf-skin-grad)" stroke="#17181c" stroke-width="2.6"/>

              <!-- Warm cheek flush ovals -->
              <ellipse class="rf-cheek-l" cx="69" cy="72" rx="7.5" ry="4" fill="#ef5323" opacity="0"/>
              <ellipse class="rf-cheek-r" cx="111" cy="72" rx="7.5" ry="4" fill="#ef5323" opacity="0"/>

              <!-- Stylized nose bridge & shadow -->
              <path d="M88 64 L87 70 Q90 72 93 70" stroke="rgba(23,24,28,0.42)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>

              <!-- Sharp swept-back spy pompadour hair + animated bristling front lock -->
              <path d="M58 55 C56 36 68 22 92 22 C112 22 123 32 122 54 C118 44 114 39 106 37 C94 35 76 38 64 44 C61 46 60 50 58 55 Z"
                    fill="url(#rf-hair-grad)" stroke="#17181c" stroke-width="2.4" stroke-linejoin="round"/>
              <!-- Crisp hair cel highlight -->
              <path d="M72 30 Q90 25 107 30" stroke="rgba(255,255,255,0.22)" stroke-width="2.4" stroke-linecap="round"/>
              <!-- Animated loose lock that bristles upward at rage -->
              <path class="rf-hair-tuft" d="M84 23 Q91 15 100 22" stroke="#1b1d24" stroke-width="3.2" stroke-linecap="round"/>

              <!-- Forehead anger vein -->
              <g class="rf-vein" stroke="#ef5323" stroke-width="2.2" stroke-linecap="round" opacity="0">
                <path d="M104 42 Q107 45 104 48"/>
                <path d="M112 42 Q109 45 112 48"/>
                <path d="M105 39 Q108 42 111 39"/>
                <path d="M105 51 Q108 48 111 51"/>
              </g>

              <!-- Expressive eyes (revealed as shades slide down & blast off!) -->
              <g class="rf-eye-l">
                <ellipse cx="74" cy="64" rx="7.2" ry="6.4" fill="#ffffff" stroke="#17181c" stroke-width="2.2"/>
                <circle class="rf-pupil-l" cx="74" cy="64" r="3.1" fill="#17181c"/>
                <circle cx="75.7" cy="62" r="1.1" fill="#ffffff"/>
                <rect class="rf-lid-l" x="65" y="56" width="18" height="0" fill="#ebceb2" clip-path="url(#rf-eye-l)"/>
                <ellipse cx="74" cy="64" rx="7.2" ry="6.4" fill="none" stroke="#17181c" stroke-width="2.2"/>
              </g>
              <g class="rf-eye-r">
                <ellipse cx="106" cy="64" rx="7.2" ry="6.4" fill="#ffffff" stroke="#17181c" stroke-width="2.2"/>
                <circle class="rf-pupil-r" cx="106" cy="64" r="3.1" fill="#17181c"/>
                <circle cx="107.7" cy="62" r="1.1" fill="#ffffff"/>
                <rect class="rf-lid-r" x="97" y="56" width="18" height="0" fill="#ebceb2" clip-path="url(#rf-eye-r)"/>
                <ellipse cx="106" cy="64" rx="7.2" ry="6.4" fill="none" stroke="#17181c" stroke-width="2.2"/>
              </g>

              <!-- Expressive eyebrows -->
              <path class="rf-brow-l" d="M64 53 Q74 50 82 54" stroke="#17181c" stroke-width="3.6" stroke-linecap="round"/>
              <path class="rf-brow-r" d="M98 54 Q106 50 116 53" stroke="#17181c" stroke-width="3.6" stroke-linecap="round"/>

              <!-- Iconic Tactical Spy Sunglasses (perched coolly -> slide down nose -> blast off!) -->
              <g class="rf-shades">
                <!-- Temple arms -->
                <path d="M58 60 L64 60 M116 60 L122 60" stroke="#14161c" stroke-width="2.8" stroke-linecap="round"/>
                <!-- Left & right dark lenses -->
                <path d="M63 58 H85 L83 68 Q74 71 65 68 Z" fill="url(#rf-lens-grad)" stroke="#14161c" stroke-width="2.2" stroke-linejoin="round"/>
                <path d="M95 58 H117 L115 68 Q106 71 97 68 Z" fill="url(#rf-lens-grad)" stroke="#14161c" stroke-width="2.2" stroke-linejoin="round"/>
                <!-- Bridge -->
                <path d="M85 60 Q90 58 95 60" stroke="#14161c" stroke-width="2.5" stroke-linecap="round"/>
                <!-- Sliding glossy lens reflection -->
                <path class="rf-glint" d="M68 60 L73 60 L69 67 L66 67 Z M100 60 L105 60 L101 67 L98 67 Z" fill="rgba(255,255,255,0.34)"/>
              </g>

              <!-- Mouth: cocky smirk -> annoyed scowl -> roaring clenched teeth -->
              <g class="rf-teeth" opacity="0">
                <rect x="73" y="75" width="34" height="12" rx="5" fill="#ffffff" stroke="#17181c" stroke-width="2.4"/>
                <path d="M73 81 H107 M81.5 75 V87 M90 75 V87 M98.5 75 V87" stroke="#17181c" stroke-width="1.8"/>
              </g>
              <path class="rf-mouth-line" d="M79 79 Q91 84 102 76" stroke="#17181c" stroke-width="2.8" stroke-linecap="round"/>
            </g>
          </g>
        </g>

        <!-- Clean crisp medallion rim on top of bust clip -->
        <circle cx="90" cy="68" r="54" stroke="#17181c" stroke-width="3" fill="none"/>

        <!-- Billowing cartoon-spy steam puffs erupting outside the medallion at max rage -->
        <g class="rf-steam-l" stroke="#17181c" stroke-width="2.2" stroke-linecap="round" opacity="0">
          <circle cx="29" cy="64" r="7.5" fill="#f7f7f4"/>
          <circle cx="19" cy="54" r="5.5" fill="#f7f7f4"/>
          <circle cx="12" cy="44" r="3.4" fill="#f7f7f4"/>
        </g>
        <g class="rf-steam-r" stroke="#17181c" stroke-width="2.2" stroke-linecap="round" opacity="0">
          <circle cx="151" cy="64" r="7.5" fill="#f7f7f4"/>
          <circle cx="161" cy="54" r="5.5" fill="#f7f7f4"/>
          <circle cx="168" cy="44" r="3.4" fill="#f7f7f4"/>
        </g>
      </svg>`;

    this.el = wrap.firstElementChild as SVGSVGElement;
    this.bgCircle = this.el.querySelector('.rf-bg') as SVGCircleElement;
    this.auraRing = this.el.querySelector('.rf-aura') as SVGCircleElement;
    this.agentGroup = this.el.querySelector('.rf-agent') as SVGGElement;
    this.headGroup = this.el.querySelector('.rf-head-group') as SVGGElement;
    this.skinStopHi = this.el.querySelector('.rf-skin-hi') as SVGStopElement;
    this.skinStopLo = this.el.querySelector('.rf-skin-lo') as SVGStopElement;
    this.cheekL = this.el.querySelector('.rf-cheek-l') as SVGEllipseElement;
    this.cheekR = this.el.querySelector('.rf-cheek-r') as SVGEllipseElement;
    this.eyeL = this.el.querySelector('.rf-eye-l') as SVGGElement;
    this.eyeR = this.el.querySelector('.rf-eye-r') as SVGGElement;
    this.pupilL = this.el.querySelector('.rf-pupil-l') as SVGCircleElement;
    this.pupilR = this.el.querySelector('.rf-pupil-r') as SVGCircleElement;
    this.lidL = this.el.querySelector('.rf-lid-l') as SVGRectElement;
    this.lidR = this.el.querySelector('.rf-lid-r') as SVGRectElement;
    this.browL = this.el.querySelector('.rf-brow-l') as SVGPathElement;
    this.browR = this.el.querySelector('.rf-brow-r') as SVGPathElement;
    this.shadesGroup = this.el.querySelector('.rf-shades') as SVGGElement;
    this.shadeGlint = this.el.querySelector('.rf-glint') as SVGPathElement;
    this.mouthLine = this.el.querySelector('.rf-mouth-line') as SVGPathElement;
    this.teethGroup = this.el.querySelector('.rf-teeth') as SVGGElement;
    this.hairTuft = this.el.querySelector('.rf-hair-tuft') as SVGPathElement;
    this.vein = this.el.querySelector('.rf-vein') as SVGGElement;
    this.steamL = this.el.querySelector('.rf-steam-l') as SVGGElement;
    this.steamR = this.el.querySelector('.rf-steam-r') as SVGGElement;
    this.embers = this.el.querySelector('.rf-embers') as SVGGElement;

    this.applyFrame(performance.now());
  }

  /** Set target rage stage (0..2) with directional rotational impulse (-1 left, +1 right). */
  setTarget(level: number, dir = 0): void {
    this.target = clamp(level, 0, 2);
    if (dir !== 0) {
      this.turnVel += dir * 92;
      this.squashVel += 1.85;
    }
  }

  update(dt: number, now: number): void {
    const step = Math.min(0.05, dt);
    this.vel += ((this.target - this.val) * 105 - this.vel * 13.5) * step;
    this.val += this.vel * step;

    this.turnVel += (-this.turn * 145 - this.turnVel * 12.5) * step;
    this.turn += this.turnVel * step;

    this.squashVel += (-this.squash * 165 - this.squashVel * 13.5) * step;
    this.squash += this.squashVel * step;

    if (now >= this.nextBlinkAt) {
      if (this.val < 1.6) this.blinkUntil = now + 125;
      this.nextBlinkAt = now + 2200 + Math.random() * 2400;
    }

    this.applyFrame(now);
  }

  private applyFrame(now: number): void {
    const v = clamp(this.val, -0.15, 2.15);
    const v01 = clamp(v, 0, 1);
    const v12 = clamp(v - 1, 0, 1);
    const sec = now * 0.001;

    // 1. Medallion backdrop & heated outer aura
    const bgCol = v <= 1 ? lerpRgb(BG_0, BG_1, v01) : lerpRgb(BG_1, BG_2, v12);
    this.bgCircle.setAttribute('fill', bgCol);
    const auraOp = v12 > 0.1 ? (0.45 + 0.45 * Math.sin(sec * 12)) * v12 : 0;
    this.auraRing.setAttribute('opacity', auraOp.toFixed(3));
    this.auraRing.setAttribute('r', (56.5 + Math.sin(sec * 12) * 1.4 * v12).toFixed(2));

    // 2. Smooth 3D-shaded skin gradient warming from cool studio -> flushed -> heated crimson
    const skinHi = v <= 1 ? lerpRgb(SKIN_HI_0, SKIN_HI_1, v01) : lerpRgb(SKIN_HI_1, SKIN_HI_2, v12);
    const skinLo = v <= 1 ? lerpRgb(SKIN_0, SKIN_1, v01) : lerpRgb(SKIN_1, SKIN_2, v12);
    this.skinStopHi.setAttribute('stop-color', skinHi);
    this.skinStopLo.setAttribute('stop-color', skinLo);
    this.lidL.setAttribute('fill', skinLo);
    this.lidR.setAttribute('fill', skinLo);

    const cheekOp = v01 * 0.28 * (1 - v12 * 0.55);
    this.cheekL.setAttribute('opacity', cheekOp.toFixed(3));
    this.cheekR.setAttribute('opacity', cheekOp.toFixed(3));

    // 3. Bust breathing + head directional spin-turn, squash-and-stretch & rage tremor
    const breathY = Math.sin(sec * 2.2) * (1.3 * (1 - v12 * 0.4));
    const tremorX = v12 > 0.15 ? Math.sin(sec * 60) * 2.3 * v12 : 0;
    const tremorY = v12 > 0.15 ? Math.cos(sec * 74) * 1.7 * v12 : 0;
    this.agentGroup.setAttribute('transform', `translate(${(tremorX * 0.45).toFixed(2)} ${(breathY + tremorY * 0.4).toFixed(2)})`);

    const idleTilt = Math.sin(sec * 1.4) * (2.4 * (1 - v01 * 0.65));
    const headRot = clamp(this.turn * 0.85 + idleTilt, -20, 20);
    const sx = 1 + clamp(this.squash * 0.065, -0.09, 0.11);
    const sy = 1 - clamp(this.squash * 0.055, -0.08, 0.09);
    const headShiftX = clamp(this.turn * 0.4, -9, 9) + tremorX * 0.65;
    this.headGroup.setAttribute(
      'transform',
      `translate(${(90 + headShiftX).toFixed(2)} ${(64 + tremorY * 0.6).toFixed(2)}) rotate(${headRot.toFixed(2)}) scale(${sx.toFixed(3)} ${sy.toFixed(3)}) translate(-90 -64)`,
    );

    // 4. Iconic Spy Sunglasses animation:
    //    Stage 0 -> perched cleanly over eyes with sliding glossy glint
    //    Stage 1 -> slide down nose (+8.5px, slight cocked tilt) revealing angry glaring eyes above the rim!
    //    Stage 2 -> blast upward & spin away out of the frame!
    const shadeDropY = v01 * 8.5 - v12 * v12 * 64;
    const shadeFlyX = v12 * v12 * 26;
    const shadeRot = -v01 * 2.5 + v12 * v12 * 38;
    const shadeOp = clamp(1 - Math.max(0, v12 - 0.35) / 0.5, 0, 1);
    this.shadesGroup.setAttribute(
      'transform',
      `translate(${shadeFlyX.toFixed(2)} ${shadeDropY.toFixed(2)}) rotate(${shadeRot.toFixed(2)} 90 63)`,
    );
    this.shadesGroup.setAttribute('opacity', shadeOp.toFixed(3));
    // Sliding specular sheen across lenses at stage 0..1
    const glintSlide = Math.sin(sec * 1.8) * 3.2;
    this.shadeGlint.setAttribute('transform', `translate(${glintSlide.toFixed(2)} 0)`);

    // 5. Eyes & pupils: hidden under shades at 0 -> glaring & twitching over shades at 1 -> wide unhinged pinpoint stare at 2
    const blinking = now < this.blinkUntil;
    const glanceX = v < 1.5 ? Math.sin(sec * 1.6) * 1.2 : Math.sin(sec * 35) * 0.9 * v12;
    const glanceY = v < 1.5 ? -0.8 * v01 : Math.cos(sec * 31) * 0.7 * v12;
    const pupilR = lerp(3.0, 2.5, v01) - v12 * 0.85;
    this.pupilL.setAttribute('cx', (74 + glanceX).toFixed(2));
    this.pupilL.setAttribute('cy', (64 + glanceY).toFixed(2));
    this.pupilL.setAttribute('r', Math.max(1.5, pupilR).toFixed(2));
    this.pupilR.setAttribute('cx', (106 + glanceX).toFixed(2));
    this.pupilR.setAttribute('cy', (64 + glanceY).toFixed(2));
    this.pupilR.setAttribute('r', Math.max(1.5, pupilR).toFixed(2));

    const twitch = v01 > 0.5 && v12 < 0.5 && Math.sin(sec * 10) > 0.82 ? 2.5 : 0;
    const squintH = v01 * (1 - v12) * 4.8;
    this.lidL.setAttribute('height', (blinking ? 16 : squintH).toFixed(2));
    this.lidR.setAttribute('height', (blinking ? 16 : squintH + twitch).toFixed(2));

    const eyeScale = 1 + v12 * 0.14;
    this.eyeL.setAttribute('transform', `translate(74 64) scale(${eyeScale.toFixed(3)}) translate(-74 -64)`);
    this.eyeR.setAttribute('transform', `translate(106 64) scale(${eyeScale.toFixed(3)}) translate(-106 -64)`);

    // 6. Eyebrows: cool cocked spy arch at 0 -> sharp furrow at 1 -> slammed intense V at 2
    const cocked = (1 - v01) * (2.6 + Math.sin(sec * 1.2) * 1.1);
    const lOutY = lerp(53, 51, v01) - v12 * 2.5;
    const lInY = lerp(54, 59, v01) + v12 * 4;
    const rOutY = lerp(53, 51, v01) - v12 * 2.5 - cocked;
    const rInY = lerp(54, 59, v01) + v12 * 4 - cocked * 0.35;
    this.browL.setAttribute('d', `M63 ${lOutY.toFixed(1)} Q73 ${(lerp(lOutY, lInY, 0.45) - 1.5 * (1 - v01)).toFixed(1)} 83 ${lInY.toFixed(1)}`);
    this.browR.setAttribute('d', `M97 ${rInY.toFixed(1)} Q107 ${(lerp(rInY, rOutY, 0.55) - 1.5 * (1 - v01)).toFixed(1)} 117 ${rOutY.toFixed(1)}`);

    // Hair tuft bristles upward at max rage
    const tuftLift = v12 * 5 + (v12 > 0.5 ? Math.sin(sec * 24) * 1.2 : 0);
    this.hairTuft.setAttribute('d', `M84 23 Q91 ${(16 - tuftLift).toFixed(1)} 100 22`);

    // 7. Continuous mouth morph: cocky asymmetric spy smirk -> tight annoyed scowl -> roaring clenched jaw
    const mLY = lerp(79, 82, v01);
    const mRY = lerp(76, 81.5, v01);
    const mMY = lerp(84.5, 76, v01);
    this.mouthLine.setAttribute('d', `M79 ${mLY.toFixed(1)} Q90 ${mMY.toFixed(1)} 101 ${mRY.toFixed(1)}`);
    this.mouthLine.setAttribute('opacity', clamp(1 - v12 * 2.1, 0, 1).toFixed(3));

    const teethPop = clamp((v12 - 0.15) / 0.85, 0, 1);
    const teethSY = 0.25 + teethPop * 0.75 + (teethPop > 0.7 ? Math.sin(sec * 44) * 0.045 : 0);
    this.teethGroup.setAttribute('opacity', teethPop.toFixed(3));
    this.teethGroup.setAttribute(
      'transform',
      `translate(90 81) scale(${(0.75 + teethPop * 0.25).toFixed(3)} ${teethSY.toFixed(3)}) translate(-90 -81)`,
    );

    // 8. Forehead cross-vein + embers + billowing ear steam
    const veinAlpha = clamp((v - 0.55) / 0.45, 0, 1);
    const veinPulse = 0.92 + Math.sin(sec * (8 + v12 * 8)) * 0.12;
    this.vein.setAttribute('opacity', veinAlpha.toFixed(3));
    this.vein.setAttribute('stroke', v12 > 0.45 ? '#fff5dc' : '#ef5323');
    this.vein.setAttribute('transform', `translate(108 45) scale(${(veinPulse * (0.85 + v12 * 0.25)).toFixed(3)}) translate(-108 -45)`);

    const heatPower = clamp((v - 1.2) / 0.8, 0, 1);
    if (heatPower > 0.01) {
      const emberRise = (sec * 24) % 26;
      this.embers.setAttribute('opacity', (heatPower * 0.85).toFixed(3));
      this.embers.setAttribute('transform', `translate(0 ${(-emberRise).toFixed(1)})`);

      const cycL = (sec * 1.45) % 1;
      const cycR = (sec * 1.45 + 0.48) % 1;
      this.steamL.setAttribute('opacity', (Math.sin(cycL * Math.PI) * heatPower).toFixed(3));
      this.steamL.setAttribute('transform', `translate(${(-cycL * 14).toFixed(1)} ${(-cycL * 12).toFixed(1)}) scale(${(0.75 + cycL * 0.4).toFixed(2)})`);
      this.steamR.setAttribute('opacity', (Math.sin(cycR * Math.PI) * heatPower).toFixed(3));
      this.steamR.setAttribute('transform', `translate(${(cycR * 14).toFixed(1)} ${(-cycR * 12).toFixed(1)}) scale(${(0.75 + cycR * 0.4).toFixed(2)})`);
    } else {
      this.embers.setAttribute('opacity', '0');
      this.steamL.setAttribute('opacity', '0');
      this.steamR.setAttribute('opacity', '0');
    }
  }
}
