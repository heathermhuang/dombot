// Orthographic graticule, calculated once for the static homepage illustration.
const pi = Math.PI;
const center = { x: 286, y: 203 };
const radius = 163;
function project(latitude: number, longitude: number) {
  const x = Math.cos(latitude) * Math.sin(longitude);
  const y = Math.sin(latitude);
  const z = Math.cos(latitude) * Math.cos(longitude);
  const tilt = 0.36;
  const north = y * Math.cos(tilt) - z * Math.sin(tilt);
  return {
    x: (
      center.x +
      radius * (x * Math.cos(tilt) - north * Math.sin(tilt))
    ).toFixed(1),
    y: (
      center.y -
      radius * (x * Math.sin(tilt) + north * Math.cos(tilt))
    ).toFixed(1),
    visible: y * Math.sin(tilt) + z * Math.cos(tilt) >= 0,
  };
}
function trace(point: (t: number) => ReturnType<typeof project>) {
  let previousVisible = false;
  let path = '';
  for (let i = 0; i <= 80; i++) {
    const current = point(i / 80);
    if (current.visible)
      path += (previousVisible ? 'L' : 'M') + current.x + ' ' + current.y;
    previousVisible = current.visible;
  }
  return path;
}
const parallels = Array.from({ length: 17 }, (_, i) =>
  trace((t) => project(((i - 8) * pi) / 18, (2 * t - 1) * pi)),
);
const meridians = Array.from({ length: 28 }, (_, i) =>
  trace((t) => project((t - 0.5) * pi, (i * 2 * pi) / 28)),
);
const route = (t: number) =>
  project(0.15 + 0.46 * Math.sin(t * pi) + 0.03 * t, -1.04 + t * 2.18);
const start = route(0),
  end = route(1);
export const globe = `<svg class="globe" viewBox="0 0 550 414" aria-hidden="true" focusable="false"><defs>
  <linearGradient id="earth" x1="0" y1="0" x2="1" y2=".8" gradientUnits="objectBoundingBox"><stop stop-color="#f4f5e9"/><stop offset=".5" stop-color="#dce4cf"/><stop offset="1" stop-color="#91ac90"/></linearGradient>
  <pattern id="stipple" width="3.4" height="3.4" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".42" fill="#426348"/></pattern></defs>
  <circle cx="286" cy="203" r="163" fill="url(#earth)" stroke="#526f58"/>
  <circle cx="286" cy="203" r="163" fill="url(#stipple)" opacity=".55"/>
  <path d="${[...parallels, ...meridians].join('')}" fill="none" stroke="#77917a" stroke-width=".75"/>
  <path d="M85 86L${start.x} ${start.y}M${end.x} ${end.y}L474 311" fill="none" stroke="#355840"/>
  <path d="${trace(route)}" fill="none" stroke="#b54e21" stroke-width="3"/>
  ${[start, end].map((p) => `<circle cx="${p.x}" cy="${p.y}" r="4" fill="#b54e21" stroke="#f6f5f0"/>`).join('')}
</svg>`;
