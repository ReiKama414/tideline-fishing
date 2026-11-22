import { useState } from 'react';
import { REGIONS } from '@/data/regions';
import type { RegionId } from '@/data/types';
import { useUi } from '@/game/store';
import type { Game } from '@/game/Game';
import { newSave } from '@/persistence/schema';
import { dateKeyOf, refreshDaily } from '@/progression/progression';
import { Logo } from './Logo';

export function Loading(): React.JSX.Element {
  const p = useUi((s) => s.loadProgress);
  const label = useUi((s) => s.loadLabel);
  return (
    <div className="loading" data-testid="loading">
      <Logo className="logo-load" />
      <div className="load-bar"><span style={{ width: `${p * 100}%` }} /></div>
      <small>{label}</small>
    </div>
  );
}

export function Title({ game, onStart }: { game: Game; onStart(): void }): React.JSX.Element {
  const hasSave = useUi((s) => s.hasSave);
  const save = useUi((s) => s.save);
  const [pick, setPick] = useState(false);
  const [confirm, setConfirm] = useState(false);

  const newGame = (region: RegionId): void => {
    const s = refreshDaily(newSave(), dateKeyOf(new Date()));
    s.world.region = region;
    game.loadSave(s);
    onStart();
  };

  return (
    <div className="title" data-testid="title">
      <div className="title-inner">
        <Logo className="logo-title" />
        <div className="title-sub">海風、浪聲，一根釣竿</div>
        {pick ? (
          <div className="pick" data-testid="region-pick">
            <div className="pick-head">選擇你的第一個釣點</div>
            {REGIONS.filter((r) => r.unlockLevel === 1).map((r) => (
              <button type="button" key={r.id} className="pick-card" data-testid={`start-${r.id}`} onClick={() => newGame(r.id)}>
                <b>{r.nameZh}</b>
                <small>{r.nameEn}</small>
                <span>{r.blurb}</span>
              </button>
            ))}
            <button type="button" className="btn btn-ghost" onClick={() => setPick(false)}>返回</button>
          </div>
        ) : (
          <div className="title-actions">
            {hasSave ? (
              <button type="button" className="btn btn-primary btn-l" data-testid="continue" onClick={onStart}>
                繼續釣魚 <small>Lv {save.player.level}</small>
              </button>
            ) : null}
            <button
              type="button"
              className={`btn btn-l ${hasSave ? 'btn-ghost' : 'btn-primary'}`}
              data-testid="new-game"
              onClick={() => {
                if (hasSave && !confirm) setConfirm(true);
                else setPick(true);
              }}
            >
              {confirm ? '會覆蓋現有存檔，再按一次確認' : '新的旅程'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
