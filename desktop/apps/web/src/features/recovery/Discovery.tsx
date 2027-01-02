import { useState } from 'react';
import { AtSign, FileUp, ListPlus, Plus, Search } from 'lucide-react';
import { Button, TextField, Segmented, Select, Surface } from '../../components/ui';
import type { Source } from '../../api/collection';
import { identify, candidates, related, type Kind } from '../../domain/discovery';
import { IdentityCheck } from './IdentityCheck';
import { BatchImport } from './BatchImport';
import { href } from '../device/routes';
import { homepageId, previewStatus } from './catalog';
import { canSend, type Workspace } from './useStation';
export const labels: Record<Source, string> = {
  SEARCH: '关键词',
  IMPORT: '指定 UID',
  HOT: '热门发现',
  SIMILAR: '相似推荐',
};
const modes = (['SEARCH', 'HOT', 'SIMILAR'] as const).map((value) => ({
  value,
  label: value === 'SEARCH' ? '统一搜索' : labels[value],
}));
const fields = {
  SEARCH: '搜索关键词',
  IMPORT: '博主 UID',
  HOT: '榜单编号',
  SIMILAR: '种子博主 UID',
};
const examples = {
  SEARCH: '关键词、@昵称、主页或视频链接',
  IMPORT: '输入数字 UID，保留前导零',
  HOT: '低粉爆款 1002 · 高完播率 1003 · 高涨粉率 1004',
  SIMILAR: '输入数字 UID，查找相似博主',
};

function ProfilePreview({
  workspace,
  id,
  onConfirm,
}: {
  workspace: Workspace;
  id: string;
  onConfirm: () => void;
}) {
  const { state, station, send, busy } = workspace;
  const preview = state?.preview;
  if (busy) return <p role="status">正在核对博主资料和归属…</p>;
  if (!state || !preview || preview.secUserId !== id)
    return <p role="status">预览已失效，请重新预览。</p>;
  const owner = state.creators.find((c) => c.uid === preview.uid)?.owner;
  const existing = workspace.assignments.some((a) => a.creatorUid === preview.uid);
  const status = previewStatus(preview, state.creators, station);
  const messages = {
    conflict: '身份待核对，不能添加采集。',
    blocked: '命中矩阵限制，禁止采集。',
    mine: '本机已添加，无需重复添加。',
    other: '已由其他工作站负责，无需重复添加。',
    available: existing ? '本机已分配，请同步后查看。' : '确认账号后添加到本机。',
  };
  const cmd = { action: 'claim', uid: preview.uid, source: 'IMPORT' } as const;
  return (
    <div className="collection-preview" role="status">
      <div className="collection-account">
        <AtSign size={20} />
        <div>
          <strong>{preview.displayName}</strong>
          <p translate="no">UID {preview.uid}</p>
        </div>
      </div>
      <div>
        <strong>
          归属 {owner ?? (existing ? '本工作站' : status === 'other' ? '其他工作站' : '未分配')}
        </strong>
        <p>{messages[status]}</p>
      </div>
      {status === 'available' && !existing && (
        <Button
          variant="primary"
          disabled={!canSend(workspace, cmd)}
          onClick={() => {
            onConfirm();
            send(cmd);
          }}
        >
          <Plus size={16} />
          添加采集
        </Button>
      )}
      {status === 'other' && <a href={href('creators')}>查看全部博主</a>}
      {(status === 'mine' || existing) && <a href={href('mine')}>查看我的博主</a>}
    </div>
  );
}
function inputError(mode: Source, query: string, id: string | null | undefined) {
  if (!query || id) return '';
  if (id === null) return '无法解析链接，请粘贴标准 HTTPS 抖音博主主页。';
  if (query.trim() !== query || /[\u0000-\u001f]/u.test(query)) return '请移除首尾空白或控制字符。';
  if (mode === 'HOT' && !['1002', '1003', '1004'].includes(query))
    return '可用榜单编号为 1002、1003、1004。';
  if (mode !== 'SEARCH' && !/^\d+$/.test(query)) return fields[mode] + '只能包含数字。';
  if (/^(HOT|SIMILAR|RELATED):/i.test(query)) return '请选择热门发现或相似推荐后输入编号。';
  const prefix = mode === 'HOT' || mode === 'SIMILAR' ? mode + ':' : '';
  return new TextEncoder().encode(prefix + query).length > 256 ? '输入过长，请缩短后再试。' : '';
}

