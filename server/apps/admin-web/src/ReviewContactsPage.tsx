import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, ImagePlus, Plus, QrCode, ShieldCheck, Trash2 } from 'lucide-react';
import { TextArea } from '@videobuddy/platform-ui/components/ui';
import { Input } from '@videobuddy/platform-ui/console/primitives/input';
import { AdminError } from './api';
import { api, useQuery } from './member-api';
import {
  Alert,
  Badge,
  Button,
  Card,
  Data,
  Form,
  Notice,
  TextField,
  useMutation,
  type RevisionValue,
} from './shared';
import { useAdminDraft } from './useAdminDraft';
import './settings.css';

type Contact = { label: string; image: string };
type Contacts = { revision: RevisionValue; message: string; items: Contact[] };
type ContactDraft = Contact & { id: number };
type ImageType = 'image/png' | 'image/jpeg';
const path = '/review-contacts';
const maxItems = 8;
const maxImageBytes = 256 * 1024;
const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];

function encode(canvas: HTMLCanvasElement, type: ImageType, quality?: number) {
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
}

function dataURL(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('无法读取图片。'));
    reader.onerror = () => reject(new Error('无法读取图片。'));
    reader.readAsDataURL(blob);
  });
}

async function prepareImage(file: File) {
  if (file.size > 8 * 1024 * 1024) throw new Error('请选择 8 MiB 以内的 PNG 或 JPG 图片。');
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const png = pngSignature.every((byte, index) => header[index] === byte);
  const jpeg = header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
  if (!png && !jpeg) throw new Error('请选择 PNG 或 JPG 图片。');

  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('无法读取图片，请重新选择。');
  });
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('无法处理图片，请重试。');
    const longest = Math.max(bitmap.width, bitmap.height);
    let previousSize = 0;
    for (const limit of [1024, 768, 576, 432]) {
      const size = Math.min(longest, limit);
      if (size === previousSize) continue;
      previousSize = size;
      const ratio = size / longest;
      canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
      canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const lossless = await encode(canvas, 'image/png');
      if (lossless?.type === 'image/png' && lossless.size > 0 && lossless.size <= maxImageBytes)
        return await dataURL(lossless);
      const compressed = await encode(canvas, 'image/jpeg', 0.9);
      if (
        compressed?.type === 'image/jpeg' &&
        compressed.size > 0 &&
        compressed.size <= maxImageBytes
      )
        return await dataURL(compressed);
    }
    throw new Error('图片压缩后仍超过 256 KiB，请裁去二维码周围的背景后重试。');
  } finally {
    bitmap.close();
  }
}

