import { useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { Button, Segmented, TextField, Toggle, Surface } from '../../components/ui';
import type { DiscoveryPlan } from '../../api/collection';
import type { Workspace } from './useStation';

const time = (n: number) =>
  String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
const minute = (s: string) => {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
};
const boards = [
  ['1002', '低粉爆款'],
  ['1003', '高完播率'],
  ['1004', '高涨粉率'],
] as const;
export function DiscoverySchedule({
  workspace,
  initial,
}: {
  workspace: Workspace;
  initial: DiscoveryPlan;
}) {
  const [plan, setPlan] = useState(initial);
  const disabled = workspace.locked || workspace.state?.provider !== 'mock';
  const ready =
    !plan.enabled ||
    ((plan.freeSlots > 0 || plan.keyword || plan.seed || plan.boards.length > 0) &&
      (!plan.seed || /^\d{1,248}$/.test(plan.seed)) &&
      (!plan.keyword ||
        (plan.keyword.trim() === plan.keyword &&
          !/^(HOT|SIMILAR|RELATED):/i.test(plan.keyword) &&
          new TextEncoder().encode(plan.keyword).length <= 256)));
  return (
    <Surface className="collection-settings discovery-plan">
      <div className="discovery-toolbar">
        <h2>
          <CalendarClock size={17} />
          工作站发现计划
        </h2>
        <Segmented
          label="工作站发现模式"
          disabled={disabled}
          options={[
            { value: 'manual', label: '手动发现' },
            { value: 'auto', label: '定时发现' },
          ]}
          value={plan.enabled ? 'auto' : 'manual'}
          onChange={(s) => setPlan({ ...plan, enabled: s === 'auto' })}
        />
      </div>
      {workspace.state?.provider !== 'mock' ? (
        <p>请先确认矩阵时区与策略，当前仅支持手动发现。</p>
      ) : (
        <>
          {plan.enabled && (
            <>
              <p>
                模拟数据源 · 先领可采集博主，空闲时再领发现任务。自动领取上限为 0
                时只执行明确配置的定时查询。开始和结束相同表示全天。
              </p>
              <div className="discovery-fields">
                <TextField
                  label="开始"
                  type="time"
                  value={time(plan.start)}
                  disabled={disabled}
                  onChange={(e) => {
                    if (e.target.value) setPlan({ ...plan, start: minute(e.target.value) });
                  }}
                />
                <TextField
                  label="结束"
                  type="time"
                  value={time(plan.end)}
                  disabled={disabled}
                  onChange={(e) => {
                    if (e.target.value) setPlan({ ...plan, end: minute(e.target.value) });
                  }}
                />
                <TextField
                  label="模拟矩阵 UTC 偏移（分钟）"
                  type="number"
                  min={-720}
                  max={840}
                  value={plan.offsetMinutes}
                  disabled={disabled}
                  onChange={(e) => setPlan({ ...plan, offsetMinutes: Number(e.target.value) })}
                />
                <TextField
                  label="关键词"
                  value={plan.keyword ?? ''}
                  disabled={disabled}
                  onChange={(e) => setPlan({ ...plan, keyword: e.target.value || null })}
                />
                <TextField
                  label="种子博主 UID"
                  inputMode="numeric"
                  value={plan.seed ?? ''}
                  disabled={disabled}
                  onChange={(e) => setPlan({ ...plan, seed: e.target.value || null })}
                />
                <TextField
                  label="自动领取上限"
                  type="number"
                  min={0}
                  max={100}
                  value={plan.freeSlots}
                  disabled={disabled}
                  onChange={(e) => setPlan({ ...plan, freeSlots: Number(e.target.value) })}
                />
              </div>
              <div className="discovery-plan-choice">
                <h3>策略优先级</h3>
                <Segmented
                  label="策略优先级"
                  value={plan.strategy}
                  options={[
                    { value: 'P1', label: 'P1 人工关注' },
                    { value: 'P2', label: 'P2 补集跟踪' },
                    { value: 'P3', label: 'P3 热榜优质' },
                    { value: 'P4', label: 'P4 普通历史' },
                  ]}
                  onChange={(strategy) => setPlan({ ...plan, strategy })}
                  disabled={disabled}
                />
              </div>
              <div className="discovery-fields">
                {boards.map(([code, label]) => (
                  <Toggle
                    label={label}
                    key={code}
                    disabled={disabled}
                    checked={plan.boards.includes(code)}
                    onChange={(e) =>
                      setPlan({
                        ...plan,
                        boards: e.target.checked
                          ? [...plan.boards, code]
                          : plan.boards.filter((s) => s !== code),
                      })
                    }
                  />
                ))}
              </div>
            </>
          )}
          {(!ready ||
            !Number.isInteger(plan.offsetMinutes) ||
            plan.offsetMinutes < -720 ||
            plan.offsetMinutes > 840) && (
            <p role="alert">请核对时区，设置自动领取上限，或填写有效关键词、种子或榜单。</p>
          )}
          <div className="discovery-plan-save">
            <Button
              variant="primary"
              disabled={
                !ready ||
                disabled ||
                !Number.isInteger(plan.offsetMinutes) ||
                plan.offsetMinutes < -720 ||
                plan.offsetMinutes > 840 ||
                JSON.stringify(plan) === JSON.stringify(initial)
              }
              onClick={() => workspace.send({ action: 'plan', plan })}
            >
              保存计划
            </Button>
          </div>
        </>
      )}
    </Surface>
  );
}
