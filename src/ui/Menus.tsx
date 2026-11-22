import { useEffect, useMemo, useRef, useState } from 'react';
import type * as THREE from 'three';
import { FISH, getFish, RARITY_COLOR, RARITY_LABEL } from '@/data/fish';
import { DIVE_CAM_LEVEL, DIVE_CAM_PRICE, GEAR, getGear, SLOT_LABEL, TACKLE, TACKLE_BY_ID, type GearSlot } from '@/data/gear';
import { ACHIEVEMENTS, QUESTS, type QuestDef } from '@/data/quests';
import { FERRY_FEE } from '@/data/npcs';
import { getRegion, REGIONS } from '@/data/regions';
import type { FishSpecies, RegionId, TimeSlot, WeatherId } from '@/data/types';
import { BOAT_SUMMON_FEE, buyDiveCam, buyGear, buyTackle, equipGear, equipTackle, fishValue, repairCost, repairGear, sellFish, upgradeCost, upgradeGear, type TxResult } from '@/economy/economy';
import { computeLoadout, durabilityOf, maxDurability, upgradeLevel } from '@/equipment/loadout';
import type { Game } from '@/game/Game';
import { useUi, type MenuTab } from '@/game/store';
import { deleteSave } from '@/persistence/db';
import { exportSave, importSave, SaveFormatError } from '@/persistence/migrate';
import { newSave, type SaveData, type Settings } from '@/persistence/schema';
import { claimDaily, claimQuest, dailyChallenges, levelProgress, objectiveTarget, questAvailable, xpForLevel } from '@/progression/progression';
import { fishThumb } from '@/rendering/FishRenderer';
import { TIME_LABEL, WEATHER_LABEL } from '@/weather/environment';
import type { AudioEngine } from '@/audio/AudioEngine';
import { Logo } from './Logo';
import { Bar, coins, Row, Segmented, Slider, Toggle } from './widgets';

interface Ctx {
  game: Game;
  audio: AudioEngine;
  renderer: THREE.WebGLRenderer | null;
  onExit(): void;
}

const useSave = (): SaveData => useUi((s) => s.save);

function runTx(c: Ctx, r: TxResult, sfx: 'ui-buy' | 'ui-sell' | 'ui-click' = 'ui-buy'): boolean {
  if (r.ok) {
    useUi.getState().setSave(r.save);
    c.game.refreshLoadout();
    c.game.sfx(sfx);
    return true;
  }
  useUi.getState().toast({ kind: 'warn', title: r.reason });
  c.game.sfx('ui-deny');
  return false;
}

const TIME_NAMES = (times: readonly TimeSlot[]): string => times.map((t) => TIME_LABEL[t]).join('、');
const tackleName = (id: string): string => TACKLE_BY_ID.get(id)?.nameZh ?? id;
const CATEGORY: Record<FishSpecies['category'], string> = { small: '小型魚', reef: '礁岩魚', predator: '中型掠食魚', pelagic: '大型遠洋魚' };

// ---------- journal ----------

function Thumb({ c, id, hidden }: { c: Ctx; id: string; hidden: boolean }): React.JSX.Element {
  const [src, setSrc] = useState('');
  useEffect(() => {
    if (!c.renderer) return;
    const r = c.renderer;
    // Spread thumbnail rendering out so opening the journal never stalls a frame.
    const t = setTimeout(() => setSrc(fishThumb(r, id)), 16);
    return () => clearTimeout(t);
  }, [c.renderer, id]);
  return src ? <img src={src} alt="" className={hidden ? 'thumb thumb-hidden' : 'thumb'} draggable={false} /> : <div className="thumb" />;
}

