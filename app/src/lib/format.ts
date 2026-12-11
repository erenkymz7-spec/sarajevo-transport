import type { Direction, Mode } from './api';

export const MODE_COLORS: Record<Mode, string> = {
  tram: '#2F80ED',
  trolleybus: '#F2994A',
  bus: '#27AE60',
};

/** Trams towards the centre and away from it get different colours. */
export const TRAM_DIRECTION_COLORS = { inbound: '#2F80ED', outbound: '#B36BFF' } as const;

export const DIRECTION_LABELS = { inbound: 'Merkeze doğru', outbound: 'Merkezden' } as const;

export function vehicleColor(mode: Mode, direction: Direction | undefined): string {
  if (mode === 'tram' && direction) return TRAM_DIRECTION_COLORS[direction];
  return MODE_COLORS[mode];
}

/** Track colour on the map: the mode colour, a little muted so vehicles stand out. */
export const LINE_COLORS: Record<Mode, string> = {
  tram: 'rgba(86, 150, 240, 0.85)',
  trolleybus: 'rgba(242, 153, 74, 0.8)',
  bus: 'rgba(39, 174, 96, 0.8)',
};

export const MODE_LABELS: Record<Mode, string> = {
  tram: 'Tramvay',
  trolleybus: 'Troleybüs',
  bus: 'Otobüs',
};

export function formatEta(seconds: number): string {
  if (seconds < 45) return 'Geliyor';
  const min = Math.round(seconds / 60);
  return `${min} dk`;
}

export function formatStopsShort(n: number): string {
  return n === 0 ? 'durakta' : `${n} durak`;
}

export function formatStopsAway(n: number): string {
  if (n === 0) return 'Durakta';
  if (n === 1) return '1 durak kaldı';
  return `${n} durak kaldı`;
}

export function formatDistance(m: number): string {
  return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
}
