import { Link } from './shared';
import { useContext, useState, type ReactNode } from 'react';
import { reviewCriteria } from './resource-library-presentation';
import { ResourceTheater } from './resource-library-api';
import {
  Card,
  EmptyState,
  Form,
  Modal,
  Notice,
  StatusLabel,
  TextArea,
} from '@videobuddy/platform-ui';
import { ArrowRight, CheckCheck, Clapperboard, Info, Link2, RefreshCw, Search } from 'lucide-react';
import { Button, TextField } from './components/console-controls';
import { Tabs, TabsList, TabsTrigger, TabsContent } from './components/ui/tabs';
import type { ResourceStatus } from '@videobuddy/business-contracts/resource-library-v1';

/** Discovery-specific composition; controls, validation and feedback remain shared. */
export function ResourceDiscovery({
  data,
  search,
  target,
  onTargetChange,
  links,
  onSearchChange,
  onLinksChange,
  onSearch,
  onImport,
  onDiscover,
  discoveryBusy,
  continuousBusy,
  disabled,
  searchBusy,
  importBusy,
  failure,
  hasSearch,
  resultCount,
  children,
}: {
  data: ResourceStatus | null;
  search: string;
  target: 'channel' | 'video';
  onTargetChange: (target: 'channel' | 'video') => void;
  links: string;
  onSearchChange: (value: string) => void;
  onLinksChange: (value: string) => void;
  onSearch: (forceRefresh?: boolean) => void;
  onImport: (links: string[]) => void;
  onDiscover: (continuous?: boolean) => void;
  discoveryBusy: boolean;
  continuousBusy: boolean;
  disabled: boolean;
  searchBusy: boolean;
  importBusy: boolean;
  failure: string;
  hasSearch: boolean;
  resultCount?: number;
  children: ReactNode;
}) {
  const theater = useContext(ResourceTheater);
  const [lastAction, setLastAction] = useState<'search' | 'import' | 'discovery' | null>(null);
  const [importAttempted, setImportAttempted] = useState(false);
  const [discoverMode, setDiscoverMode] = useState(false);
  const [helpModal, setHelpModal] = useState<'cache' | 'discovery' | null>(null);
  const inlineErrorShown = Boolean(
    failure &&
    (lastAction === 'import' ||
      (lastAction === 'search' && !discoverMode) ||
      (lastAction === 'discovery' && discoverMode)),
  );

  const entries = links
    .split(/\r?\n/)
    .map((value) => value.trim())
    .filter(Boolean);
  const suggestions = [
    ...new Set(data?.settings.queries.filter((value) => value.trim()) ?? []),
  ].slice(0, 4);
  const linksError =
    entries.length > 50
      ? '每次最多导入 50 项，请分批提交。'
      : importAttempted && !entries.length
        ? '请填写频道或视频链接。'
        : '';

  const searchContent = (
    <>
      <Form
        className="resource-discovery-search-form"
        onSubmit={(event) => {
          event.preventDefault();
          setLastAction('search');
          onSearch();
        }}
      >
        <div className="resource-discovery-search-row">
          <TextField
            label="搜索关键词"
            name="youtube-query"
            icon={<Search size={16} aria-hidden="true" />}
            value={search}
            required
            pattern=".*\S.*"
            maxLength={100}
            disabled={disabled}
            placeholder={
              theater === 'en'
                ? '输入英文剧名、品牌或题材关键词，如 billionaire romance…'
                : '输入剧名、题材或频道关键词…'
            }
            onChange={(event) => onSearchChange(event.target.value)}
            endAction={
              <Button
                type="submit"
                variant="primary"
                size="sm"
                busy={searchBusy}
                disabled={disabled}
              >
                {target === 'channel' ? '搜索频道' : '搜索视频'}
              </Button>
            }
          />
        </div>
        <div className="resource-discovery-toolbar">
          <div className="resource-discovery-suggestions" role="group" aria-label="搜索建议">
            {suggestions.length > 0 && (
              <>
                <span>快捷词</span>
                {suggestions.map((query) => (
                  <Button
                    key={query}
                    size="sm"
                    variant={search === query ? 'secondary' : 'ghost'}
                    className="resource-suggestion-chip"
                    disabled={disabled}
                    aria-pressed={search === query}
                    onClick={() => onSearchChange(query)}
                  >
                    {query}
                  </Button>
                ))}
              </>
            )}
          </div>
          <div className="resource-discovery-tool-actions">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="resource-spec-trigger"
              onClick={() => setHelpModal('cache')}
            >
              <Info size={13.5} aria-hidden="true" />
              缓存与预算
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled || searchBusy || !search.trim()}
              onClick={() => {
                setLastAction('search');
                onSearch(true);
              }}
            >
              <RefreshCw size={13} aria-hidden="true" />
              强制重新搜索
            </Button>
          </div>
        </div>
        {failure && lastAction === 'search' && <Notice tone="error">{failure}</Notice>}
      </Form>
      <section
        className="resource-discovery-results"
        aria-labelledby="resource-search-results-title"
      >
        <div className="resource-discovery-results-heading">
          <h3 id="resource-search-results-title">
            搜索结果{resultCount !== undefined && <span>（{resultCount}）</span>}
          </h3>
          <span>搜索不会直接发布，收录时按筛选规则核验</span>
        </div>
        {hasSearch ? (
          children
        ) : (
          <EmptyState
            icon={<Clapperboard size={21} aria-hidden="true" />}
            title="搜索结果将在这里显示"
            description="频道先核验再加入；展开后按需查看视频预览。"
            actions={
              <Button asChild size="sm">
                <Link href="/admin/resource-library/channels">
                  浏览已收录频道
                  <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </Button>
            }
          />
        )}
      </section>
    </>
  );

  const discoveryContent = (
    <section
      className="resource-discovery-automation"
      aria-labelledby="resource-auto-discovery-title"
    >
      <div className="resource-discovery-automation-heading">
        <div>
          <h3 id="resource-auto-discovery-title">自动发现频道</h3>
          <p>使用已保存的关键词与规则，自动轮询查找并核验合格新频道。</p>
        </div>
        <div className="resource-actions">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="resource-spec-trigger"
            onClick={() => setHelpModal('discovery')}
          >
            <Info size={13.5} aria-hidden="true" />
            机制与预算说明
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={disabled || !data?.settings.queries.length}
            busy={continuousBusy}
            onClick={() => {
              setLastAction('discovery');
              onDiscover(true);
            }}
          >
            持续发现频道
          </Button>
          <Button
            type="button"
            disabled={
              disabled ||
              !data?.settings.queries.length ||
              Boolean(
                data &&
                data.settings.maxChannels > 0 &&
                (data.automation?.activeChannels ?? data.counts.channels) >=
                  data.settings.maxChannels,
              )
            }
            busy={discoveryBusy}
            onClick={() => {
              setLastAction('discovery');
              onDiscover();
            }}
          >
            立即发现一轮
          </Button>
        </div>
      </div>
      {data && (
        <dl className="resource-discovery-limits">
          <div>
            <dt>启用采集频道</dt>
            <dd>
              {data.automation?.activeChannels ?? data.counts.channels}{' '}
              <span>
                {data.settings.maxChannels ? `/ ${data.settings.maxChannels} 个` : '个（不限）'}
              </span>
            </dd>
          </div>
          <div>
            <dt>每轮新增上限</dt>
            <dd>
              {data.settings.newChannelsPerRun} <span>个频道 / 轮</span>
            </dd>
          </div>
          <div>
            <dt>已配置发现关键词</dt>
            <dd>
              {data.settings.queries.filter((q) => q.trim()).length} <span>组查询词</span>
            </dd>
          </div>
        </dl>
      )}
      <p className="resource-discovery-automation-note">
        发现会消耗当日模块请求预算；若已有运行中或等待配额的发现任务，将继续复用原任务断点。
      </p>
      {failure && lastAction === 'discovery' && <Notice tone="error">{failure}</Notice>}
    </section>
  );

  return (
    <div className="resource-discovery-workspace">
      {failure && !inlineErrorShown && <Notice tone="error">{failure}</Notice>}
      <Card
        className="resource-discovery-search"
        title="YouTube 资源"
        actions={
          data && (
            <StatusLabel
              size="compact"
              title="本模块今日搜索预算，不代表 Google Cloud 项目剩余额度"
            >
              今日搜索 {data.quota.searchUsed} / {data.settings.searchBudget}
            </StatusLabel>
          )
        }
      >
        <Tabs
          value={discoverMode ? 'discovery' : target}
          onValueChange={(next) => {
            if (next === 'discovery') {
              setDiscoverMode(true);
            } else if (next === 'channel' || next === 'video') {
              setDiscoverMode(false);
              if (next !== target) onTargetChange(next);
            }
          }}
        >
          <TabsList variant="line" aria-label="资源发现方式">
            <TabsTrigger value="channel" disabled={disabled}>
              频道搜索
            </TabsTrigger>
            <TabsTrigger value="video" disabled={disabled}>
              视频补录
            </TabsTrigger>
            <TabsTrigger value="discovery" disabled={disabled}>
              自动发现
            </TabsTrigger>
          </TabsList>
          <TabsContent value="channel" className="resource-discovery-tab-content">
            {searchContent}
          </TabsContent>
          <TabsContent value="video" className="resource-discovery-tab-content">
            {searchContent}
          </TabsContent>
          <TabsContent value="discovery" className="resource-discovery-tab-content">
            {discoveryContent}
          </TabsContent>
        </Tabs>
      </Card>

      <div className="resource-discovery-side">
        <Card title="链接导入" subtitle="已有目标频道或视频？直接粘贴链接批量收录。">
          <Form
            onSubmit={(event) => {
              event.preventDefault();
              setImportAttempted(true);
              if (!entries.length || entries.length > 50) {
                event.currentTarget.querySelector('textarea')?.focus();
                return;
              }
              setLastAction('import');
              onImport(entries);
            }}
          >
            <TextArea
              id="resource-import-links"
              name="youtube-links"
              label="频道或视频链接"
              required
              rows={4}
              value={links}
              disabled={disabled}
              spellCheck={false}
              hint="支持 YouTube 链接、频道 ID 和 @频道。"
              error={linksError}
              placeholder={'粘贴 YouTube 频道或视频链接…\n每行一项，最多 50 项'}
              onChange={(event) => {
                onLinksChange(event.target.value);
              }}
            />
            {failure && lastAction === 'import' && <Notice tone="error">{failure}</Notice>}
            <div className="resource-discovery-import-footer">
              <span aria-live="polite">
                {entries.length ? `已填写 ${entries.length} 项` : '单次最多 50 项'}
              </span>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                busy={importBusy}
                disabled={disabled}
              >
                {!importBusy && <Link2 size={15} aria-hidden="true" />}
                导入并筛选
              </Button>
            </div>
          </Form>
        </Card>

        <Card
          title="收录规则"
          actions={
            <StatusLabel size="compact" tone="success">
              自动审核
            </StatusLabel>
          }
        >
          <dl className="resource-discovery-policy">
            <div>
              <dt>分类条件</dt>
              <dd>{reviewCriteria[theater]}</dd>
            </div>
            <div>
              <dt>最新资源范围</dt>
              <dd>增量 3～30 天，首次回溯最多 3 页</dd>
            </div>
            <div>
              <dt>已启用规则</dt>
              <dd>
                {data ? `${data.rules.filter((rule) => rule.enabled).length} 条` : '读取设置中…'}
              </dd>
            </div>
          </dl>
          <div className="resource-discovery-flow">
            <CheckCheck size={15} aria-hidden="true" />
            <span>自动审核通过</span>
            <ArrowRight size={13} aria-hidden="true" />
            <span>自动发布</span>
            <Button asChild variant="ghost" size="sm" className="ml-auto">
              <Link href="/admin/resource-library/settings">
                调整规则
                <ArrowRight size={13} aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </Card>
      </div>

      {helpModal === 'cache' && (
        <Modal
          title="搜索缓存与请求预算"
          description="减少重复关键词消耗，保护每日 YouTube API 搜索配额。"
          onClose={() => setHelpModal(null)}
        >
          <div className="modal-body resource-spec-modal-body">
            <div className="resource-spec-cards">
              <div>
                <strong>15 分钟搜索结果复用</strong>
                <p>
                  相同关键词与搜索目标在 15 分钟内优先复用已缓存的搜索快照，不额外扣减搜索预算。
                </p>
              </div>
              <div>
                <strong>强制重新搜索</strong>
                <p>
                  点击「强制重新搜索」会立即向 YouTube
                  发起实时检索并计入今日搜索预算；已入库资源的采集快照保持不变。
                </p>
              </div>
            </div>
          </div>
          <div className="modal-footer">
            <Button variant="primary" onClick={() => setHelpModal(null)}>
              我知道了
            </Button>
          </div>
        </Modal>
      )}

      {helpModal === 'discovery' && (
        <Modal
          title="自动发现机制与预算说明"
          description="基于已保存的关键词组与短剧筛选规则，自动扩充合格频道来源。"
          onClose={() => setHelpModal(null)}
        >
          <div className="modal-body resource-spec-modal-body">
            <div className="resource-spec-cards">
              <div>
                <strong>持续轮询与历史核验</strong>
                <p>
                  持续发现会轮流检索各组关键词并结合视频来源核对频道历史内容；每批达到新增上限后自动推进下一批。
                </p>
              </div>
              <div>
                <strong>分剧场预算保护</strong>
                <p>
                  定时与手动持续发现共享本剧场额度。搜索请求上限为每日总预算的中文 25%、英文
                  40%，资料请求各为 25%（至少各 1 次）。仍受剧场分配与全局预算约束。
                </p>
              </div>
              <div>
                <strong>跨日断点恢复</strong>
                <p>
                  当日配额不足时自动保留检索游标跨天恢复；频道容量满额时保留候选队列，不会丢失已核验进度。
                </p>
              </div>
              <div>
                <strong>任务自动复用</strong>
                <p>
                  「立即发现一轮」与「持续发现」均读取服务端已保存的关键词与规则；已有活跃发现任务时直接复用原任务。
                </p>
              </div>
            </div>
          </div>
          <div className="modal-footer">
            <Button variant="primary" onClick={() => setHelpModal(null)}>
              我知道了
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