function Journal({ c }: { c: Ctx }): React.JSX.Element {
  const save = useSave();
  const [sel, setSel] = useState<string | null>(null);
  const caught = FISH.filter((f) => (save.dex[f.id]?.count ?? 0) > 0).length;
  const sp = sel ? getFish(sel) : null;
  const entry = sel ? save.dex[sel] : undefined;
  const known = !!entry && entry.count > 0;
  const seen = known || entry?.sighted === true;
  return (
    <div className="split" data-testid="journal">
      <div>
        <div className="sect-head">魚類圖鑑 <span data-testid="dex-count">{caught} / {FISH.length}</span></div>
        <div className="dex-grid">
          {FISH.map((f) => {
            const e = save.dex[f.id];
            const has = (e?.count ?? 0) > 0;
            const look = has || e?.sighted === true;
            return (
              <button type="button" key={f.id} className={`dex-cell ${sel === f.id ? 'dex-sel' : ''}`} data-testid={`dex-${f.id}`} onClick={() => setSel(f.id)}>
                <Thumb c={c} id={f.id} hidden={!has} />
                <span className="dex-name">{look ? f.nameZh : '？？？'}</span>
                <i style={{ background: RARITY_COLOR[f.rarity] }} />
              </button>
            );
          })}
        </div>
      </div>
      <aside className="detail">
        {sp ? (
          <>
            <Thumb c={c} id={sp.id} hidden={!known} />
            <h3>{seen ? sp.nameZh : '尚未發現'}</h3>
            <div className="detail-en">{seen ? sp.nameEn : '—'}</div>
            <div className="tag" style={{ color: RARITY_COLOR[sp.rarity] }}>{RARITY_LABEL[sp.rarity]} · {CATEGORY[sp.category]}</div>
            {known ? (
              <>
                <p>{sp.note}</p>
                <dl className="facts">
                  <div><dt>棲息地</dt><dd>{sp.regions.map((r) => getRegion(r).nameZh).join('、')}</dd></div>
                  <div><dt>水深</dt><dd>{sp.depth[0]}–{sp.depth[1]} m</dd></div>
                  <div><dt>活動時間</dt><dd>{TIME_NAMES(sp.activeTimes)}</dd></div>
                  <div><dt>偏好魚餌</dt><dd>{sp.preferred.map(tackleName).join('、')}</dd></div>
                  <div><dt>重量範圍</dt><dd>{sp.weightKg[0]}–{sp.weightKg[1]} kg</dd></div>
                  <div><dt>體長範圍</dt><dd>{sp.lengthCm[0]}–{sp.lengthCm[1]} cm</dd></div>
                  <div><dt>游泳速度</dt><dd>{sp.speed.toFixed(1)} m/s</dd></div>
                  <div><dt>掙扎強度</dt><dd>{Math.round(sp.strength * 100)}</dd></div>
                  <div><dt>售價</dt><dd>{sp.pricePerKg} / kg</dd></div>
                </dl>
                <div className="sect-sub">捕獲紀錄</div>
                <dl className="facts">
                  <div><dt>捕獲數</dt><dd data-testid="dex-detail-count">{entry.count}</dd></div>
                  <div><dt>放流數</dt><dd>{entry.released}</dd></div>
                  <div><dt>最重</dt><dd>{entry.bestWeightKg.toFixed(2)} kg</dd></div>
                  <div><dt>最長</dt><dd>{entry.bestLengthCm.toFixed(1)} cm</dd></div>
                </dl>
              </>
            ) : (
              <p className="muted">{seen ? '已用攝影機拍到，釣到後解鎖完整資料。' : `線索：${sp.regions.map((r) => getRegion(r).nameZh).join('、')}，${TIME_NAMES(sp.activeTimes)}。`}</p>
            )}
          </>
        ) : <p className="muted">選擇一種魚查看資料。</p>}
      </aside>
    </div>
  );
}

// ---------- gear ----------

const SLOTS: GearSlot[] = ['rod', 'reel', 'line', 'hook', 'float', 'toolbox'];

