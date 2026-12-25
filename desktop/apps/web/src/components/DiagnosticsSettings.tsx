import { useState } from 'react';
import { Download, FolderOpen } from 'lucide-react';
import { exportDiagnostics, openLogDirectory } from '../api/diagnostics';
import { nativeAvailable } from '../api/settings';
import { ConfirmationDialog } from './ConfirmationDialog';
import { Button } from './ui';

export function DiagnosticsSettings() {
  const [confirm, setConfirm] = useState(false);
  const [opening, setOpening] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [exportError, setExportError] = useState('');

  async function open() {
    setOpening(true);
    setError('');
    try {
      await openLogDirectory();
    } catch {
      setError('无法打开日志目录，请检查权限后重试。');
    } finally {
      setOpening(false);
    }
  }

  async function save() {
    setExporting(true);
    setExportError('');
    try {
      const saved = await exportDiagnostics();
      setConfirm(false);
      if (saved) setMessage('诊断包已保存，可将 ZIP 文件发送给客服。');
    } catch {
      setExportError('诊断包未能保存。请选择一个新的 ZIP 文件名，并检查磁盘空间与目录权限。');
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <div
        className="form-actions settings-actions settings-diagnostics-actions"
        role="group"
        aria-label="客服诊断"
      >
        <Button
          disabled={!nativeAvailable}
          busy={opening}
          busyLabel="正在打开…"
          onClick={() => void open()}
        >
          <FolderOpen size={16} aria-hidden="true" />
          打开日志目录
        </Button>
        <Button
          disabled={!nativeAvailable}
          onClick={() => {
            setExportError('');
            setMessage('');
            setConfirm(true);
          }}
        >
          <Download size={16} aria-hidden="true" />
          导出诊断包
        </Button>
      </div>
      {(!nativeAvailable || error || message) && (
        <div className="settings-update-details">
          {!nativeAvailable && <p className="hint">请在 Windows 客户端使用客服诊断。</p>}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {message && (
            <p role="status" aria-live="polite">
              {message}
            </p>
          )}
        </div>
      )}
      {confirm && (
        <ConfirmationDialog
          title="导出诊断包"
          icon={<Download size={19} aria-hidden="true" />}
          busy={exporting}
          confirmLabel={exporting ? '正在导出…' : '选择保存位置'}
          confirm={() => void save()}
          cancel={() => setConfirm(false)}
        >
          <p>ZIP 文件包含最近 14 天内保留的运行日志、应用会话信息和脱敏后的设置摘要。</p>
          <p>当前工作区最多包含最近 50 个任务的阶段历史，包括任务编号、状态和耗时。</p>
          {exportError && (
            <p className="error" role="alert">
              {exportError}
            </p>
          )}
        </ConfirmationDialog>
      )}
    </>
  );
}
