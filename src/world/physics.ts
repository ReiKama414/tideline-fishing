import RAPIER from '@dimforge/rapier3d-compat';
import { DOCK_DECK_Y, DOCK_SEGMENT, DOCK_WIDTH, type ColliderSpec, type Layout } from './layout';
import { GRID_N, WORLD_SIZE, type HeightGrid } from './terrain';

let ready: Promise<void> | null = null;

export function initPhysics(): Promise<void> {
  ready ??= RAPIER.init();
  return ready;
}

const PLAYER_RADIUS = 0.3;
const PLAYER_HALF = 0.6;
export const PLAYER_CENTER = PLAYER_HALF + PLAYER_RADIUS;

/** Sea-level wading limit: the player may stand in water, not walk out to sea. */
export const WADE_DEPTH = 0.95;

const yawQuat = (yaw: number): { x: number; y: number; z: number; w: number } => ({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) });

export class PhysicsWorld {
  readonly world: RAPIER.World;
  private player: RAPIER.RigidBody;
  private playerCollider: RAPIER.Collider;
  private controller: RAPIER.KinematicCharacterController;
  private boatShape: RAPIER.Cuboid;

  constructor(private grid: HeightGrid, layout: Layout, statics: readonly ColliderSpec[]) {
    this.world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    this.world.timestep = 1 / 60;

    // Rapier stores the height matrix column-major with rows along Z, so the grid is transposed here.
    const heights = new Float32Array(GRID_N * GRID_N);
    for (let j = 0; j < GRID_N; j++) {
      for (let i = 0; i < GRID_N; i++) heights[i * GRID_N + j] = grid.data[j * GRID_N + i]!;
    }
    const ground = RAPIER.ColliderDesc.heightfield(GRID_N - 1, GRID_N - 1, heights, { x: WORLD_SIZE, y: 1, z: WORLD_SIZE });
    this.world.createCollider(ground);

    for (const d of layout.docks) {
      const len = d.segments * DOCK_SEGMENT;
      const yaw = Math.atan2(-d.dirX, -d.dirZ);
      const mx = d.x + d.dirX * len * 0.5;
      const mz = d.z + d.dirZ * len * 0.5;
      this.fixedCuboid(DOCK_WIDTH / 2, 0.12, len / 2, mx, DOCK_DECK_Y - 0.12, mz, yaw);
      // Invisible rails keep the player on the planks; the root stays open to walk on and off.
      const sx = -d.dirZ;
      const sz = d.dirX;
      for (const s of [-1, 1]) {
        this.fixedCuboid(0.08, 1.2, len / 2, mx + sx * s * (DOCK_WIDTH / 2 + 0.08), DOCK_DECK_Y + 1.1, mz + sz * s * (DOCK_WIDTH / 2 + 0.08), yaw);
      }
      this.fixedCuboid(DOCK_WIDTH / 2 + 0.2, 1.2, 0.08, d.x + d.dirX * (len + 0.08), DOCK_DECK_Y + 1.1, d.z + d.dirZ * (len + 0.08), yaw);
      // Pilings for the boat to bump into.
      for (let i = 0; i < d.segments; i += 2) {
        const e = (i + 0.5) * DOCK_SEGMENT;
        this.fixedCuboid(1.5, 2.4, 0.3, d.x + d.dirX * e, -0.6, d.z + d.dirZ * e, yaw);
      }
    }

    for (const b of layout.buildings) {
      if (b.kind === 'lighthouse') {
        this.world.createCollider(RAPIER.ColliderDesc.cylinder(12, 3.9).setTranslation(b.x, b.y + 12, b.z));
        const c = Math.cos(b.yaw);
        const s = Math.sin(b.yaw);
        this.fixedCuboid(3.75, 2.6, 2.6, b.x + 7.2 * c, b.y + 2.6, b.z - 7.2 * s, b.yaw);
      } else {
        this.fixedCuboid(3.7, 2.6, 2.4, b.x, b.y + 2.6, b.z, b.yaw);
      }
    }

    for (const c of statics) {
      this.world.createCollider(RAPIER.ColliderDesc.cylinder(c.height / 2, c.radius).setTranslation(c.x, c.y + c.height / 2 - 0.3, c.z));
    }

    const body = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 10, 0);
    this.player = this.world.createRigidBody(body);
    this.playerCollider = this.world.createCollider(RAPIER.ColliderDesc.capsule(PLAYER_HALF, PLAYER_RADIUS), this.player);
    this.controller = this.world.createCharacterController(0.02);
    this.controller.enableAutostep(0.4, 0.2, true);
    this.controller.enableSnapToGround(0.35);
    this.controller.setMaxSlopeClimbAngle((48 * Math.PI) / 180);
    this.controller.setMinSlopeSlideAngle((55 * Math.PI) / 180);
    this.controller.setSlideEnabled(true);