function Gear({ c }: { c: Ctx }): React.JSX.Element {
  const save = useSave();
  const l = useMemo(() => computeLoadout(save), [save]);
  const baits = Object.entries(save.tackle.counts).filter(([, n]) => n > 0);
  return (
    <div className="split" data-testid="gear">
      <div>
        {SLOTS.map((slot) => (
          <section key={slot}>
            <div className="sect-sub">{SLOT_LABEL[slot]}</div>
            <div className="cards">
              {save.gear.owned.map(getGear).filter((g) => g.slot === slot).map((g) => {
                const on = save.gear.equipped[slot] === g.id;
                const lv = upgradeLevel(save, g.id);
                const cost = upgradeCost(save, g.id);
                const fix = repairCost(save, g.id);
                const maxD = maxDurability(g.id, lv);
                return (
                  <div key={g.id} className={`card ${on ? 'card-on' : ''}`}>
                    <div className="card-t">{g.nameZh}{lv > 0 ? ` +${lv}` : ''}</div>
                    <div className="card-d">{g.desc}</div>
                    {maxD > 0 ? <Bar value={durabilityOf(save, g.id) / maxD} tone="good" /> : null}
                    <div className="card-a">
                      {on ? <span className="tag">使用中</span> : <button type="button" className="btn btn-s" data-testid={`equip-${g.id}`} onClick={() => runTx(c, equipGear(save, g.id), 'ui-click')}>裝備</button>}
                      {cost !== null ? <button type="button" className="btn btn-s" data-testid={`upgrade-${g.id}`} onClick={() => { if (runTx(c, upgradeGear(save, g.id))) { c.game.fire({ type: 'upgraded' }); void c.game.saveNow(); } }}>升級 {coins(cost)}</button> : null}
                      {fix > 0 ? <button type="button" className="btn btn-s" onClick={() => runTx(c, repairGear(save, g.id))}>維修 {coins(fix)}</button> : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
        <section>
          <div className="sect-sub">魚餌與路亞</div>
          <div className="cards">
            {baits.map(([id, n]) => {
              const t = TACKLE_BY_ID.get(id)!;
              const on = save.tackle.equipped === id;
              return (
                <div key={id} className={`card ${on ? 'card-on' : ''}`}>
                  <div className="card-t">{t.nameZh} ×{n}</div>
                  <div className="card-d">{t.desc}</div>
                  <div className="card-a">
                    {on ? <span className="tag">使用中</span> : <button type="button" className="btn btn-s" data-testid={`tackle-${id}`} onClick={() => runTx(c, equipTackle(save, id), 'ui-click')}>使用</button>}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
      <aside className="detail">
        <h3>目前釣組</h3>
        <dl className="facts">
          <div><dt>最大拋距</dt><dd data-testid="stat-cast">{l.castDistance.toFixed(0)} m</dd></div>
          <div><dt>魚線強度</dt><dd data-testid="stat-line">{l.lineBreakKg.toFixed(1)} kg</dd></div>
          <div><dt>最大洩力</dt><dd>{l.dragKg.toFixed(1)} kg</dd></div>
          <div><dt>釣竿負載</dt><dd>{l.rodPowerKg.toFixed(0)} kg</dd></div>
          <div><dt>收線速度</dt><dd>{l.reelSpeed.toFixed(1)} m/s</dd></div>
          <div><dt>線容量</dt><dd>{l.lineCapacity.toFixed(0)} m</dd></div>
          <div><dt>鉤牢度</dt><dd>{l.hookHold.toFixed(2)}</dd></div>
          <div><dt>餌深</dt><dd>{l.floatDepth > 100 ? '海底' : `${l.floatDepth} m`}</dd></div>
          <div><dt>保冷箱</dt><dd>{save.cooler.length} / {l.coolerSlots}</dd></div>
          <div><dt>釣組格</dt><dd>{baits.length} / {l.tackleSlots}</dd></div>
        </dl>
      </aside>
    </div>
  );
}

// ---------- shop ----------

type ShopTab = 'sell' | 'gear' | 'tackle' | 'special';

function Shop({ c }: { c: Ctx }): React.JSX.Element {
  const save = useSave();
  const [tab, setTab] = useState<ShopTab>('sell');
  const [, setArrived] = useState(0);
  const near = c.game.nearShop();
  if (!near) {
    return (
      <div className="empty" data-testid="shop-away">
        <h3>釣具店在蔚藍灣的碼頭邊</h3>
        <p>靠近店面按 F 進入，或直接前往。</p>
        <button type="button" className="btn btn-primary" data-testid="travel-shop" disabled={useUi.getState().fishing !== 'IDLE' && useUi.getState().fishing !== 'BAIT_IN_WATER'} onClick={() => { c.game.travelToShop(); setArrived((n) => n + 1); c.game.sfx('ui-click'); }}>前往釣具店</button>
      </div>
    );
  }
  const total = save.cooler.reduce((a, f) => a + fishValue(f.speciesId, f.weightKg), 0);
  const sold = (r: TxResult): void => {
    if (runTx(c, r, 'ui-sell') && r.ok) {
      const earned = r.save.player.coins - save.player.coins;
      c.game.fire({ type: 'sold', coins: earned });
      void c.game.saveNow();
    }
  };
  const bought = (r: TxResult): void => {
    if (runTx(c, r)) {
      c.game.fire({ type: 'bought' });
      void c.game.saveNow();
    }
  };
  return (
    <div data-testid="shop">
      <Segmented<ShopTab> label="商店分類" value={tab} onChange={setTab} options={[{ id: 'sell', label: '賣魚' }, { id: 'gear', label: '裝備' }, { id: 'tackle', label: '餌與路亞' }, { id: 'special', label: '特殊' }]} />
      {tab === 'sell' ? (
        <div className="list">
          {save.cooler.length === 0 ? <p className="muted">保冷箱是空的。</p> : null}
          {save.cooler.map((f) => {
            const sp = getFish(f.speciesId);
            return (
              <div key={f.uid} className="line">
                <span className="line-main">{sp.nameZh}</span>
                <span className="muted">{f.weightKg.toFixed(2)} kg</span>
                <span className="coin">{coins(fishValue(f.speciesId, f.weightKg))}</span>
                <button type="button" className="btn btn-s" onClick={() => sold(sellFish(save, [f.uid]))}>賣出</button>
              </div>
            );
          })}
          {save.cooler.length > 0 ? <button type="button" className="btn btn-primary" data-testid="sell-all" onClick={() => sold(sellFish(save, save.cooler.map((f) => f.uid)))}>全部賣出 {coins(total)}</button> : null}
        </div>
      ) : null}
      {tab === 'gear' ? (
        <div className="cards">
          {GEAR.filter((g) => g.price > 0).map((g) => {
            const owned = save.gear.owned.includes(g.id);
            const locked = save.player.level < g.unlockLevel;
            return (
              <div key={g.id} className="card">
                <div className="card-t">{g.nameZh}</div>
                <div className="tag">{SLOT_LABEL[g.slot]}</div>
                <div className="card-d">{g.desc}</div>
                <div className="card-a">
                  {owned ? <span className="tag">已擁有</span> : locked ? <span className="tag">Lv {g.unlockLevel}</span> : <button type="button" className="btn btn-s" data-testid={`buy-${g.id}`} onClick={() => bought(buyGear(save, g.id))}>{coins(g.price)}</button>}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
      {tab === 'tackle' ? (
        <div className="cards">
          {TACKLE.map((t) => {
            const locked = save.player.level < t.unlockLevel;
            return (
              <div key={t.id} className="card">
                <div className="card-t">{t.nameZh}{t.packSize > 1 ? ` ×${t.packSize}` : ''}</div>
                <div className="tag">{t.kind === 'bait' ? '魚餌' : '路亞'} · 持有 {save.tackle.counts[t.id] ?? 0}</div>
                <div className="card-d">{t.desc}</div>
                <div className="card-a">
                  {locked ? <span className="tag">Lv {t.unlockLevel}</span> : <button type="button" className="btn btn-s" data-testid={`buy-${t.id}`} onClick={() => { if (runTx(c, buyTackle(save, t.id))) void c.game.saveNow(); }}>{coins(t.price)}</button>}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
      {tab === 'special' ? (
        <div className="cards">
          <div className="card">
            <div className="card-t">潛水攝影機</div>
            <div className="card-d">有線水下攝影機，可觀察海底與魚群並拍照。放線時不能使用，纜線長度 45 公尺。</div>
            <div className="card-a">
              {save.unlocks.diveCam ? <span className="tag">已擁有</span> : save.player.level < DIVE_CAM_LEVEL ? <span className="tag">Lv {DIVE_CAM_LEVEL}</span> : <button type="button" className="btn btn-s" data-testid="buy-divecam" onClick={() => { if (runTx(c, buyDiveCam(save))) void c.game.saveNow(); }}>{coins(DIVE_CAM_PRICE)}</button>}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

// ---------- quests ----------

function QuestCard({ q, save, onClaim }: { q: QuestDef; save: SaveData; onClaim(): void }): React.JSX.Element {
  const target = objectiveTarget(q.objective);
  const prog = save.quests.progress[q.id] ?? 0;
  const claimed = save.quests.claimed.includes(q.id);
  const ready = prog >= target && !claimed;
  return (
    <div className={`card ${claimed ? 'card-done' : ''}`} data-testid={`quest-${q.id}`}>
      <div className="card-t">{q.title}</div>
      <div className="card-d">{q.desc}</div>
      {!claimed ? <Bar value={prog / target} /> : null}
      <div className="card-a">
        <span className="muted">{coins(q.reward.coins)} 金幣 · {coins(q.reward.xp)} XP</span>
        {ready ? <button type="button" className="btn btn-primary btn-s" data-testid={`claim-${q.id}`} onClick={onClaim}>領取</button> : claimed ? <span className="tag">已完成</span> : <span className="tag">{Math.floor(Math.min(prog, target))} / {target}</span>}
      </div>
    </div>
  );
}

function Quests({ c }: { c: Ctx }): React.JSX.Element {
  const save = useSave();
  const [tab, setTab] = useState<'quest' | 'daily' | 'ach'>('quest');
  const apply = (out: ReturnType<typeof claimQuest>): void => {
    if (!out) return;
    useUi.getState().setSave(out.save);
    c.game.refreshLoadout();
    c.game.sfx('quest');
    for (const n of out.notices) useUi.getState().toast({ kind: n.kind, title: n.title, detail: n.detail });
    void c.game.saveNow();
  };
  const active = QUESTS.filter((q) => questAvailable(save, q) && !save.quests.claimed.includes(q.id));
  const locked = QUESTS.filter((q) => !questAvailable(save, q)).length;
  const done = QUESTS.filter((q) => save.quests.claimed.includes(q.id));
  return (
    <div data-testid="quests">
      <div className="levelbar">
        <span>Lv {save.player.level}</span>
        <Bar value={levelProgress(save)} tone="good" />
        <small>{Math.floor(save.player.xp)} / {xpForLevel(save.player.level)} XP</small>
      </div>
      <Segmented<'quest' | 'daily' | 'ach'> label="任務分類" value={tab} onChange={setTab} options={[{ id: 'quest', label: '任務' }, { id: 'daily', label: '每日挑戰' }, { id: 'ach', label: '成就' }]} />
      {tab === 'quest' ? (
        <>
          <div className="cards">{active.map((q) => <QuestCard key={q.id} q={q} save={save} onClaim={() => apply(claimQuest(save, q.id))} />)}</div>
          {locked > 0 ? <p className="muted">另有 {locked} 個任務待解鎖。</p> : null}
          {done.length ? <div className="sect-sub">已完成 {done.length}</div> : null}
          <div className="cards">{done.map((q) => <QuestCard key={q.id} q={q} save={save} onClaim={() => undefined} />)}</div>
        </>
      ) : null}
      {tab === 'daily' ? (
        <div className="cards">
          {dailyChallenges(save.daily.dateKey).map((d) => {
            const target = objectiveTarget(d.objective);
            const prog = save.daily.progress[d.id] ?? 0;
            const claimed = save.daily.claimed.includes(d.id);
            return (
              <div key={d.id} className={`card ${claimed ? 'card-done' : ''}`}>
                <div className="card-t">{d.title}</div>
                <Bar value={prog / target} />
                <div className="card-a">
                  <span className="muted">{coins(d.reward.coins)} 金幣 · {coins(d.reward.xp)} XP</span>
                  {claimed ? <span className="tag">已領取</span> : prog >= target ? <button type="button" className="btn btn-primary btn-s" onClick={() => apply(claimDaily(save, d.id))}>領取</button> : <span className="tag">{Math.floor(Math.min(prog, target))} / {target}</span>}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
      {tab === 'ach' ? (
        <div className="cards">
          {ACHIEVEMENTS.map((a) => (
            <div key={a.id} className={`card ${save.achievements[a.id] ? 'card-on' : 'card-dim'}`} data-testid={`ach-${a.id}`}>
              <div className="card-t">{a.title}</div>
              <div className="card-d">{a.desc}</div>
              <div className="card-a"><span className="tag">{save.achievements[a.id] ? '已達成' : '未達成'}</span></div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// ---------- map ----------

function MapPanel({ c }: { c: Ctx }): React.JSX.Element {
  const [sel, setSel] = useState<RegionId>(useUi.getState().region);
  const canvas = useRef<HTMLCanvasElement>(null);
  const r = getRegion(sel);
  const fishing = useUi((s) => s.fishing);
  const busy = fishing !== 'IDLE' && fishing !== 'BAIT_IN_WATER';
  const S = 2400;
  const toPct = (v: number): number => ((v + S / 2) / S) * 100;

  useEffect(() => {
    const cv = canvas.current;
    const ctx = cv?.getContext('2d');
    if (!cv || !ctx) return;
    const N = 300;
    cv.width = N;
    cv.height = N;
    const img = ctx.createImageData(N, N);
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const h = c.game.grid.sample((x / N - 0.5) * S, (y / N - 0.5) * S);
        const k = (y * N + x) * 4;
        let col: [number, number, number];
        if (h > 2.2) col = [66 + h * 2.2, 92 + h * 1.2, 74 + h * 1.6];
        else if (h > 0) col = [206, 190, 146];
        else {
          const t = Math.min(1, -h / 34);
          col = [22 + (1 - t) * 44, 56 + (1 - t) * 100, 82 + (1 - t) * 92];
        }
        img.data[k] = col[0];
        img.data[k + 1] = col[1];
        img.data[k + 2] = col[2];
        img.data[k + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [c.game]);

  const p = c.game.player;
  const boat = c.game.boat;
  return (
    <div className="split" data-testid="map">
      <div className="map">
        <canvas ref={canvas} />
        {REGIONS.map((reg) => (
          <button
            type="button"
            key={reg.id}
            className={`map-pin ${sel === reg.id ? 'map-sel' : ''}`}
            data-testid={`pin-${reg.id}`}
            style={{ left: `${toPct(c.game.layout.spawns[reg.id].x)}%`, top: `${toPct(c.game.layout.spawns[reg.id].z)}%` }}
            onClick={() => setSel(reg.id)}
          >
            <i />
            <span>{reg.nameZh}</span>
          </button>
        ))}
        <span className="map-me" style={{ left: `${toPct(p.x)}%`, top: `${toPct(p.z)}%` }} title="你的位置" />
        <span className="map-boat" style={{ left: `${toPct(boat.x)}%`, top: `${toPct(boat.z)}%` }} title="船隻" />
      </div>
      <aside className="detail">
        <h3>{r.nameZh}</h3>
        <div className="detail-en">{r.nameEn}</div>
        <p>{r.blurb}</p>
        <div className="muted small">魚種：{FISH.filter((f) => f.regions.includes(r.id)).length} 種</div>
        {busy ? <div className="tag">搏魚中無法移動</div> : (
          <button type="button" className="btn btn-primary" data-testid="travel" onClick={() => { if (c.game.ferryTo(r.id)) useUi.getState().set({ menu: null }); }}>搭渡船前往 ({FERRY_FEE})</button>
        )}
        <p className="small muted">也可以在任何碼頭找船夫老周，或自己開船過去。海圖上的白色三角形是你的船。</p>
        <div className="sect-sub">船隻</div>
        <button type="button" className="btn" data-testid="summon-boat" onClick={() => {
          if (c.game.summonBoat()) {
            useUi.getState().toast({ kind: 'info', title: '船已開到最近的碼頭' });
            c.game.sfx('ui-buy');
          } else {
            useUi.getState().toast({ kind: 'warn', title: '金幣不足或碼頭沒有空位' });
            c.game.sfx('ui-deny');
          }
        }}>叫船到最近碼頭 ({BOAT_SUMMON_FEE})</button>
      </aside>
    </div>
  );
}

// ---------- settings ----------

function SettingsPanel({ c }: { c: Ctx }): React.JSX.Element {
  const save = useSave();
  const s = save.settings;
  const fileInput = useRef<HTMLInputElement>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const update = (patch: Partial<Settings>): void => {
    const next = structuredClone(useUi.getState().save);
    next.settings = { ...next.settings, ...patch };
    useUi.getState().setSave(next);
    c.audio.applySettings(next.settings);
  };
  const vol = (k: keyof Settings['volumes'], v: number): void => update({ volumes: { ...s.volumes, [k]: v } });
  const world = (patch: Partial<SaveData['world']>): void => {
    const next = structuredClone(useUi.getState().save);
    next.world = { ...next.world, ...patch };
    useUi.getState().setSave(next);
  };
  const pct = (v: number): string => `${Math.round(v * 100)}%`;
  const hourText = (h: number): string => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;
  return (
    <div className="settings" data-testid="settings">
      <section>
        <div className="sect-sub">畫面</div>
        <Row label="畫質"><Segmented label="畫質" value={s.quality} onChange={(quality) => update({ quality })} options={[{ id: 'auto', label: '自動' }, { id: 'high', label: '高' }, { id: 'medium', label: '中' }, { id: 'low', label: '低' }]} /></Row>
        <Row label="陰影"><Segmented label="陰影" value={s.shadows} onChange={(shadows) => update({ shadows })} options={[{ id: 'high', label: '高' }, { id: 'low', label: '低' }, { id: 'off', label: '關' }]} /></Row>
        <Row label="介面主題" hint="遊戲內 HUD 維持深色"><Segmented label="主題" value={s.theme} onChange={(theme) => update({ theme })} options={[{ id: 'light', label: '淺色' }, { id: 'dark', label: '深色' }, { id: 'system', label: '系統' }]} /></Row>
        <Row label="減少晃動"><Toggle label="減少晃動" on={s.reducedMotion} onChange={(reducedMotion) => update({ reducedMotion })} /></Row>
        <Row label="夜間恐怖事件" hint="關閉後夜裡的碼頭不會出現牠"><Toggle label="夜間恐怖事件" on={s.horror} onChange={(horror) => update({ horror })} /></Row>
      </section>
      <section>
        <div className="sect-sub">聲音</div>
        <Row label="靜音"><Toggle label="靜音" on={s.muted} onChange={(muted) => update({ muted })} /></Row>
        <Row label="主音量"><Slider label="主音量" value={s.volumes.master} min={0} max={1} format={pct} onChange={(v) => vol('master', v)} /></Row>
        <Row label="環境音"><Slider label="環境音" value={s.volumes.ambient} min={0} max={1} format={pct} onChange={(v) => vol('ambient', v)} /></Row>
        <Row label="音效"><Slider label="音效" value={s.volumes.sfx} min={0} max={1} format={pct} onChange={(v) => vol('sfx', v)} /></Row>
        <Row label="介面"><Slider label="介面音量" value={s.volumes.ui} min={0} max={1} format={pct} onChange={(v) => vol('ui', v)} /></Row>
      </section>
      <section>
        <div className="sect-sub">操作</div>
        <Row label="滑鼠靈敏度"><Slider label="滑鼠靈敏度" value={s.mouseSensitivity} min={0.2} max={3} format={(v) => v.toFixed(1)} onChange={(mouseSensitivity) => update({ mouseSensitivity })} /></Row>
        <Row label="觸控靈敏度"><Slider label="觸控靈敏度" value={s.touchSensitivity} min={0.3} max={3} format={(v) => v.toFixed(1)} onChange={(touchSensitivity) => update({ touchSensitivity })} /></Row>
        <Row label="反轉 Y 軸"><Toggle label="反轉 Y 軸" on={s.invertY} onChange={(invertY) => update({ invertY })} /></Row>
      </section>
      <section>
        <div className="sect-sub">自由模式</div>
        <Row label="鎖定時間與天氣"><Toggle label="自由模式" on={save.world.freeMode} onChange={(freeMode) => world({ freeMode, hour: c.game.hour })} /></Row>
        {save.world.freeMode ? (
          <>
            <Row label="時間" hint={hourText(save.world.hour)}><Slider label="時間" value={save.world.hour} min={0} max={23.9} step={0.1} format={hourText} onChange={(hour) => world({ hour })} /></Row>
            <Row label="天氣">
              <Segmented<WeatherId> label="天氣" value={save.world.freeWeather} onChange={(freeWeather) => world({ freeWeather })} options={(Object.keys(WEATHER_LABEL) as WeatherId[]).map((id) => ({ id, label: WEATHER_LABEL[id] }))} />
            </Row>
          </>
        ) : null}
      </section>
      <section>
        <div className="sect-sub">存檔</div>
        <div className="btn-row">
          <button type="button" className="btn" data-testid="save-now" onClick={() => { void c.game.saveNow().then(() => useUi.getState().toast({ kind: 'info', title: '已儲存' })); }}>立即存檔</button>
          <button type="button" className="btn" data-testid="export-save" onClick={() => {
            void c.game.saveNow().then(() => {
              const blob = new Blob([exportSave(useUi.getState().save)], { type: 'application/json' });
              const a = document.createElement('a');
              a.href = URL.createObjectURL(blob);
              a.download = 'tideline-save.json';
              a.click();
              URL.revokeObjectURL(a.href);
            });
          }}>匯出 JSON</button>
          <button type="button" className="btn" onClick={() => fileInput.current?.click()}>匯入 JSON</button>
          <input ref={fileInput} data-testid="import-save" type="file" accept="application/json,.json" hidden onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            void f.text().then((t) => {
              try {
                const loaded = importSave(t);
                c.game.loadSave(loaded);
                void c.game.saveNow();
                useUi.getState().toast({ kind: 'info', title: '存檔已匯入' });
              } catch (err) {
                useUi.getState().toast({ kind: 'warn', title: err instanceof SaveFormatError ? err.message : '匯入失敗' });
              }
            });
          }} />
          {confirmReset ? (
            <button type="button" className="btn btn-danger" onClick={() => {
              void deleteSave().then(() => {
                c.game.loadSave(newSave());
                setConfirmReset(false);
                useUi.getState().toast({ kind: 'info', title: '已重置遊戲' });
              });
            }}>確定刪除所有進度</button>
          ) : <button type="button" className="btn" onClick={() => setConfirmReset(true)}>重置進度</button>}
        </div>
      </section>
    </div>
  );
}

const TABS: { id: MenuTab; label: string }[] = [
  { id: 'journal', label: '圖鑑' },
  { id: 'gear', label: '裝備' },
  { id: 'shop', label: '商店' },
  { id: 'quests', label: '任務' },
  { id: 'map', label: '地圖' },
  { id: 'settings', label: '設定' },
];

/** Its own screen, not a logbook page: the world stays visible behind a handful of words. */
function PauseScreen({ c, close }: { c: Ctx; close(): void }): React.JSX.Element {
  const save = useSave();
  const set = useUi((s) => s.set);
  const s = save.settings;
  const update = (patch: Partial<Settings>): void => {
    const next = structuredClone(useUi.getState().save);
    next.settings = { ...next.settings, ...patch };
    useUi.getState().setSave(next);
    c.audio.applySettings(next.settings);
  };
  const go = (id: MenuTab): void => {
    set({ menu: id });
    c.game.sfx('ui-click');
  };
  const items: [string, string, () => void][] = [
    ['resume', '繼續釣魚', close],
    ['tab-journal', '魚類日誌', () => go('journal')],
    ['tab-gear', '裝備', () => go('gear')],
    ['tab-quests', '任務', () => go('quests')],
    ['tab-map', '海圖', () => go('map')],
    ['tab-shop', '商店', () => go('shop')],
    ['tab-settings', '設定', () => go('settings')],
    ['save-quick', '存檔', () => { void c.game.saveNow().then(() => useUi.getState().toast({ kind: 'info', title: '已儲存' })); }],
    ['to-title', '回到標題', () => { void c.game.saveNow().then(c.onExit); }],
  ];
  const caught = FISH.filter((f) => (save.dex[f.id]?.count ?? 0) > 0).length;
  return (
    <div className="pause-screen" data-testid="pause-screen">
      <nav className="pause-list" aria-label="暫停選單">
        <Logo className="logo-pause" />
        {items.map(([id, label, fn], i) => (
          <button type="button" key={id} data-testid={id} className={i === 0 ? 'pause-first' : ''} onClick={fn}>{label}</button>
        ))}
      </nav>
      <aside className="pause-side">
        <div className="pause-note">
          <b>Lv {save.player.level}</b>
          <span>{coins(save.player.coins)} 金幣</span>
          <span>圖鑑 {caught} / {FISH.length}</span>
          <span>釣獲 {save.stats.catches} 尾</span>
        </div>
        <div className="pause-quick">
          <label>轉向速度<Slider label="轉向速度" value={s.mouseSensitivity} min={0.2} max={3} format={(v) => v.toFixed(1)} onChange={(mouseSensitivity) => update({ mouseSensitivity })} /></label>
          {useUi.getState().touch ? <label>觸控靈敏度<Slider label="觸控靈敏度" value={s.touchSensitivity} min={0.3} max={3} format={(v) => v.toFixed(1)} onChange={(touchSensitivity) => update({ touchSensitivity })} /></label> : null}
          <label>音量<Slider label="快速音量" value={s.volumes.master} min={0} max={1} format={(v) => `${Math.round(v * 100)}%`} onChange={(master) => update({ volumes: { ...s.volumes, master } })} /></label>
        </div>
      </aside>
    </div>
  );
}

export function Menu({ c }: { c: Ctx }): React.JSX.Element | null {
  const tab = useUi((s) => s.menu);
  const set = useUi((s) => s.set);
  const theme = useUi((s) => s.save.settings.theme);
  const coinsNow = useUi((s) => s.save.player.coins);
  if (!tab) return null;
  const close = (): void => {
    set({ menu: null });
    c.game.sfx('ui-click');
  };
  const pick = (id: MenuTab): void => {
    set({ menu: id });
    c.game.sfx('ui-click');
  };
  if (tab === 'pause') {
    return (
      <div className="menu-pause" data-testid="menu" role="dialog" aria-label="暫停">
        <PauseScreen c={c} close={close} />
      </div>
    );
  }
  return (
    <div className="menu" data-theme={theme} data-testid="menu" role="dialog" aria-label="遊戲選單">
      <header>
        <nav role="tablist">
          {TABS.map((t) => (
            <button type="button" key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'tab-on' : ''} data-testid={`tab-${t.id}`} onClick={() => pick(t.id)}>{t.label}</button>
          ))}
        </nav>
        <span className="coin menu-coin">{coins(coinsNow)}</span>
        <button type="button" className="menu-x" aria-label="關閉選單" data-testid="menu-close" onClick={close}>×</button>
      </header>
      <div className="menu-body">
        {tab === 'journal' ? <Journal c={c} /> : null}
        {tab === 'gear' ? <Gear c={c} /> : null}
        {tab === 'shop' ? <Shop c={c} /> : null}
        {tab === 'quests' ? <Quests c={c} /> : null}
        {tab === 'map' ? <MapPanel c={c} /> : null}
        {tab === 'settings' ? <SettingsPanel c={c} /> : null}
      </div>
    </div>
  );
}
