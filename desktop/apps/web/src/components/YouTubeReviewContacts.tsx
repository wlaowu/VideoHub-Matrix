import { useRef, useState } from 'react';
import type { AccessReviewContacts } from '../api/youtubeAccess';
import { Button } from './ui';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from './ui/primitives/dialog';

export function ReviewContacts({
  contacts,
  reload,
}: {
  contacts?: AccessReviewContacts;
  reload: () => void;
}) {
  const [open, setOpen] = useState(true);
  const [expanded, setExpanded] = useState<{
    revision: string;
    index: number;
  } | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [failed, setFailed] = useState(new Map<number, string>());
  if (!contacts?.items.length) return null;
  const selected = expanded?.revision === contacts.revision ? expanded.index : null;
  const single = contacts.items.length === 1 && selected === null;

  return (
    <Dialog
      modal
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setExpanded(null);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="primary" className="yt-auth-submit">
          查看二维码
        </Button>
      </DialogTrigger>
      <DialogContent
        ref={dialogRef}
        tabIndex={-1}
        showCloseButton
        className="yt-studio-dialog yt-contacts-dialog"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          dialogRef.current?.focus({ preventScroll: true });
        }}
        onEscapeKeyDown={(event) => {
          if (selected === null) return;
          event.preventDefault();
          setExpanded(null);
        }}
      >
        <DialogHeader className="yt-studio-dialog-head">
          <DialogTitle className="yt-studio-dialog-title">等待审核，扫码联系客服</DialogTitle>
        </DialogHeader>
        <div className="yt-studio-dialog-body">
          <DialogDescription className="yt-contact-message" hidden={selected !== null}>
            {contacts.message}
          </DialogDescription>
          <div
            className="yt-contact-grid"
            data-expanded={selected !== null}
            data-single={single || undefined}
          >
            {contacts.items.map((item, index) => {
              const large = selected === index;
              if (failed.get(index) === item.image) {
                return (
                  <div key={index} className="yt-contact-error" hidden={selected !== null}>
                    <strong>{item.label}</strong>
                    <span role="alert">二维码加载失败</span>
                    <Button onClick={reload}>重新加载</Button>
                  </div>
                );
              }
              return (
                <Button
                  key={index}
                  className="yt-contact-code"
                  hidden={selected !== null && !large}
                  aria-expanded={large}
                  aria-label={large ? '返回全部二维码' : `放大${item.label}二维码`}
                  onClick={() => setExpanded(large ? null : { index, revision: contacts.revision })}
                >
                  <img
                    src={item.image}
                    alt={`${item.label}二维码`}
                    width={144}
                    height={144}
                    onError={() => {
                      if (large) setExpanded(null);
                      setFailed((current) => new Map(current).set(index, item.image));
                    }}
                  />
                  <strong>{item.label}</strong>
                  {large && <small>返回全部二维码</small>}
                </Button>
              );
            })}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
