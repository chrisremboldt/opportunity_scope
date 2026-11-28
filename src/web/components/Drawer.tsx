import { ReactNode, useEffect } from 'react';
export default function Drawer({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
 useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, [onClose]);
 return <div className="drawer-backdrop" onMouseDown={onClose}><aside className="drawer" role="dialog" aria-modal="true" aria-label={title} onMouseDown={e => e.stopPropagation()}><div className="drawer-title"><h2>{title}</h2><button className="icon-button" onClick={onClose} aria-label={`Close ${title}`}>×</button></div>{children}</aside></div>;
}
