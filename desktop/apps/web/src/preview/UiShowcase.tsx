import { useEffect, useState } from 'react';
import { Boxes, Check, Film, Moon, Search, Sun } from 'lucide-react';
import {
  Button,
  Card,
  CheckboxInput,
  DateField,
  ModelInput,
  NumberField,
  ConfirmationDialog,
  EmptyState,
  IconButton,
  LoadingState,
  Notice,
  PageHeader,
  Pagination,
  RankBadge,
  PasswordField,
  Segmented,
  Select,
  StatusLabel,
  TextArea,
  TextField,
  Toggle,
} from '../components/ui';
import './showcase.css';
import { BrandLockup } from '../components/BrandLockup';

const sections = [
  ['actions', '操作与按钮'],
  ['fields', '输入与选择'],
  ['feedback', '状态与反馈'],
  ['pagination', '列表与分页'],
  ['cards', '卡片布局'],
  ['empty', '加载与空态'],
  ['dialogs', '确认与焦点'],
] as const;

export function UiShowcase() {
  const [theme, setTheme] = useState<'light' | 'dark'>(
    document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
  );
  const [enabled, setEnabled] = useState(false);
  const [selection, setSelection] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [result, setResult] = useState('');
  const [page, setPage] = useState(1);
  const [empty, setEmpty] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [dialogError, setDialogError] = useState('');
  const [simulateFailure, setSimulateFailure] = useState(true);
  const [dialogValue, setDialogValue] = useState('合成记录');
  const [date, setDate] = useState('2024-02-29');
  const [model, setModel] = useState('');
  const [count, setCount] = useState('10');

  useEffect(() => {
    const root = document.documentElement;
    const previous = root.getAttribute('data-theme');
    root.dataset.theme = theme;
    return () => {
      if (previous === null) root.removeAttribute('data-theme');
      else root.setAttribute('data-theme', previous);
    };
  }, [theme]);

  useEffect(() => {
    if (!dialogBusy) return;
    // A bounded local demonstration, never a business request or a fake progress bar.
    const timer = window.setTimeout(() => {
      setDialogBusy(false);
      if (simulateFailure) setDialogError('示例保存失败，输入仍保留。取消失败模拟后可以重试。');
      else {
        setDialog(false);
        setResult(`示例已确认：${dialogValue}`);
      }
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [dialogBusy, dialogValue, simulateFailure]);

  return (
    <div className="ui-showcase">
      <a className="skip-link" href="#ui-content">
        跳到组件内容
      </a>
      <aside className="showcase-sidebar">
        <div className="showcase-brand">
          <BrandLockup />
        </div>
        <nav aria-label="组件目录">
          {sections.map(([id, title]) => (
            <a key={id} href={`#${id}`}>
              {title}
            </a>
          ))}
        </nav>
        <p>
          统一样式与交互
          <br />
          仅开发模式可访问
        </p>
      </aside>
      <main id="ui-content" className="showcase-main" tabIndex={-1}>
        <PageHeader
          title="公共组件"
          description="在同一个地方检查控件、状态与键盘交互。所有内容均为合成示例。"
          icon={<Boxes size={24} />}
          actions={
            <IconButton
              label={theme === 'light' ? '切换深色预览' : '切换浅色预览'}
              onClick={() => setTheme((value) => (value === 'light' ? 'dark' : 'light'))}
            >
              {theme === 'light' ? (
                <Moon size={18} aria-hidden="true" />
              ) : (
                <Sun size={18} aria-hidden="true" />
              )}
            </IconButton>
          }
        />
        <Notice title="开发预览">
          此页使用 Publisher 的公共组件与主题；示例操作只改变当前页面。
        </Notice>
        <section id="actions" className="showcase-section">
          <Card title="操作与按钮" description="主要、次要、轻量、危险与忙碌状态。">
            <div className="form-actions">
              <Button variant="primary" onClick={() => setResult('主要操作示例已触发。')}>
                <Check size={16} aria-hidden="true" />
                主要操作
              </Button>
              <Button onClick={() => setResult('次要操作示例已触发。')}>次要操作</Button>
              <Button variant="ghost" onClick={() => setResult('轻量操作示例已触发。')}>
                轻量操作
              </Button>
              <Button variant="danger" onClick={() => setResult('危险操作仅展示，没有删除内容。')}>
                危险操作
              </Button>
              <Button busy busyLabel="正在处理…">
                处理中
              </Button>
              <Button disabled>不可用</Button>
              <IconButton label="搜索示例" onClick={() => setResult('搜索按钮示例已触发。')}>
                <Search size={17} aria-hidden="true" />
              </IconButton>
              <Button
                title={
                  '补充说明：可用鼠标或键盘查看。\n' +
                  '这是一段用于检查长中文和连续标识符的提示。'.repeat(8)
                }
                aria-describedby="showcase-help"
                onClick={() => setResult('提示按钮的原操作仍然生效。')}
              >
                提示示例
              </Button>
            </div>
            <p id="showcase-help" className="hint">
              必要说明保留在页面，提示只补充信息。
            </p>
            <p className="showcase-result" role="status">
              {result || '操作结果会显示在这里。'}
            </p>
          </Card>
        </section>
        <section id="fields" className="showcase-section">
          <Card title="输入与选择" description="标签、帮助、只读、禁用与错误使用同一套字段。">
            <div className="showcase-fields">
              <TextField
                label="搜索内容"
                icon={<Search size={17} />}
                placeholder="输入关键词"
                hint="带图标的输入框，保留完整标签。"
              />
              <PasswordField label="示例密码" autoComplete="off" defaultValue="sample-only" />
              <TextField label="只读内容" readOnly value="合成展示内容" />
              <TextField label="禁用字段" disabled defaultValue="当前不可修改" />
              <TextField
                label="错误字段"
                error="请填写有效内容。"
                hint="错误与帮助分别关联到输入框。"
                defaultValue="格式不正确的内容"
              />
              <TextArea label="说明" rows={3} placeholder="输入较长的中文说明" />
              <Select label="长选项选择器" defaultValue="long">
                <option value="current">当前记录</option>
                <option value="disabled" disabled>
                  不可用记录
                </option>
                <option value="long">
                  用于检查长中文选项在较窄窗口中是否仍能保持布局与操作可达
                </option>
              </Select>
              <Select label="禁用选择器" value="locked" disabled>
                <option value="locked">当前不可修改</option>
              </Select>
              <Select label="长列表选择器" defaultValue="entry-0">
                {Array.from({ length: 50 }, (_, index) => (
                  <option key={index} value={`entry-${index}`}>
                    合成频道 {index + 1}
                  </option>
                ))}
              </Select>
              <DateField label="示例日期" value={date} onValueChange={setDate} />
              <DateField label="禁用日期" value="" onValueChange={() => {}} disabled />
              <NumberField
                label="示例数量"
                min={1}
                max={50}
                value={count}
                onValueChange={setCount}
              />
              <div className="field">
                <label htmlFor="sample-model">模型建议</label>
                <ModelInput
                  id="sample-model"
                  label="模型建议"
                  value={model}
                  onValueChange={setModel}
                  options={['writer-small', 'writer-large', 'image-model']}
                />
              </div>
              <div className="field">
                <label className="check">
                  <CheckboxInput defaultChecked />
                  复选示例
                </label>
                <label className="check">
                  <CheckboxInput indeterminate />
                  部分选择示例
                </label>
                <label className="check">
                  <CheckboxInput disabled />
                  禁用勾选示例
                </label>
              </div>
            </div>
            <form
              noValidate
              onInvalidCapture={(event) => event.preventDefault()}
              onSubmit={(event) => {
                event.preventDefault();
                if (!selection) {
                  setFieldError('请选择一项。');
                  event.currentTarget.querySelector<HTMLButtonElement>('[data-ui-select]')?.focus();
                } else {
                  setFieldError('');
                  setResult('示例表单已通过验证。');
                }
              }}
            >
              <div className="showcase-fields">
                <Select
                  label="必选范围"
                  name="scope"
                  required
                  value={selection}
                  error={fieldError}
                  onValueChange={(selectedValue) => {
                    setSelection(selectedValue);
                    setFieldError('');
                  }}
                >
                  <option value="">请选择范围</option>
                  <option value="current">当前记录</option>
                  <option value="all">全部记录</option>
                </Select>
                <div className="showcase-choice">
                  <Toggle
                    label="合成开关"
                    checked={enabled}
                    onChange={(event) => setEnabled(event.target.checked)}
                    hint={enabled ? '当前已开启' : '当前已关闭'}
                  />
                  <Toggle label="不可用开关" disabled checked readOnly />
                </div>
              </div>
              <Button type="submit" variant="primary">
                验证选择
              </Button>
            </form>
            <div className="showcase-segmented">
              <span className="field-label">分段选择</span>
              <Segmented
                label="预览外观"
                value={theme}
                onChange={setTheme}
                options={[
                  { value: 'light', label: '浅色' },
                  { value: 'dark', label: '深色' },
                ]}
              />
            </div>
          </Card>
        </section>
        <section id="feedback" className="showcase-section">
          <Card
            title="状态与反馈"
            description="文字与图标一起表达状态；只有需要播报的动态反馈启用 live region。"
          >
            <div className="form-actions showcase-statuses">
              <StatusLabel tone="success">已完成</StatusLabel>
              <StatusLabel tone="warning">待处理</StatusLabel>
              <StatusLabel tone="error">失败</StatusLabel>
              <StatusLabel pending>正在读取</StatusLabel>
            </div>
            <div className="form-actions showcase-statuses" role="group" aria-label="排名徽标">
              {[1, 2, 3, 4, 23].map((rank) => (
                <RankBadge key={rank} rank={rank} />
              ))}
            </div>
            <div className="showcase-notices">
              <Notice>普通说明：后续操作可在这里补充上下文。</Notice>
              <Notice tone="success">示例已保存。</Notice>
              <Notice tone="warning">请核对当前选择后再继续。</Notice>
              <Notice tone="error" announce={false}>
                示例连接失败。保留输入，检查后可以重试。
              </Notice>
            </div>
          </Card>
        </section>
        <section id="pagination" className="showcase-section">
          <Card
            title="列表与分页"
            description="展示范围来自调用方；翻页不负责读取数据。"
            actions={
              <Toggle
                label="空列表"
                checked={empty}
                onChange={(event) => {
                  setEmpty(event.target.checked);
                  setPage(1);
                }}
              />
            }
          >
            <ul className="showcase-records" aria-label="合成记录">
              {!empty &&
                Array.from({ length: page === 6 ? 6 : 10 }, (_, index) => (
                  <li key={index}>
                    <span>合成记录 {(page - 1) * 10 + index + 1}</span>
                    <StatusLabel>展示数据</StatusLabel>
                  </li>
                ))}
            </ul>
            <Pagination
              label="合成记录"
              page={page}
              pageSize={10}
              total={empty ? 0 : 56}
              onChange={setPage}
            />
            <div className="showcase-pagination-example">
              <Pagination label="单页记录" page={1} pageSize={20} total={12} onChange={setPage} />
            </div>
            <div className="showcase-pagination-example">
              <Pagination
                label="禁用记录"
                page={2}
                pageSize={20}
                total={47}
                disabled
                onChange={setPage}
              />
            </div>
          </Card>
        </section>
        <section id="cards" className="showcase-section">
          <Card title="紧凑卡片" titleAs="h3" density="compact" flush>
            <div className="ui-card-body">
              <p>媒体卡片采用紧凑标题和无边距内容插槽，封面与操作由调用方组合。</p>
              <Button onClick={() => setResult('紧凑卡片操作已触发。')}>卡片操作</Button>
            </div>
          </Card>
        </section>
        <section id="empty" className="showcase-section">
          <Card title="加载与空态">
            <LoadingState label="正在读取合成内容…" />
            <EmptyState
              icon={<Film size={23} />}
              title="暂无素材"
              description="添加视频后，可以在这里查看和管理任务。"
              actions={
                <Button onClick={() => setResult('添加素材示例已触发。')}>添加素材示例</Button>
              }
            />
          </Card>
        </section>
        <section id="dialogs" className="showcase-section">
          <Card
            title="确认与焦点"
            description="复用业务中的确认框，检查取消、失败重试、忙态锁定与焦点归还。"
          >
            <Button
              onClick={() => {
                setDialogError('');
                setDialog(true);
              }}
            >
              打开确认示例
            </Button>
          </Card>
        </section>
        <footer className="showcase-footer">VideoHub · 本地组件预览</footer>
      </main>
      {dialog && (
        <ConfirmationDialog
          title="确认示例"
          busy={dialogBusy}
          confirmDisabled={!dialogValue.trim()}
          confirmLabel="确认示例"
          showClose
          initialFocus="input"
          cancel={() => setDialog(false)}
          confirm={() => {
            setDialogError('');
            setDialogBusy(true);
          }}
        >
          <TextField
            label="示例名称"
            value={dialogValue}
            disabled={dialogBusy}
            onChange={(event) => setDialogValue(event.target.value)}
          />
          <Select
            label="弹窗范围"
            value={selection}
            onValueChange={setSelection}
            disabled={dialogBusy}
          >
            <option value="">请选择范围</option>
            <option value="current">当前记录</option>
            <option value="all">全部记录</option>
          </Select>
          <DateField label="弹窗日期" value={date} onValueChange={setDate} disabled={dialogBusy} />
          <Toggle
            label="模拟保存失败"
            checked={simulateFailure}
            disabled={dialogBusy}
            onChange={(event) => setSimulateFailure(event.target.checked)}
          />
          <p className="hint">确认操作在本页等待 1.5 秒，用于检查忙碌状态。</p>
          <Button title="只关闭补充提示，不放弃本次编辑。">弹窗提示示例</Button>
          {dialogError && <Notice tone="error">{dialogError}</Notice>}
        </ConfirmationDialog>
      )}
    </div>
  );
}