    this.boatShape = new RAPIER.Cuboid(1.05, 0.5, 2.9);
    this.world.step();
  }

  private fixedCuboid(hx: number, hy: number, hz: number, x: number, y: number, z: number, yaw: number): void {
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setRotation(yawQuat(yaw)));
  }

  /** Teleports the capsule so its feet rest at the given point. */
  placePlayer(x: number, feetY: number, z: number): void {
    this.player.setTranslation({ x, y: feetY + PLAYER_CENTER, z }, true);
    this.playerCollider.setTranslation({ x, y: feetY + PLAYER_CENTER, z });
    this.world.propagateModifiedBodyPositionsToColliders();
  }

  /** Slides the capsule by the desired movement. Returns the new feet position. */
  movePlayer(dx: number, dy: number, dz: number): { x: number; y: number; z: number; grounded: boolean } {
    this.controller.computeColliderMovement(this.playerCollider, { x: dx, y: dy, z: dz }, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS);
    const m = this.controller.computedMovement();
    const t = this.player.translation();
    let nx = t.x + m.x;
    let nz = t.z + m.z;
    const ny = t.y + m.y;
    // Depth check, unless standing on a structure well above the water.
    const feet = ny - PLAYER_CENTER;
    if (this.grid.sample(nx, nz) < -WADE_DEPTH && feet < 0.5) {
      nx = t.x;
      nz = t.z;
    }
    this.player.setNextKinematicTranslation({ x: nx, y: ny, z: nz });
    this.player.setTranslation({ x: nx, y: ny, z: nz }, true);
    this.playerCollider.setTranslation({ x: nx, y: ny, z: nz });
    this.world.propagateModifiedBodyPositionsToColliders();
    return { x: nx, y: feet, z: nz, grounded: this.controller.computedGrounded() };
  }

  /** True if a boat hull at this pose would hit terrain, a dock or a rock. */
  boatBlocked(x: number, z: number, yaw: number): boolean {
    // A height field is only a surface, so depth is checked directly at the bow, midship and stern.
    const fx = -Math.sin(yaw) * 2.7;
    const fz = -Math.cos(yaw) * 2.7;
    if (this.grid.sample(x, z) > -0.35 || this.grid.sample(x + fx, z + fz) > -0.25 || this.grid.sample(x - fx, z - fz) > -0.35) return true;
    const hit = this.world.intersectionWithShape({ x, y: 0.15, z }, yawQuat(yaw), this.boatShape, undefined, undefined, this.playerCollider);
    return hit !== undefined && hit !== null;
  }

  /** Downward ray from above, used by tests and spawn placement. */
  groundAt(x: number, z: number): number | null {
    const ray = new RAPIER.Ray({ x, y: 300, z }, { x: 0, y: -1, z: 0 });
    const hit = this.world.castRay(ray, 700, true, undefined, undefined, this.playerCollider);
    return hit ? 300 - hit.timeOfImpact : null;
  }

  dispose(): void {
    this.world.removeCharacterController(this.controller);
    this.world.free();
  }
}
