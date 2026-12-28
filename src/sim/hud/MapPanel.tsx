/** Minimapa de la esquina (conducción libre y lecciones; en el examen guía el examinador). */
import { useEffect, useRef } from 'react';
import type { Simulation } from '../Simulation';
import { drawMinimap } from './mapDraw';

const SIZE = 300;

export function Minimap({ sim }: { sim: Simulation }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    // 12 veces por segundo: suficiente para un mapa y casi sin coste
    const id = window.setInterval(() => {
      if (!sim.isPaused()) drawMinimap(ctx, SIZE, SIZE, sim.map, sim.mapView());
    }, 83);
    drawMinimap(ctx, SIZE, SIZE, sim.map, sim.mapView());
    return () => window.clearInterval(id);
  }, [sim]);
  return <canvas ref={ref} width={SIZE} height={SIZE} className="hud-map" role="img" aria-label="Mapa de las calles cercanas" />;
}
