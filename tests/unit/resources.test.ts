import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { getFish } from '@/data/fish';
import { buildFishGeometry } from '@/rendering/fishModel';
import { FISH } from '@/data/fish';
import { SkySystem } from '@/weather/SkySystem';
import { EventBus } from '@/core/events';

/** Counts dispose events: three.js frees GPU memory in response to exactly these. */
function track<T extends THREE.EventDispatcher<{ dispose: object }>>(o: T): { obj: T; disposed: () => boolean } {
  let done = false;
  o.addEventListener('dispose', () => {
    done = true;
  });
  return { obj: o, disposed: () => done };
}

describe('GPU resource cleanup', () => {
  it('the sky releases its geometry and material', () => {
    const sky = new SkySystem(3, false);
    const g = track(sky.mesh.geometry);
    const m = track(sky.mesh.material as THREE.Material);
    sky.dispose();
    expect(g.disposed()).toBe(true);
    expect(m.disposed()).toBe(true);
  });

  it('fish geometry is real, closed-off mesh data for every species', () => {
    for (const f of FISH) {
      const g = buildFishGeometry(f.look);
      expect(g.getAttribute('position').count, f.id).toBeGreaterThan(300);
      expect(g.index!.count % 3).toBe(0);
      g.computeBoundingBox();
      const b = g.boundingBox!;
      expect(b.max.z - b.min.z, f.id).toBeGreaterThan(0.75);
      for (const v of g.getAttribute('position').array) expect(Number.isFinite(v)).toBe(true);
      const t = track(g);
      g.dispose();
      expect(t.disposed()).toBe(true);
    }
  });

  it('body shapes differ between species', () => {
    const size = (id: string): THREE.Vector3 => {
      const g = buildFishGeometry(getFish(id).look);
      g.computeBoundingBox();
      return g.boundingBox!.getSize(new THREE.Vector3());
    };
    expect(size('butterfly').y).toBeGreaterThan(size('hairtail').y * 3);
    expect(size('flounder').x).toBeGreaterThan(size('butterfly').x * 2);
    expect(size('sailfish').y).toBeGreaterThan(size('blue_marlin').y);
  });

  it('event listeners can be released', () => {
    const bus = new EventBus<{ ping: number }>();
    let n = 0;
    const off = bus.on('ping', () => n++);
    bus.emit('ping', 1);
    off();
    bus.emit('ping', 2);
    expect(n).toBe(1);
  });
});
