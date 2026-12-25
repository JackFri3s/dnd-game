import { useEffect, useState } from 'react';
import { updateLater, updateNow, useNewVersion } from '../update.ts';

/** "A new version is ready": asked on phones and the DM's device, never while a fight is going on. */
export function UpdateCard({ fighting = false }: { fighting?: boolean }) {
  const ready = useNewVersion();
  const [busy, setBusy] = useState(false);
  if (!ready || fighting) return null;
  return (
    <section className="card update-card" role="status" data-testid="update-card">
      <div className="install-head">
        <img src="/icon-192.png" alt="" width={48} height={48} />
        <span className="grow">
          <strong className="card-title">A new version is ready</strong>
          <span className="hint block">Update now? It takes a moment and you stay in the game.</span>
        </span>
      </div>
      <div className="button-row">
        <button className="button primary" disabled={busy} onClick={() => (setBusy(true), void updateNow())} data-testid="update-now">Update now</button>
        <button className="button" onClick={updateLater} data-testid="update-later">Later</button>
      </div>
    </section>
  );
}

const RELOADED = 'dnd.table.updated';

/**
 * The Main Screen has no buttons: before the game starts it updates by itself (once, or a server
 * that is still changing over could keep it reloading). During a game it only says so for a while.
 */
export function TableUpdate({ playing, fighting }: { playing: boolean; fighting: boolean }) {
  const ready = useNewVersion();
  const [said, setSaid] = useState(false);
  const due = ready && !fighting;
  useEffect(() => {
    if (!due) return;
    if (!playing && !sessionStorage.getItem(RELOADED)) {
      sessionStorage.setItem(RELOADED, 'yes');
      void updateNow();
      return;
    }
    const t = setTimeout(() => setSaid(true), 20_000);
    return () => clearTimeout(t);
  }, [due, playing]);
  if (!due || said || !playing) return null;
  return <p className="status toast" role="status" data-testid="table-update">A new version is ready. Reload this screen when it suits you.</p>;
}
