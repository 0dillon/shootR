// Crisp custom SVG icons (zero emojis anywhere in the UI).

const svg = (body: string, size = 20, vb = '0 0 24 24') =>
  `<svg class="ico" width="${size}" height="${size}" viewBox="${vb}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  brandTarget: (s = 28) =>
    svg(
      '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><path d="M12 1v3.5M12 19.5V23M1 12h3.5M19.5 12H23"/>',
      s,
    ),
  camera: (s = 18) =>
    svg('<path d="M22 18a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h3.5l1.8-2.5h5.4L16.5 7H20a2 2 0 0 1 2 2z"/><circle cx="12" cy="13.5" r="3.6"/>', s),
  mouse: (s = 18) =>
    svg('<rect x="6" y="2.5" width="12" height="19" rx="6"/><path d="M12 6.5v4"/>', s),
  range: (s = 24) =>
    svg('<path d="M4 20h16"/><circle cx="12" cy="11.5" r="6"/><circle cx="12" cy="11.5" r="2.1" fill="currentColor" stroke="none"/><path d="M12 3v2.5M4.5 11.5H6M18 11.5h1.5"/>', s),
  tommy: (s = 24) =>
    svg('<path d="M2 10.5h16.5v3.5H2z"/><path d="M18.5 11.2h3.5v2.1h-3.5"/><circle cx="11.5" cy="16.8" r="3.6"/><path d="M5.5 14l-1.8 5H2l1.2-5"/><path d="M15.5 14v3.2"/>', s),
  precision: (s = 24) =>
    svg('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>', s),
  duel: (s = 24) =>
    svg('<path d="M5 19L19 5"/><path d="M14.5 5H19v4.5"/><path d="M19 19L5 5"/><path d="M9.5 5H5v4.5"/>', s),
  sliders: (s = 17) =>
    svg('<path d="M4 20v-6M4 10V4M12 20v-8M12 8V4M20 20v-4M20 12V4"/><circle cx="4" cy="12" r="2"/><circle cx="12" cy="10" r="2"/><circle cx="20" cy="14" r="2"/>', s),
  calibrate: (s = 15) =>
    svg('<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><circle cx="12" cy="12" r="2.8"/>', s),
  zap: (s = 15) =>
    svg('<polygon points="13 2 4 14 11 14 10 22 20 10 13 10 13 2"/>', s),
  help: (s = 15) =>
    svg('<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.6 2.6 0 0 1 5 .9c0 1.8-2.5 2.1-2.5 3.6"/><circle cx="12" cy="17.3" r="0.8" fill="currentColor" stroke="none"/>', s),
  check: (s = 16) =>
    svg('<polyline points="20 6 9 17 4 12"/>', s),
  circle: (s = 16) =>
    svg('<circle cx="12" cy="12" r="7"/>', s),
  play: (s = 16) =>
    svg('<polygon points="6 4 20 12 6 20 6 4" fill="currentColor"/>', s),
  chevronLeft: (s = 20) =>
    svg('<polyline points="15 18 9 12 15 6"/>', s),
  chevronRight: (s = 20) =>
    svg('<polyline points="9 18 15 12 9 6"/>', s),
};
