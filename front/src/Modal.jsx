import React,{useRef,useEffect} from 'react';
import {X} from 'lucide-react';

export default function Modal({title,onClose,children,className=''}) {
  const dialog = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement;
    const node = dialog.current;
    const selector = 'button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),a[href]';
    (node.querySelector('[data-initial-focus]') || node.querySelector(selector))?.focus();
    const onKey = e => {
      if(e.key === 'Escape' && !e.isComposing) closeRef.current();
      if(e.key === 'Tab') {
        const fields = [...node.querySelectorAll(selector)];
        const first = fields[0], last = fields[fields.length - 1];
        if(e.shiftKey && document.activeElement === first) {e.preventDefault();last?.focus();}
        else if(!e.shiftKey && document.activeElement === last) {e.preventDefault();first?.focus();}
      }
    };
    document.addEventListener('keydown', onKey);
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {document.removeEventListener('keydown',onKey);document.body.style.overflow=originalOverflow;previous?.focus();};
  },[]);
  return <div className="overlay" onClick={onClose}><section ref={dialog} className={'modal '+className} role="dialog" aria-modal="true" aria-label={title} onClick={e=>e.stopPropagation()}><header><h2>{title}</h2><button className="icon-button" onClick={onClose} aria-label="닫기"><X/></button></header><div className="modal-body">{children}</div></section></div>;
}
