import { SearchX } from 'lucide-react';

export default function NotFound() {
  return (
    <main className="vh-error-route" aria-labelledby="matrix-not-found-title">
      <SearchX size={28} aria-hidden="true" />
      <h1 id="matrix-not-found-title">找不到这个页面</h1>
      <p>地址可能已经变化，或者当前账号没有可访问的入口。</p>
      <a className="matrix-state-link" href="/launches">
        返回发布日历
      </a>
    </main>
  );
}
