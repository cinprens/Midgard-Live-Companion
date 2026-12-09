import {useEffect, useRef} from 'react';
import {ArrowDown, ArrowUp, GripVertical, X} from 'lucide-react';
import type {LiveWorkspaceRow} from '../domain/live-workspace';

interface Props {
  rows: readonly LiveWorkspaceRow[];
  onMove: (source: string, target: string) => void;
  onClose: () => void;
}

export default function LiveCharacterOrder({rows, onMove, onClose}: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const dragging = useRef<string | null>(null);
  useEffect(() => {
    const dialog = ref.current, previous = document.activeElement;
    if (!dialog) return;
    dialog.showModal();
    return () => {
      dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return <dialog ref={ref} className="live-order-dialog" aria-labelledby="live-order-title"
    onCancel={event => {event.preventDefault(); onClose();}}>
    <header><h2 id="live-order-title">Karakter sırası</h2><button type="button" aria-label="Kapat" onClick={onClose}><X size={18}/></button></header>
    <p>Karakterleri sürükleyerek veya oklarla sırala.</p>
    <ol>{rows.map((row, index) => <li key={row.key} draggable
      onDragStart={event => {dragging.current = row.key; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', row.key);}}
      onDragEnd={() => {dragging.current = null;}}
      onDragOver={event => {if (dragging.current !== null) event.preventDefault();}}
      onDrop={event => {
        event.preventDefault();
        if (dragging.current !== null) onMove(dragging.current, row.key);
        dragging.current = null;
      }}>
      <GripVertical size={15} aria-hidden="true"/><span className="live-order-position">{index + 1}</span><strong>{row.name}</strong>
      <button type="button" disabled={index === 0} aria-label={`${row.name} yukarı taşı`} onClick={() => onMove(row.key, rows[index - 1].key)}><ArrowUp size={16}/></button>
      <button type="button" disabled={index === rows.length - 1} aria-label={`${row.name} aşağı taşı`} onClick={() => onMove(row.key, rows[index + 1].key)}><ArrowDown size={16}/></button>
    </li>)}</ol>
  </dialog>;
}
