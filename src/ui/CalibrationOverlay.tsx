import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { sceneView } from './OfficeCanvas';

export function CalibrationOverlay() {
  const calibration = useStore((s) => s.calibration);
  const saveDesks = useStore((s) => s.saveDesks);
  const resetDesks = useStore((s) => s.resetDesks);
  const desks = useStore((s) => s.desks);
  const [coords, setCoords] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!calibration) return;
    const onMove = (e: MouseEvent) => {
      const x = Math.round((e.clientX - sceneView.ox) / sceneView.scale);
      const y = Math.round((e.clientY - sceneView.oy) / sceneView.scale);
      setCoords({ x, y });
    };
    window.addEventListener('mousemove', onMove);
    return () => window.removeEventListener('mousemove', onMove);
  }, [calibration]);

  if (!calibration) return null;

  const bounds = desks.reduce(
    (acc, d) => ({
      minX: Math.min(acc.minX, d.x),
      maxX: Math.max(acc.maxX, d.x),
      minY: Math.min(acc.minY, d.y),
      maxY: Math.max(acc.maxY, d.y),
    }),
    { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity },
  );

  return (
    <div className="calib-chip" data-testid="calibration-overlay" role="region" aria-label="Desk calibration controls">
      <span>CALIBRATION</span>
      <span className="calib-coords" aria-live="polite">
        {coords ? `X ${coords.x} · Y ${coords.y}` : 'drag a crosshair'}
      </span>
      <span className="field-note" style={{ fontSize: 14 }}>
        {Number.isFinite(bounds.minX) ? `${desks.length} desks · X ${bounds.minX}-${bounds.maxX} · Y ${bounds.minY}-${bounds.maxY}` : ''}
      </span>
      <button className="btn btn-green" data-testid="calibration-save" onClick={saveDesks} aria-label="Save desk calibration">
        SAVE
      </button>
      <button className="btn btn-ghost" data-testid="calibration-reset" onClick={resetDesks} aria-label="Reset desk calibration">
        RESET
      </button>
      <span className="field-note" style={{ fontSize: 13 }}>drag · arrows nudge (shift = 10) · ⌘⇧D exits</span>
      {/* Invisible DOM markers mirror the canvas crosshairs for automated checks. */}
      <div aria-hidden="true" style={{ display: 'none' }}>
        {desks.map((d) => (
          <span key={d.id} data-testid="desk-marker" data-desk-id={d.id} data-x={d.x} data-y={d.y} />
        ))}
      </div>
    </div>
  );
}
