'use client';

import { useId } from 'react';
import Link from 'next/link';
import { ArrowLeft, ShieldAlert } from 'lucide-react';

export function AccessDeniedState({
  title = '暂无访问权限',
  description = '当前账号没有访问此页面的权限。',
  destination = '/launches',
  destinationLabel = '返回发布日历',
}: {
  title?: string;
  description?: string;
  destination?: string;
  destinationLabel?: string;
}) {
  const titleId = useId();
  return (
    <section className="vh-box vh-empty matrix-access-state" role="alert" aria-labelledby={titleId}>
      <ShieldAlert size={28} aria-hidden="true" />
      <h1 id={titleId}>{title}</h1>
      <p>{description}</p>
      <Link className="matrix-state-link" href={destination}>
        <ArrowLeft size={15} aria-hidden="true" />
        {destinationLabel}
      </Link>
    </section>
  );
}