export const boards = [
  { value: '1002', label: '低粉爆款' },
  { value: '1003', label: '高完播率' },
  { value: '1004', label: '高涨粉率' },
];
const inputKinds: { value: Kind; label: string }[] = [
  { value: 'AUTO', label: '自动识别' },
  { value: 'KEYWORD', label: '按关键词' },
  { value: 'ACCOUNT', label: '按抖音号' },
  { value: 'NAME', label: '按昵称' },
  { value: 'UID', label: '指定 UID' },
];
export function Discovery({ workspace }: { workspace: Workspace }) {
  const [mode, setMode] = useState<'SEARCH' | 'HOT' | 'SIMILAR'>('SEARCH');
  const [inputs, setInputs] = useState({ SEARCH: '', HOT: '1002', SIMILAR: '' });
  const [kind, setKind] = useState<Kind>('AUTO');
  const [requested, setRequested] = useState(false);
  const [batch, setBatch] = useState(false);
  const { state, send, busy } = workspace;
  const [seed, setSeed] = useState('author');
  const [work, setWork] = useState('');
  const byWork = mode === 'SIMILAR' && seed === 'work';
  const query = byWork ? work : inputs[mode];
  const identity = identify(query, kind);
  const direct = mode === 'SEARCH' && kind === 'UID';
  const profile = mode === 'SEARCH' && identity.kind === 'PROFILE' ? identity.key : undefined;
  const local =
    byWork ||
    (mode === 'SEARCH' && ['NAME', 'ACCOUNT', 'VIDEO', 'CHOICE', 'SHORT'].includes(identity.kind));
  const pages = state?.local?.pages ?? [];
  const similar = byWork ? related(query, pages) : [];
  const matches =
    local && state
      ? byWork
        ? state.creators.filter((c) => similar.some((h) => h.uid === c.uid))
        : candidates(identity, state.creators, pages)
      : [];
  const existing = direct ? state?.creators.find((c) => c.uid === query) : undefined;
  const mine = direct && workspace.assignments.some((a) => a.creatorUid === query);
  const error =
    mode === 'SEARCH' && identity.kind === 'BAD' && query
      ? inputError(direct ? 'IMPORT' : 'SEARCH', query, homepageId(query)) ||
        '请核对输入内容和类型。'
      : inputError(direct ? 'IMPORT' : mode, query, profile || undefined);
  const topic = mode === 'SEARCH' ? query : byWork ? `RELATED:${query}` : `${mode}:${query}`;
  const latest = pages.find((p) => p.query === topic);
  const cmd = profile
    ? ({ action: 'previewCreator', secUserId: profile } as const)
    : direct
      ? ({ action: 'claim', uid: query, source: 'IMPORT' } as const)
      : mode === 'SEARCH' && state?.local
        ? ({ action: 'keywordPage', query, after: null } as const)
        : ({ action: 'search', query, source: mode } as const);
  const ready =
    !!query &&
    !error &&
    !local &&
    canSend(workspace, cmd) &&
    (mode === 'SEARCH' || state?.provider === 'mock');
  function pick(value: string, as: Kind) {
    setMode('SEARCH');
    setInputs({ ...inputs, SEARCH: value });
    setKind(as === 'PROFILE' || as === 'VIDEO' || as === 'CHOICE' ? 'AUTO' : as);
    setBatch(false);
    setRequested(false);
  }
  return (
    <Surface className="collection-discovery">
      <div className="discovery-toolbar discovery-modes">
        <Segmented
          label="发现方式"
          options={modes}
          value={mode}
          onChange={(value) => {
            setRequested(false);
            setMode(value);
          }}
          disabled={busy}
        />
        <div className="form-actions">
          <Button
            density="compact"
            disabled={workspace.locked}
            onClick={() =>
              workspace.send({
                action: 'nextCreator',
                kind: 'CREATOR',
                requestId: 'desktop-' + Date.now(),
              })
            }
          >
            <ListPlus size={15} />
            领取下一个候选
          </Button>
          <Button
            density="compact"
            aria-expanded={batch}
            aria-controls={workspace.state ? 'station-batch-import' : undefined}
            onClick={() => {
              setBatch(!batch);
              setRequested(false);
            }}
            disabled={workspace.locked}
          >
            <FileUp size={15} />
            批量导入
          </Button>
        </div>
      </div>
      {workspace.state && (
        <div id="station-batch-import" hidden={!batch}>
          <BatchImport workspace={workspace} pick={pick} />
        </div>
      )}
      <form
        className={mode === 'SEARCH' ? 'lookup-form' : mode === 'HOT' ? 'board-form' : 'seed-form'}
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) {
            setRequested(!!profile);
            send(cmd);
          }
        }}
      >
        {mode === 'SEARCH' && (
          <Select
            name="inputKind"
            label="输入类型"
            value={kind}
            disabled={busy}
            onValueChange={(value) => {
              const item = inputKinds.find((k) => k.value === value);
              if (item) {
                setKind(item.value);
                setRequested(false);
              }
            }}
          >
            {inputKinds.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </Select>
        )}
        {mode === 'SIMILAR' && (
          <Segmented
            label="推荐起点"
            value={seed}
            onChange={setSeed}
            options={[
              { value: 'author', label: '博主' },
              { value: 'work', label: '代表作' },
            ]}
          />
        )}
        {mode === 'HOT' ? (
          <Segmented
            label="选择榜单"
            options={boards}
            value={query}
            onChange={(value) => setInputs({ ...inputs, HOT: value })}
            disabled={busy}
          />
        ) : (
          <TextField
            label={byWork ? '代表作 ID' : fields[direct ? 'IMPORT' : mode]}
            name="discoveryQuery"
            spellCheck={false}
            value={query}
            error={error}
            disabled={busy}
            inputMode={mode === 'SEARCH' && !direct ? 'text' : 'numeric'}
            placeholder={
              (byWork ? '输入已命中的作品 ID' : examples[direct ? 'IMPORT' : mode]) + '…'
            }
            onChange={(e) => {
              setRequested(false);
              if (byWork) setWork(e.target.value);
              else setInputs({ ...inputs, [mode]: e.target.value });
            }}
          />
        )}
        {byWork ? (
          <Button
            variant="primary"
            disabled={
              !!error ||
              !/^[0-9]{1,248}$/.test(query) ||
              !canSend(workspace, { action: 'relatedWork', workId: query })
            }
            onClick={() => send({ action: 'relatedWork', workId: query })}
          >
            <Search size={16} />
            查询作品推荐
          </Button>
        ) : (
          !local && (
            <Button variant="primary" type="submit" disabled={!ready}>
              {direct ? <Plus size={16} /> : <Search size={16} />}
              {direct
                ? '指定导入'
                : profile
                  ? '预览博主'
                  : mode === 'HOT'
                    ? '查询榜单'
                    : mode === 'SIMILAR'
                      ? '查相似博主'
                      : state?.provider === 'tikhub'
                        ? '从抖音发现更多'
                        : '搜索博主'}
            </Button>
          )
        )}
      </form>
      {profile && requested ? (
        <ProfilePreview workspace={workspace} id={profile} onConfirm={() => setRequested(false)} />
      ) : local ? (
        <div role="status">
          <p>
            {byWork
              ? similar.length
                ? '同一发现页出现的其他作者，仅供核对。'
                : '请输入已确认的作品编号。'
              : identity.kind === 'CHOICE'
                ? '请在输入类型中选择抖音号、昵称或关键词。数字 UID 需单独指定。'
                : identity.kind === 'ACCOUNT' && !matches.length
                  ? '本站尚无相同抖音号，可先查全矩阵。'
                  : matches.length
                    ? '以下是已有记录中的候选，请先核对账号。'
                    : '本站未找到匹配项，可先查全矩阵。'}
          </p>
          {!byWork && state?.local && (
            <IdentityCheck
              key={identity.kind + query}
              raw={query}
              kind={identity.kind}
              workspace={workspace}
            />
          )}
          {matches.map((c) => (
            <Button
              key={c.uid}
              density="compact"
              disabled={busy || !!c.catalog?.blocked}
              onClick={() =>
                pick(
                  c.catalog ? `https://www.douyin.com/user/${c.catalog.secUserId}` : c.uid,
                  c.catalog ? 'PROFILE' : 'UID',
                )
              }
            >
              {c.catalog?.displayName ??
                pages.flatMap((p) => p.hits).find((h) => h.uid === c.uid)?.name ??
                '候选博主'}{' '}
              · {c.uid}
            </Button>
          ))}
        </div>
      ) : (
        <p role="status">
          {profile
            ? '预览仅核对账号和归属，不会自动添加采集。'
            : existing?.catalog?.blocked
              ? '命中矩阵限制，禁止采集。'
              : mine
                ? '已有本机分配，请在“我的博主”查看。'
                : existing?.owner
                  ? '已有归属，当前由 ' + existing.owner + ' 负责。'
                  : direct
                    ? '仅使用已核实的博主 UID。抖音号请通过主页链接查询。'
                    : mode !== 'SEARCH' && state?.provider !== 'mock'
                      ? '此推荐来源尚未获准查询。'
                      : mode === 'SIMILAR'
                        ? '仅查一层，排除起点博主。'
                        : mode === 'HOT'
                          ? '每个榜单单独核对。同日重复查询复用已有结果。'
                          : '搜索或预览后再确认添加，浏览不会占用博主。'}
          {state?.provider === 'tikhub' && !direct ? ' 新请求可能产生费用。' : ''}
        </p>
      )}
      {latest && (!local || byWork) && !direct && !profile && (
        <div className="discovery-toolbar">
          <p>
            本批已读 {latest.page} 页 · 命中{' '}
            {
              new Set(
                pages.filter((p) => p.query === topic).flatMap((p) => p.hits.map((h) => h.workId)),
              ).size
            }{' '}
            部作品
            {latest.observed
              ? ' · ' + new Date(latest.observed).toLocaleString('zh-CN', { hour12: false })
              : ''}{' '}
            · {latest.more ? '未读完' : '已到末页'}
          </p>
          {latest.more && latest.page < 200 && mode === 'SEARCH' && (
            <Button
              density="compact"
              disabled={!ready}
              onClick={() => send({ action: 'keywordPage', query, after: latest.request })}
            >
              继续搜索
            </Button>
          )}
        </div>
      )}
    </Surface>
  );
}
