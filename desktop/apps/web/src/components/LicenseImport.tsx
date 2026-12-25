import { useEffect, useId, useRef, useState } from 'react';
import { FileCheck2, Upload } from 'lucide-react';
import { Button, Input } from './ui';

export function LicenseImport({
  busy,
  sessionScope,
  submit,
}: {
  busy: boolean;
  sessionScope: string | null | undefined;
  submit: (content: string, sessionScope: string) => Promise<boolean>;
}) {
  const id = useId();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const generation = useRef(0);
  const active = useRef(false);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  const valid = file !== null && file.size > 0 && file.size <= 16384;
  const locked = busy || reading;
  return (
    <form
      className="account-license-import"
      noValidate
      onInvalidCapture={(event) => event.preventDefault()}
      onSubmit={(event) => {
        event.preventDefault();
        if (active.current || locked) return;
        if (!valid || !sessionScope) {
          setError(
            !sessionScope
              ? '请刷新账号状态后重新选择授权文件。'
              : '请选择不超过 16 KiB 的 LIC 文件。',
          );
          return;
        }
        const current = ++generation.current;
        active.current = true;
        setReading(true);
        setError('');
        void (async () => {
          try {
            const content = await file.text();
            if (current !== generation.current) return;
            await submit(content, sessionScope);
          } catch {
            if (current === generation.current) setError('无法读取授权文件，请重新选择后重试。');
          } finally {
            if (current === generation.current) {
              active.current = false;
              setReading(false);
            }
          }
        })();
      }}
    >
      <label className={`account-license-picker ${locked ? 'is-disabled' : ''}`} htmlFor={id}>
        {file ? (
          <FileCheck2 size={24} aria-hidden="true" />
        ) : (
          <Upload size={24} aria-hidden="true" />
        )}
        <span>
          <strong>{file ? file.name : '选择 LIC 授权文件'}</strong>
          <small>{file ? '已选择，可重新选择文件' : '点击选择 .lic 文件，最大 16 KiB'}</small>
        </span>
        <Input
          id={id}
          type="file"
          accept=".lic"
          className="min-h-0 border-0 p-0"
          aria-label="LIC 授权文件"
          disabled={locked}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : `${id}-help`}
          onChange={(event) => {
            const next = event.target.files?.[0] ?? null;
            setFile(next);
            setError(
              next && (next.size === 0 || next.size > 16384)
                ? '请选择不超过 16 KiB 的 LIC 文件。'
                : '',
            );
          }}
        />
      </label>
      {error && (
        <p id={`${id}-error`} role="alert" className="error">
          {error}
        </p>
      )}
      <div className="account-license-submit">
        <p id={`${id}-help`}>首次激活绑定当前软件账号及此设备。重复导入不会延长有效期。</p>
        <Button type="submit" variant="primary" busy={locked} disabled={!valid || !sessionScope}>
          导入并激活
        </Button>
      </div>
    </form>
  );
}
