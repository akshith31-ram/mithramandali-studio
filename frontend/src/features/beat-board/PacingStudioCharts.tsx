import React, { useMemo } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  TooltipContentProps,
  XAxis,
  YAxis,
} from 'recharts';
import { ActItem, BeatItem, PlotThread } from '@/lib/types';
import { Panel } from '@/components/ui/primitives';
import { formatTimecode, resolveThreadColor } from './beatUtils';

interface Props {
  acts: ActItem[];
  beats: BeatItem[];
  threads: PlotThread[];
  onSelectBeat: (beat: BeatItem) => void;
}

interface TensionPoint {
  beatId: string;
  timecode: string;
  title: string;
  tension: number;
  valueShift: string;
  threadTitle: string;
  dotColor: string;
  actTitle: string;
  durationSec: number;
  beatRef: BeatItem;
}

interface ActBalancePoint {
  name: string;
  actualPct: number;
  targetPct: number;
  durationLabel: string;
  beatsCount: number;
  statusNote: string;
}

function TensionTooltip({ active, payload }: TooltipContentProps) {
  if (!active || !payload || !payload.length) return null;
  const pt = payload[0]?.payload as TensionPoint | undefined;
  if (!pt) return null;
  return (
    <div className="rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 shadow-xl text-xs space-y-1 max-w-[240px]">
      <div className="flex items-center justify-between gap-3">
        <span className="font-mono-time text-[11px] text-[var(--mandali-gold-ink)]">{pt.timecode}</span>
        <span className="text-[10px] text-[var(--text-muted)]">{pt.actTitle}</span>
      </div>
      <div className="font-semibold text-[var(--text-primary)] truncate">{pt.title}</div>
      <div className="flex items-center justify-between gap-3 text-[11px] text-[var(--text-secondary)]">
        <span>Tension: {pt.tension}/10</span>
        <span className="font-mono-time">{pt.valueShift}</span>
      </div>
      <div className="text-[10px] text-[var(--text-muted)]">
        {pt.threadTitle} • {pt.durationSec}s (click dot to inspect)
      </div>
    </div>
  );
}

function ActBalanceTooltip({ active, payload }: TooltipContentProps) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0]?.payload as ActBalancePoint | undefined;
  if (!row) return null;
  return (
    <div className="rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 shadow-xl text-xs space-y-1">
      <div className="font-semibold text-[var(--text-primary)]">{row.name}</div>
      <div className="text-[11px] text-[var(--text-secondary)]">
        Actual: <span className="font-mono-time text-[var(--mandali-gold-ink)]">{row.actualPct}%</span> ({row.durationLabel}, {row.beatsCount} beats)
      </div>
      <div className="text-[11px] text-[var(--text-muted)]">
        Target: <span className="font-mono-time">{row.targetPct}%</span>
      </div>
      {row.statusNote && <div className="text-[10px] text-[var(--mithra-red-ink)]">{row.statusNote}</div>}
    </div>
  );
}

