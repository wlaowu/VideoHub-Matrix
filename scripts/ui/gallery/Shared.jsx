import { useLayoutEffect, useState } from 'react';
import catalog from '../catalog.json';
import logo from '../../../desktop/crates/desktop-shell/icons/source.svg';
import './gallery.css';

const examples = [
  ['standard', '标准分页', '素材库'],
  ['comparison', '同规格对照', '发布记录'],
  ['compact', '窄容器', '任务面板'],
  ['cursor', '未知总数', '操作日志'],
  ['busy', '请求中', '导入记录'],
  ['empty', '空结果', '搜索结果'],
];

function Example({ name, title, label, Pager }) {
  const [page, onChange] = useState(1);
  return (
    <article className="spec">
      <div className="spec-caption">
        <b>{title}</b>
        <span>{label}</span>
      </div>
      <div data-example={name}>
        <Pager
          label={label}
          page={page}
          onChange={onChange}
          compact={name === 'compact'}
          cursor={name === 'cursor'}
          disabled={name === 'busy'}
          empty={name === 'empty'}
        />
      </div>
    </article>
  );
}

function FormExample({ desktop, Input, Select, Button }) {
  const [name, setName] = useState('');
  const [group, setGroup] = useState('素材库');
  const [result, setResult] = useState('');
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <h2>
        表单与操作 <code>{desktop ? 'TextField' : 'Input'} · Select · Button</code>
      </h2>
      <form
        className="spec"
        data-example="form"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim()) setResult(group + ' · ' + name.trim());
        }}
      >
        <div className="spec-fields">
          <Input
            label="名称"
            name="sampleName"
            placeholder="例如，夏日片段…"
            autoComplete="off"
            maxLength={48}
            value={name}
            onChange={(event) => setName(event.target.value)}
            {...(desktop ? {} : { disableForm: true, removeError: true })}
          />
          <Select
            name="sampleGroup"
            label="所属列表"
            value={group}
            {...(desktop
              ? { onValueChange: setGroup }
              : {
                  disableForm: true,
                  hideErrors: true,
                  onChange: (event) => setGroup(event.target.value),
                })}
          >
            <option value="素材库">素材库</option>
            <option value="发布记录">发布记录</option>
          </Select>
          <Button
            type="submit"
            disabled={!name.trim()}
            {...(desktop ? { variant: 'primary' } : {})}
          >
            应用示例
          </Button>
        </div>
        <p role="status">{result || '仅在当前预览中生效。'}</p>
      </form>
      <Button
        variant="navigation"
        aria-expanded={expanded}
        aria-controls="navigation-preview"
        onClick={() => setExpanded(!expanded)}
      >
        采集中心
      </Button>
      <div id="navigation-preview" hidden={!expanded}>
        采集任务 · 采集记录
      </div>
    </>
  );
}

export function Gallery({ target, Pager, Reset, fields, children }) {
  const [version, setVersion] = useState(0);
  const [theme, setTheme] = useState('light');
  const [skin, setSkin] = useState('emerald');
  const [query, setQuery] = useState('');
  const desktop = target === 'desktop';
  const emerald = !desktop && skin === 'emerald';
  useLayoutEffect(() => {
    const mode = theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = mode;
    document.documentElement.dataset.contrast = theme === 'contrast' ? 'high' : 'normal';
    document.body.className = mode;
  }, [theme]);
  const groups = catalog[target]
    .map((group) => ({
      ...group,
      names: group.names.filter((name) =>
        [name, group.title, group.use].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
      ),
    }))
    .filter((group) => group.names.length);
  return (
    <div
      className="gallery-frame"
      data-platform={target}
      data-matrix-theme={emerald ? 'emerald' : undefined}
    >
      <a className="skip-examples" href="#examples">
        跳到组件示例
      </a>
      <header className="gallery-bar">
        <div className="gallery-brand" translate="no">
          <img src={logo} width="28" height="28" alt="" />
          VideoHub Matrix
        </div>
        <nav aria-label="平台">
          <a href="./index.html" aria-current={desktop ? 'page' : undefined}>
            桌面端
          </a>
          <a href="./web.html" aria-current={desktop ? undefined : 'page'}>
            管理台
          </a>
        </nav>
        <div className="gallery-options">
          {!desktop && (
            <select
              id="skin"
              name="skin"
              aria-label="管理台外观"
              value={skin}
              onChange={(event) => setSkin(event.target.value)}
            >
              <option value="emerald">翡翠曜石</option>
              <option value="postiz">Postiz 原主题</option>
            </select>
          )}
          <select
            id="theme"
            name="theme"
            aria-label="预览主题"
            value={theme}
            onChange={(event) => setTheme(event.target.value)}
          >
            <option value="light">浅色</option>
            <option value="dark">深色</option>
            {desktop && <option value="contrast">高对比</option>}
          </select>
        </div>
      </header>
      <div className="gallery-body">
        <div className="gallery-row">
          <div>
            <h1>组件展示中心</h1>
            <p className="spec-advice">
              {desktop
                ? '桌面端 · 电光蓝'
                : emerald
                ? '管理台 · 翡翠曜石'
                : '管理台 · Postiz 原主题'}
              　/　
              <a href="#registry">查看组件目录</a>
            </p>
          </div>
          <Reset onReset={() => setVersion((value) => value + 1)} />
        </div>
        <section key={version} id="examples" tabIndex={-1}>
          {children}
          <h2>
            分页 <code>Pagination</code>
          </h2>
          <div className="spec-grid">
            {examples.map(([name, title, label]) => (
              <Example key={name} name={name} title={title} label={label} Pager={Pager} />
            ))}
          </div>
          <FormExample desktop={desktop} {...fields} />
        </section>
        <section id="registry">
          <div className="gallery-row">
            <h2>
              组件目录 <code>{groups.flatMap((group) => group.names).length}</code>
            </h2>
            <input
              name="catalogQuery"
              autoComplete="off"
              spellCheck={false}
              type="search"
              aria-label="搜索组件"
              placeholder="按名称或用途搜索…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <p>
            公共入口　
            <code translate="no">
              {desktop
                ? 'desktop/apps/web/src/components/ui'
                : '@gitroom/frontend/components/matrix/ui'}
            </code>
          </p>
          {groups.map((group) => (
            <article key={group.title}>
              <h3>{group.title}</h3>
              <p>{group.use}</p>
              <div className="spec-list" translate="no">
                {group.names.map((name) => (
                  <code key={name}>{name}</code>
                ))}
              </div>
            </article>
          ))}
          {!groups.length && <p role="status">没有匹配的组件，试试其他名称或用途。</p>}
        </section>
      </div>
    </div>
  );
}
