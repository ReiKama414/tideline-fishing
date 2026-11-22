import { useState } from 'react';
import { biteTip, FERRY_FEE, GUIDE_TIPS, NPCS } from '@/data/npcs';
import { REGIONS } from '@/data/regions';
import type { Game } from '@/game/Game';
import { useUi } from '@/game/store';

/** A conversation strip across the bottom, so the person stays in view above it. */
export function Dialog({ game }: { game: Game }): React.JSX.Element | null {
  const id = useUi((s) => s.dialog);
  const set = useUi((s) => s.set);
  const region = useUi((s) => s.region);
  const [page, setPage] = useState<'hello' | 'ferry' | 'tip'>('hello');
  const [seed] = useState(() => Math.floor(Math.random() * 1000));
  const npc = NPCS.find((n) => n.id === id);
  if (!npc) return null;
  const close = (): void => {
    setPage('hello');
    set({ dialog: null });
  };
  const line = page === 'tip'
    ? (seed % 2 === 0 ? biteTip(npc.region, game.env.slot, game.weatherId) : GUIDE_TIPS[seed % GUIDE_TIPS.length]!)
    : page === 'ferry'
      ? `一趟 ${FERRY_FEE} 金幣。去哪？`
      : npc.greet[seed % npc.greet.length]!;
  return (
    <div className="dialog" data-testid="dialog">
      <div className="dialog-who"><b>{npc.name}</b><span>{npc.title}</span></div>
      <p key={page}>{line}</p>
      <div className="dialog-opts">
        {page === 'ferry' ? (
          <>
            {REGIONS.filter((r) => r.id !== region).map((r) => (
              <button type="button" key={r.id} data-testid={`ferry-${r.id}`} onClick={() => {
                close();
                game.ferryTo(r.id);
              }}>{r.nameZh}</button>
            ))}
            <button type="button" onClick={() => setPage('hello')}>算了</button>
          </>
        ) : (
          <>
            {npc.kind === 'ferry' ? <button type="button" data-testid="opt-ferry" onClick={() => setPage('ferry')}>我要過海</button> : null}
            {npc.kind === 'shop' ? <button type="button" data-testid="opt-shop" onClick={() => {
              close();
              set({ menu: 'shop' });
            }}>看看貨</button> : null}
            <button type="button" data-testid="opt-tip" onClick={() => setPage('tip')}>最近魚況如何？</button>
            <button type="button" data-testid="opt-bye" onClick={close}>再見</button>
          </>
        )}
      </div>
    </div>
  );
}
