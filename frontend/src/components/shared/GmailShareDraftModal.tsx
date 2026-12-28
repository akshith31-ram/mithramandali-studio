import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, Check, Mail, Save, Send, X } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { ApiEnvelope } from '@/lib/googleWorkspace';
import { Button, FieldLabel, Input, Panel, Textarea } from '@/components/ui/primitives';

interface Props {
  open: boolean;
  defaultSubject: string;
  defaultBody: string;
  onClose: () => void;
}

export const GmailShareDraftModal: React.FC<Props> = ({
  open,
  defaultSubject,
  defaultBody,
  onClose,
}) => {
  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [subject, setSubject] = useState(defaultSubject);
  const [body, setBody] = useState(defaultBody);
  const [confirmSend, setConfirmSend] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (open) {
      setSubject(defaultSubject);
      setBody(defaultBody);
      setConfirmSend(false);
      setStatusMsg(null);
    }
  }, [open, defaultSubject, defaultBody]);

  if (!open) return null;

  const handleSaveDraft = async () => {
    if (!to.trim() || !subject.trim()) {
      setStatusMsg({ ok: false, text: 'Enter recipient email and subject.' });
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await apiFetch<ApiEnvelope<{ id: string }>>('/api/google/gmail/drafts', {
        method: 'POST',
        body: JSON.stringify({ to: to.trim(), cc: cc.trim(), subject: subject.trim(), body_text: body }),
      });
      if (!res.ok) {
        setStatusMsg({ ok: false, text: res.error || 'Could not create Gmail draft.' });
        return;
      }
      toast.success('Gmail draft saved cleanly (not sent)');
      setStatusMsg({ ok: true, text: `Saved draft in Gmail (ID: ${res.data?.id}). Review in Gmail anytime.` });
    } catch (err) {
      setStatusMsg({ ok: false, text: err instanceof Error ? err.message : 'Draft failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmedSend = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await apiFetch<ApiEnvelope<{ id: string }>>('/api/google/gmail/send', {
        method: 'POST',
        body: JSON.stringify({
          to: to.trim(),
          cc: cc.trim(),
          subject: subject.trim(),
          body_text: body,
          confirmed: true,
        }),
      });
      if (!res.ok) {
        setStatusMsg({ ok: false, text: res.error || 'Failed to send email.' });
        return;
      }
      toast.success('Email sent via Gmail');
      onClose();
    } catch (err) {
      setStatusMsg({ ok: false, text: err instanceof Error ? err.message : 'Send failed.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" data-testid="gmail-share-modal">
      <Panel className="w-full max-w-xl p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2.5">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Mail className="w-4 h-4 text-[var(--mandali-gold)]" />
            Draft Share Email (Crew / Producer Review)
          </div>
          <button type="button" onClick={onClose} className="p-1 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <FieldLabel>To (Recipient Email)</FieldLabel>
              <Input
                value={to}
                onChange={(e) => setTo(e.target.value)}
                placeholder="dop@crew.com, producer@example.com"
                required
              />
            </div>
            <div>
              <FieldLabel>CC (Optional)</FieldLabel>
              <Input value={cc} onChange={(e) => setCc(e.target.value)} placeholder="assistant@crew.com" />
            </div>
          </div>
          <div>
            <FieldLabel>Subject</FieldLabel>
            <Input value={subject} onChange={(e) => setSubject(e.target.value)} required />
          </div>
          <div>
            <FieldLabel>Message (Includes Linked Google Workspace URLs)</FieldLabel>
            <Textarea rows={6} value={body} onChange={(e) => setBody(e.target.value)} />
          </div>
        </div>

        {statusMsg && (
          <div
            className={`p-2.5 rounded text-xs border ${
              statusMsg.ok
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                : 'bg-[var(--mithra-red-soft)] border-[var(--mithra-red)]/50 text-[var(--status-danger)]'
            }`}
          >
            {statusMsg.text}
          </div>
        )}

        {confirmSend ? (
          <div className="p-3 rounded-[5px] bg-[var(--mithra-red-soft)] border border-[var(--mithra-red)] space-y-2">
            <div className="flex items-start gap-2 text-xs text-[var(--status-danger)]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Explicit confirmation required: Send this email now to <strong>{to || '(empty recipient)'}</strong>?
              </span>
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="secondary" onClick={() => setConfirmSend(false)}>
                Back
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={handleConfirmedSend}
                disabled={busy || !to.trim() || !subject.trim()}
              >
                <Check className="w-3.5 h-3.5" /> Confirm & Send
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
            <Button size="sm" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button size="sm" variant="gold" onClick={handleSaveDraft} disabled={busy}>
              <Save className="w-3.5 h-3.5" /> Save Gmail Draft
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                if (!to.trim() || !subject.trim()) {
                  setStatusMsg({ ok: false, text: 'Enter recipient email and subject first.' });
                  return;
                }
                setConfirmSend(true);
              }}
              disabled={busy}
            >
              <Send className="w-3.5 h-3.5" /> Review & Send...
            </Button>
          </div>
        )}
      </Panel>
    </div>
  );
};