export const PacingStudioCharts: React.FC<Props> = ({ acts, beats, threads, onSelectBeat }) => {
  const threadMap = useMemo(() => new Map(threads.map((t) => [t.id, t])), [threads]);
  const actMap = useMemo(() => new Map(acts.map((a) => [a.id, a])), [acts]);

  const tensionData = useMemo<TensionPoint[]>(() => {
    let cursor = 0;
    return beats.map((b) => {
      const tc = formatTimecode(cursor);
      const dur = Math.max(5, b.estimated_duration_sec || 45);
      cursor += dur;
      const th = b.thread_id ? threadMap.get(b.thread_id) : undefined;
      return {
        beatId: b.id,
        timecode: tc,
        title: b.title,
        tension: b.tension_level ?? 5,
        valueShift: b.value_shift || '+ -> -',
        threadTitle: th?.title || 'Main Thread',
        dotColor: resolveThreadColor(b, threadMap),
        actTitle: actMap.get(b.act_id)?.title || 'Act',
        durationSec: dur,
        beatRef: b,
      };
    });
  }, [beats, threadMap, actMap]);

  const actBalanceData = useMemo<ActBalancePoint[]>(() => {
    const totalDur = beats.reduce((acc, b) => acc + Math.max(5, b.estimated_duration_sec || 45), 0);
    const defaultTarget = acts.length > 0 ? Math.round((100 / acts.length) * 10) / 10 : 33.3;
    return acts.map((act) => {
      const actBeats = beats.filter((b) => b.act_id === act.id);
      const actDur = actBeats.reduce((acc, b) => acc + Math.max(5, b.estimated_duration_sec || 45), 0);
      const actualPct = totalDur > 0 ? Math.round((actDur / totalDur) * 1000) / 10 : 0;
      const targetPct = act.target_pct && act.target_pct > 0 ? act.target_pct : defaultTarget;
      let statusNote = '';
      if (actBeats.length === 0) statusNote = 'Under-written: no beats yet';
      else if (actualPct < targetPct * 0.5) statusNote = 'Pacing light vs target share';
      return {
        name: act.title.length > 16 ? `${act.title.slice(0, 15)}…` : act.title,
        actualPct,
        targetPct,
        durationLabel: formatTimecode(actDur),
        beatsCount: actBeats.length,
        statusNote,
      };
    });
  }, [acts, beats]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <Panel className="lg:col-span-7 p-4">
        <div className="flex items-center justify-between mb-2">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
              Emotional Tension Arc
            </h3>
            <p className="text-[11px] text-[var(--text-muted)]">
              Cumulative timecode progression (1–10) • Click any beat dot to open Inspector
            </p>
          </div>
          <span className="text-[11px] font-mono-time text-[var(--text-muted)]">
            {tensionData.length} plotted
          </span>
        </div>
        {tensionData.length === 0 ? (
          <div className="h-44 flex items-center justify-center text-xs text-[var(--text-muted)] border border-dashed border-[var(--border-subtle)] rounded">
            Add beats to visualize your emotional tension curve.
          </div>
        ) : (
          <div className="h-44 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={tensionData} margin={{ top: 10, right: 12, left: -18, bottom: 0 }}>
                <defs>
                  <linearGradient id="beatTensionFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#D1A75A" stopOpacity={0.38} />
                    <stop offset="95%" stopColor="#8F171B" stopOpacity={0.04} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                <XAxis
                  dataKey="timecode"
                  tick={{ fontSize: 10, fill: '#9CA3AF' }}
                  axisLine={{ stroke: 'rgba(255,255,255,0.1)' }}
                  tickLine={false}
                />
                <YAxis
                  domain={[1, 10]}
                  ticks={[1, 3, 5, 7, 10]}
                  tick={{ fontSize: 10, fill: '#9CA3AF' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={(props) => <TensionTooltip {...props} />} />
                <Area
                  type="monotone"
                  dataKey="tension"
                  stroke="#D1A75A"
                  strokeWidth={2}
                  fill="url(#beatTensionFill)"
                  dot={(dotProps) => {
                    const { cx, cy, payload } = dotProps as { cx?: number; cy?: number; payload?: TensionPoint };
                    if (cx === undefined || cy === undefined || !payload) return <g key={Math.random()} />;
                    return (
                      <circle
                        key={payload.beatId}
                        cx={cx}
                        cy={cy}
                        r={5}
                        fill={payload.dotColor}
                        stroke="#111315"
                        strokeWidth={1.5}
                        className="cursor-pointer"
                        onClick={() => onSelectBeat(payload.beatRef)}
                      />
                    );
                  }}
                  activeDot={{ r: 7, stroke: '#F4F1EA', strokeWidth: 2 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </Panel>

      <Panel className="lg:col-span-5 p-4">
        <div className="flex items-center justify-between mb-2">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
              Act Runtime Balance (%)
            </h3>
            <p className="text-[11px] text-[var(--text-muted)]">
              Actual beat duration share vs. target structure %
            </p>
          </div>
        </div>
        {actBalanceData.length === 0 ? (
          <div className="h-44 flex items-center justify-center text-xs text-[var(--text-muted)]">
            No acts configured.
          </div>
        ) : (
          <div className="h-44 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={actBalanceData} margin={{ top: 10, right: 10, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                <XAxis
                  dataKey="name"
                  tick={{ fontSize: 10, fill: '#9CA3AF' }}
                  axisLine={{ stroke: 'rgba(255,255,255,0.1)' }}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, 100]}
                  tick={{ fontSize: 10, fill: '#9CA3AF' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={(props) => <ActBalanceTooltip {...props} />} />
                <Legend wrapperStyle={{ fontSize: '10px' }} />
                <Bar dataKey="actualPct" name="Actual %" fill="#D1A75A" radius={[3, 3, 0, 0]} />
                <Bar dataKey="targetPct" name="Target %" fill="#3A3F47" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </Panel>
    </div>
  );
};