function ContactEditor({ initial, refresh }: { initial: Contacts; refresh: () => void }) {
  const prefix = useId();
  const [saved, setSaved] = useState(initial);
  const [message, setMessage] = useState(initial.message);
  const [items, setItems] = useState<ContactDraft[]>(() =>
    initial.items.map((item, id) => ({ ...item, id })),
  );
  const [notice, setNotice] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [imageError, setImageError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [conflict, setConflict] = useState(false);
  const nextId = useRef(initial.items.length);
  const focusAfterEdit = useRef<string | undefined>(undefined);
  const mutation = useMutation();
  const busy = uploading || mutation.pending;
  const dirty =
    message !== saved.message ||
    items.length !== saved.items.length ||
    items.some(
      (item, index) =>
        item.label !== saved.items[index]?.label || item.image !== saved.items[index]?.image,
    );
  const confirmLeave = useAdminDraft(dirty, '注册审核联系方式', busy);
  const nameId = (id: number) => prefix + '-contact-' + id;

  useLayoutEffect(() => {
    if (!focusAfterEdit.current) return;
    document.getElementById(focusAfterEdit.current)?.focus();
    focusAfterEdit.current = undefined;
  }, [items]);

  function changeItems(update: (items: ContactDraft[]) => ContactDraft[]) {
    setNotice('');
    setImageError('');
    setAttempted(false);
    setItems(update);
  }

  function patch(id: number, patch: Partial<Contact>) {
    changeItems((rows) => rows.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  async function upload(id: number, file: File) {
    setUploading(true);
    setNotice('');
    setImageError('');
    setAttempted(false);
    try {
      patch(id, { image: await prepareImage(file) });
    } catch (error) {
      setImageError(error instanceof Error ? error.message : '无法处理图片，请重试。');
    } finally {
      setUploading(false);
    }
  }

  function add() {
    const item = { id: nextId.current++, label: '', image: '' };
    focusAfterEdit.current = nameId(item.id);
    changeItems((rows) => [...rows, item]);
  }

  function move(index: number, delta: -1 | 1, control: HTMLButtonElement) {
    const destination = index + delta;
    if (destination < 0 || destination >= items.length) return;
    const item = items[index];
    focusAfterEdit.current = control.id;
    changeItems((rows) => {
      const next = [...rows];
      [next[destination], next[index]] = [next[index], next[destination]];
      return next;
    });
    setAnnouncement(`${item.label.trim() || '二维码'}已移至第 ${destination + 1} 位。`);
  }

  function remove(index: number) {
    const next = items[index + 1] ?? items[index - 1];
    focusAfterEdit.current = next ? nameId(next.id) : prefix + '-add';
    const item = items[index];
    changeItems((rows) => rows.filter((row) => row.id !== item.id));
    setAnnouncement(`已移除${item.label.trim() || '二维码'}。`);
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || conflict) return;
    setNotice('');
    setImageError('');
    setAttempted(true);
    void mutation.run(async () => {
      const text = message.trim();
      const contacts = items.map(({ label, image }) => ({ label: label.trim(), image }));
      if ([...text].length > 300 || (contacts.length > 0 && !text))
        throw new Error('请填写扫码提示语，最多 300 个字。');
      if (contacts.some(({ label }) => !label || [...label].length > 32))
        throw new Error('请为每个二维码填写名称，最多 32 个字。');
      if (contacts.some(({ image }) => !image)) throw new Error('请为每个二维码上传图片。');
      try {
        const response = await api<Contacts>(path, {
          data: { revision: saved.revision, message: text, items: contacts },
        });
        setSaved(response);
        setMessage(response.message);
        setItems(response.items.map((item, index) => ({ ...item, id: items[index].id })));
        setNotice(
          response.items.length
            ? '已保存，待审核用户可以查看这些联系方式。'
            : '已保存，待审核用户将不再看到二维码。',
        );
      } catch (error) {
        if (error instanceof AdminError && error.status === 409) {
          setConflict(true);
          throw new Error('联系方式已被更新。请重新读取设置后再保存。');
        }
        throw error;
      }
    });
  }

  return (
    <Form
      method="post"
      action="/admin-api/review-contacts"
      className="mail-console-form admin-settings-form"
      onSubmit={save}
    >
      <div className="mail-console-header">
        <div className="mail-console-heading">
          <h2>注册审核联系方式</h2>
          <span className="mail-heading-divider" aria-hidden="true" />
          <p>桌面客户端会在待审核时显示已保存的扫码提示和二维码。</p>
        </div>
        <div className="mail-console-badges">
          {dirty && <Badge tone="warning">未保存更改</Badge>}
          <Badge tone={items.length > 0 ? 'success' : 'neutral'}>
            {items.length > 0 ? `已配置 ${items.length} 组二维码` : '客户端暂不展示'}
          </Badge>
        </div>
      </div>

      <fieldset className="admin-contact-fields" disabled={busy || conflict}>
        <legend className="sr-only">编辑联系方式</legend>
        <div className="mail-console-section">
          <div className="mail-section-bar" aria-hidden="true">
            <span className="mail-section-heading">客户端引导文案</span>
            <span className="mail-section-caption">待审核页面顶部展示，建议注明备注要求</span>
          </div>
          <TextArea
            label="扫码提示语"
            name="message"
            rows={3}
            maxLength={600}
            hint="最多 300 个字。"
            required={items.length > 0}
            value={message}
            onChange={(event) => {
              setMessage(event.target.value);
              setNotice('');
              setAttempted(false);
            }}
          />
        </div>

        <div className="mail-console-section mail-console-section-divider">
          <div className="admin-settings-toolbar">
            <div>
              <h3 id={prefix + '-heading'}>联系二维码</h3>
              <p className="console-note">
                最多 {maxItems} 张 PNG 或 JPG 图片，单张可上传至 8 MiB。
              </p>
            </div>
            <Button id={prefix + '-add'} disabled={items.length >= maxItems} onClick={add}>
              <Plus aria-hidden="true" size={16} />
              添加二维码
            </Button>
          </div>
          {items.length > 0 ? (
            <ol role="list" aria-labelledby={prefix + '-heading'} className="admin-contact-list">
              {items.map((item, index) => {
                const label = item.label.trim() || '二维码 ' + (index + 1);
                return (
                  <li key={item.id}>
                    <fieldset className="admin-contact-row">
                      <legend className="sr-only">二维码 {index + 1}</legend>
                      <label className="admin-contact-image">
                        <Input
                          className="ui-visually-hidden !h-px !min-h-0 !w-px !border-0 !p-0"
                          type="file"
                          name={'image-' + item.id}
                          aria-label={item.image ? '更换图片' : '上传图片'}
                          accept="image/png,image/jpeg,.png,.jpg,.jpeg"
                          onChange={(event) => {
                            const file = event.currentTarget.files?.[0];
                            event.currentTarget.value = '';
                            if (file) void upload(item.id, file);
                          }}
                        />
                        {/^data:image\/(png|jpeg);base64,/.test(item.image) ? (
                          <img src={item.image} alt={label + '预览'} width={256} height={256} />
                        ) : (
                          <span className="admin-contact-placeholder-icon" aria-hidden="true">
                            <ImagePlus size={22} />
                          </span>
                        )}
                        <span>{item.image ? '更换图片' : '上传图片'}</span>
                      </label>
                      <div className="admin-contact-content">
                        <div className="admin-contact-slot-bar" aria-hidden="true">
                          <span className="admin-contact-slot-chip">
                            <QrCode size={12} /> 展位 #{String(index + 1).padStart(2, '0')}
                          </span>
                        </div>
                        <TextField
                          id={nameId(item.id)}
                          label="显示名称"
                          name={'label-' + item.id}
                          placeholder="例如：微信客服…"
                          maxLength={64}
                          hint="最多 32 个字。"
                          required
                          value={item.label}
                          onChange={(event) => patch(item.id, { label: event.target.value })}
                        />
                        <div className="admin-contact-actions">
                          <Button
                            id={nameId(item.id) + '-up'}
                            variant="ghost"
                            size="sm"
                            aria-label={'上移 ' + label}
                            aria-disabled={index === 0}
                            onClick={(event) => move(index, -1, event.currentTarget)}
                          >
                            <ArrowUp aria-hidden="true" size={14} />
                            上移
                          </Button>
                          <Button
                            id={nameId(item.id) + '-down'}
                            variant="ghost"
                            size="sm"
                            aria-label={'下移 ' + label}
                            aria-disabled={index === items.length - 1}
                            onClick={(event) => move(index, 1, event.currentTarget)}
                          >
                            <ArrowDown aria-hidden="true" size={14} />
                            下移
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                            aria-label={'移除 ' + label}
                            onClick={() => remove(index)}
                          >
                            <Trash2 aria-hidden="true" size={14} />
                            移除
                          </Button>
                        </div>
                      </div>
                    </fieldset>
                  </li>
                );
              })}
            </ol>
          ) : (
            <div className="admin-contact-empty" aria-hidden="true">
              <QrCode size={20} />
              <span>暂未配置联系二维码，点击右上角「添加二维码」可新增客服通道。</span>
            </div>
          )}
        </div>
      </fieldset>
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {(uploading || imageError || (attempted && mutation.error) || notice) && (
        <div className="mail-console-feedback">
          {uploading && <Notice>正在处理图片…</Notice>}
          <Alert>{imageError || (attempted && mutation.error)}</Alert>
          {notice && <Notice tone="success">{notice}</Notice>}
        </div>
      )}
      <div className="admin-settings-footer mail-console-footer">
        <p className="console-note mail-security-note">
          <ShieldCheck size={15} aria-hidden="true" />
          <span>未添加二维码时，待审核页面会隐藏联系方式。</span>
        </p>
        <div className="admin-settings-actions">
          {conflict && (
            <Button
              onClick={async () => {
                if (await confirmLeave()) refresh();
              }}
            >
              重新读取设置
            </Button>
          )}
          <Button
            type="submit"
            variant="primary"
            busy={mutation.pending}
            disabled={uploading || conflict}
          >
            保存联系方式
          </Button>
        </div>
      </div>
    </Form>
  );
}

export function ReviewContactsPage() {
  const [version, setVersion] = useState(0);
  const query = useQuery<Contacts>(path, version);
  const refresh = () => setVersion((current) => current + 1);
  return (
    <div className="vb-tray">
      <Card flush className="admin-settings-card mail-console-card">
        <Data query={query} onRetry={refresh}>
          {(initial) => (
            <ContactEditor key={String(initial.revision)} initial={initial} refresh={refresh} />
          )}
        </Data>
      </Card>
    </div>
  );
}
