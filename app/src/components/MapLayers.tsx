import { memo } from 'react';
import { Circle, Polyline } from 'react-native-maps';

type LatLng = { latitude: number; longitude: number };

// Map overlays wrapped in memo: the screen re-renders on every vehicle update
// and map move, but a line or stop only reaches the native map when its own
// props change.

export const TrackLine = memo(function TrackLine({
  coords,
  color,
  width,
  zIndex,
}: {
  coords: LatLng[];
  color: string;
  width: number;
  zIndex: number;
}) {
  return <Polyline coordinates={coords} strokeColor={color} strokeWidth={width} zIndex={zIndex} />;
});

export const StopDot = memo(function StopDot({
  center,
  radius,
  color,
}: {
  center: LatLng;
  radius: number;
  color: string;
}) {
  return <Circle center={center} radius={radius} fillColor={color} strokeColor="white" strokeWidth={2} zIndex={6} />;
});
