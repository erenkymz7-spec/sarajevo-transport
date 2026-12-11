// Geometry helpers. Distances are in metres.

const R = 6371000;
const toRad = (d) => (d * Math.PI) / 180;

export function haversine(lat1, lon1, lat2, lon2) {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/**
 * A polyline with cumulative distances, projected to a local flat plane
 * (equirectangular around Sarajevo, accurate to well under 1% at city scale).
 */
export class Polyline {
  constructor(points) {
    // points: [{lat, lon}]
    if (points.length < 2) throw new Error('Polyline needs at least 2 points');
    this.points = points.map((p) => [p.lat, p.lon]);
    this.lat0 = toRad(points[0].lat);
    this.kx = Math.cos(this.lat0) * R;
    this.xs = new Float64Array(points.length);
    this.ys = new Float64Array(points.length);
    this.cum = new Float64Array(points.length);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < points.length; i++) {
      const [x, y] = this.toXY(points[i].lat, points[i].lon);
      this.xs[i] = x;
      this.ys[i] = y;
      if (i > 0) this.cum[i] = this.cum[i - 1] + Math.hypot(x - this.xs[i - 1], y - this.ys[i - 1]);
      minX = Math.min(minX, x); minY = Math.min(minY, y);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    }
    this.bbox = { minX, minY, maxX, maxY };
    this.length = this.cum[points.length - 1];
  }

  /** [[lat, lon], ...] keeping only points at least minGapM apart (for drawing). */
  simplified(minGapM = 15) {
    const out = [this.points[0]];
    let last = 0;
    for (let i = 1; i < this.points.length; i++) {
      if (this.cum[i] - last >= minGapM || i === this.points.length - 1) {
        out.push(this.points[i]);
        last = this.cum[i];
      }
    }
    return out.map(([a, b]) => [+a.toFixed(5), +b.toFixed(5)]);
  }

  toXY(lat, lon) {
    return [toRad(lon) * this.kx, toRad(lat) * R];
  }

  /**
   * Project a point onto the line.
   * Returns { along, offset } where `along` is the distance from the start
   * of the line and `offset` the perpendicular distance from it.
   * `fromAlong` restricts the search to the part of the line after that
   * distance (minus `slack`), which keeps loops and out-and-back lines
   * from snapping to the wrong leg.
   */
  project(lat, lon, { fromAlong = -Infinity, slack = 0, maxOffset = Infinity } = {}) {
    const [px, py] = this.toXY(lat, lon);
    const b = this.bbox;
    if (
      px < b.minX - maxOffset || px > b.maxX + maxOffset ||
      py < b.minY - maxOffset || py > b.maxY + maxOffset
    ) return null;
    let best = null;
    const limit = fromAlong - slack;
    for (let i = 0; i < this.xs.length - 1; i++) {
      if (this.cum[i + 1] < limit) continue;
      const ax = this.xs[i], ay = this.ys[i];
      const dx = this.xs[i + 1] - ax, dy = this.ys[i + 1] - ay;
      const len2 = dx * dx + dy * dy;
      let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const along = this.cum[i] + t * (this.cum[i + 1] - this.cum[i]);
      if (along < limit) continue;
      const offset = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      if (!best || offset < best.offset - 1e-9) best = { along, offset };
    }
    if (!best || best.offset > maxOffset) return null;
    return best;
  }

  /** All local minima of the offset within maxOffset (for ambiguous loops). */
  projectAll(lat, lon, maxOffset) {
    const [px, py] = this.toXY(lat, lon);
    const hits = [];
    for (let i = 0; i < this.xs.length - 1; i++) {
      const ax = this.xs[i], ay = this.ys[i];
      const dx = this.xs[i + 1] - ax, dy = this.ys[i + 1] - ay;
      const len2 = dx * dx + dy * dy;
      let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const offset = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      if (offset <= maxOffset) {
        const along = this.cum[i] + t * (this.cum[i + 1] - this.cum[i]);
        const last = hits[hits.length - 1];
        // Merge consecutive segments into one hit, keeping the closest.
        if (last && along - last.along < maxOffset * 2) {
          if (offset < last.offset) { last.along = along; last.offset = offset; }
        } else hits.push({ along, offset });
      }
    }
    return hits;
  }
}
