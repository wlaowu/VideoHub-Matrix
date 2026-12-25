import { KeyFacts } from './components/console-content';
import { useState } from 'react';
import { Form, Modal, Notice, TextArea } from '@videobuddy/platform-ui';
import { Button } from './components/console-controls';
import type {
  ResourceChannel,
  ResourceRule,
} from '@videobuddy/business-contracts/resource-library-v1';
import { useAdminDraft } from './useAdminDraft';

export function ResourceChannelExploration({
  channel,
  rules,
  busy,
  unknown,
  error,
  onClose,
  onStart,
}: {
  channel: ResourceChannel;
  rules: ResourceRule[];
  busy: boolean;
  unknown: boolean;
  error: string;
  onClose: () => void;
  onStart: (queries: string[]) => Promise<unknown>;
}) {
  const [initial] = useState(() => {
    if (channel.explorationQueries) return channel.explorationQueries.join('\n');
    const text = (channel.title + '\n' + channel.description).normalize('NFKC').toLowerCase();
    const matched = rules.filter(
      (r) =>
        r.enabled &&
        r.include.some((g) => g.every((t) => text.includes(t.normalize('NFKC').toLowerCase()))),
    );
    return [...new Set(matched.flatMap((r) => r.include.map((g) => g.join(' '))))]
      .slice(0, 3)
      .join('\n');
  });
  const [queries, setQueries] = useState(initial);
  const [validation, setValidation] = useState('');
  const leave = useAdminDraft(queries !== initial, '频道探索主题词', busy || unknown);
  const close = async () => {
    if (unknown || (await leave())) onClose();
  };
  return (
    <Modal
      title="探索同类频道"
      description={'以“' + channel.title + '”为起点，核验后加入合格频道。'}
      onClose={() => void close()}
      closeDisabled={busy}
      wide
    >
      <Form
        onSubmit={(event) => {
          event.preventDefault();
          const values = [
            ...new Set(
              queries
                .split('\n')
                .map((x) => x.trim())
                .filter(Boolean),
            ),
          ];
          if (!values.length || values.length > 3 || values.some((x) => x.length > 100)) {
            setValidation('请填写1～3行主题词，每行不超过100个字符。');
            return;
          }
          setValidation('');
          void onStart(values);
        }}
      >
        <div className="modal-body resource-editor-fields">
          {(validation || error) && <Notice tone="error">{validation || error}</Notice>}
          <TextArea
            label="搜索主题词"
            rows={3}
            required
            value={queries}
            disabled={busy || unknown}
            onChange={(e) => setQueries(e.target.value)}
            hint="每行一次搜索；建议词来自频道名称、简介与已保存的分类词，可以调整。此预览不消耗配额。"
          />
          <KeyFacts
            items={[
              { label: '搜索上限', value: '3次' },
              { label: '其他请求上限', value: '30次' },
              { label: '最多核验', value: '10个频道' },
              { label: '最多新增', value: '5个频道' },
            ]}
          />
          <p className="resource-muted">
            达到上限时如实报告未核验部分。新频道不递归探索；首次视频同步另计请求，并受每日预算约束。
          </p>
        </div>
        <div className="modal-footer">
          <Button disabled={busy} onClick={() => void close()}>
            取消
          </Button>
          <Button type="submit" variant="primary" busy={busy}>
            {unknown ? '核对原探索操作' : '开始探索'}
          </Button>
        </div>
      </Form>
    </Modal>
  );
}
