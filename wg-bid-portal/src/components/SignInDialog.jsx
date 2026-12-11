import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../i18n/index.jsx';
import { useAuth } from '../auth/AuthContext.jsx';
import SignInForm from './SignInForm.jsx';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

// Sign-in from the top bar, for cleaners, directors and admins. It closes by itself once a session exists.
export default function SignInDialog({ open, onClose }) {
  const { t } = useI18n();
  const { session } = useAuth();
  const box = useRef(null);

  useEffect(() => { if (open && session) onClose(); }, [open, session, onClose]);

  useEffect(() => {
    if (!open) return undefined;
    const opener = document.activeElement;
    const first = box.current && box.current.querySelector('input');
    if (first) first.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') { onClose(); return; }
      if (e.key !== 'Tab' || !box.current) return;
      const items = [...box.current.querySelectorAll(FOCUSABLE)];
      if (!items.length) return;
      const head = items[0];
      const tail = items[items.length - 1];
      if (e.shiftKey && document.activeElement === head) { e.preventDefault(); tail.focus(); }
      else if (!e.shiftKey && document.activeElement === tail) { e.preventDefault(); head.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (opener && opener.focus) opener.focus();
    };
  }, [open, onClose]);

  if (!open || session) return null;
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="panel dialog" role="dialog" aria-modal="true" aria-label={t('signin.topTitle')} ref={box}>
        <button type="button" className="btn btn-small dialog-close" onClick={onClose} aria-label={t('common.close')}>
          <X size={16} aria-hidden="true" />
        </button>
        <SignInForm idPrefix="topbar" titleKey="signin.topTitle" bodyKey="signin.topBody" />
      </div>
    </div>
  );
}
