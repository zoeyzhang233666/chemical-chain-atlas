// Coordinates are normalized device coordinates, not the original hemisphere.
// For a sphere of radius r the tangent plane at p is p·camera = r².
export function facing(p: {x:number; y:number; z:number}, camera: {x:number; y:number; z:number}) {
  const radius = Math.hypot(p.x, p.y, p.z);
  return (p.x * camera.x + p.y * camera.y + p.z * camera.z - radius * radius)
    / Math.max(1, radius * Math.hypot(camera.x - p.x, camera.y - p.y, camera.z - p.z));
}

type Candidate = {id: string; x: number; y: number; front: number; links: number};
const stops = [[0, .08], [.18, -.12], [-.15, .16], [-.18, -.13], [.14, .15], [0, -.17]];
export function nextSpot(candidates: Candidate[], turn: number, recent: string[]) {
  const [x, y] = stops[turn % stops.length];
  let best: Candidate | undefined;
  let bestScore = -Infinity;
  for (const node of candidates) {
    if (node.front <= .08 || Math.abs(node.x) > .94 || Math.abs(node.y) > .87) continue;
    const age = recent.indexOf(node.id);
    const score = (node.links ? 2 : 0) + Math.min(node.links, 4) * .04
      - Math.hypot(node.x - x, node.y - y) + Math.min(.35, node.front)
      - (age < 0 ? 0 : (recent.length - age) * 2);
    if (score > bestScore) { best = node; bestScore = score; }
  }
  return best?.id ?? null;
}

export type Box = {left: number; top: number; width: number; height: number};
export function placeTag(x: number, y: number, width: number, height: number, bounds: Box, occupied: Box[], primary: boolean) {
  const right = bounds.left + bounds.width - width;
  const bottom = bounds.top + bounds.height - height;
  if (!primary && (right < bounds.left || bottom < bounds.top || x < 0 || y < 0)) return;
  const clamp = (value: number, a: number, b: number) => Math.max(a, Math.min(b, value));
  const candidates = [[0,-height/2-14], [0,height/2+14], [width/2+14,0], [-width/2-14,0]];
  for (const [dx, dy] of candidates) {
    const left = clamp(x + dx - width/2, bounds.left, right);
    const top = clamp(y + dy - height/2, bounds.top, bottom);
    if (!primary && Math.hypot(left+width/2-x, top+height/2-y) > Math.max(70, width/2+18)) continue;
    if (occupied.every(r => left+width+6 <= r.left || r.left+r.width+6 <= left ||
        top+height+6 <= r.top || r.top+r.height+6 <= top)) return {left, top, width, height};
  }
}
