// Session resilience: useSession() exposes the session store PartyLayerKit
// owns. restore() is the path a page reload takes; disconnect() is final.
const SESSION_HEAD = `import { useEffect, useRef, useState } from 'react';
import {
  PartyLayerKit,
  ConnectButton,
  useSession,
} from '@partylayer/react';
import { catalog, useStudioTheme } from './studio';

// Every status the store passes through, in order.
function useStatusLog(status: string) {
  const [log, setLog] = useState<string[]>([]);
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (last.current === status) return;
    last.current = status;
    setLog((previous) => [...previous, new Date().toLocaleTimeString() + '  ' + status]);
  }, [status]);
  return [log, (line: string) => setLog((previous) => [...previous, line])] as const;
}
`;

const SESSION_TAIL = (title: string, intro: string) => `
export default function App() {
  const theme = useStudioTheme();
  return (
    <PartyLayerKit network="devnet" appName="PartyLayer Studio" theme={theme} {...catalog}>
      <main>
        <h1>${title}</h1>
        <p>${intro}</p>
        <div className="row">
          <ConnectButton />
        </div>
        <Session />
      </main>
    </PartyLayerKit>
  );
}
`;

export const RECONNECT_APP = `${SESSION_HEAD}
function Session() {
  const session = useSession();
  const [log, note] = useStatusLog(session.status);

  async function onRestore() {
    note('restore(): asking the wallet whether the session is still live');
    // The same call the store makes on a page load: status goes to
    // 'reconnecting', the wallet answers, and a live session comes back.
    const state = await session.restore();
    note('restore() resolved: ' + state.status);
  }

  return (
    <section className="card" aria-label="Session">
      <p className="label">useSession()</p>
      <dl>
        <dt>status</dt>
        <dd><span className={session.isConnected ? 'badge ok' : 'badge'}>{session.status}</span></dd>
        <dt>party</dt>
        <dd><code>{session.account?.partyId ?? 'none'}</code></dd>
      </dl>
      <div className="row">
        <button className="action" onClick={onRestore} disabled={!session.isConnected}>
          Simulate a reload: restore()
        </button>
      </div>
      <p className="label">Status log</p>
      <ul className="log">{log.map((line, index) => <li key={index}>{line}</li>)}</ul>
    </section>
  );
}
${SESSION_TAIL('Session resilience: reconnect', 'Connect, then restore the session the way a page reload does. It goes to reconnecting and comes back connected with no prompt.')}`;

export const DISCONNECT_APP = `${SESSION_HEAD}
function Session() {
  const session = useSession();
  const [log, note] = useStatusLog(session.status);

  async function onDisconnect() {
    note('disconnect(): the user ends the session');
    await session.disconnect();
  }

  async function onRestore() {
    note('restore(): asking the wallet again');
    // After an explicit disconnect there is nothing to restore: the store
    // never reconnects on its own.
    const state = await session.restore();
    note('restore() resolved: ' + state.status);
  }

  return (
    <section className="card" aria-label="Session">
      <p className="label">useSession()</p>
      <dl>
        <dt>status</dt>
        <dd><span className={session.isConnected ? 'badge ok' : 'badge'}>{session.status}</span></dd>
        <dt>party</dt>
        <dd><code>{session.account?.partyId ?? 'none'}</code></dd>
      </dl>
      <div className="row">
        <button className="action" onClick={onDisconnect} disabled={!session.isConnected}>
          disconnect()
        </button>
        <button className="action secondary" onClick={onRestore} disabled={session.isConnected}>
          Then try restore()
        </button>
      </div>
      <p className="label">Status log</p>
      <ul className="log">{log.map((line, index) => <li key={index}>{line}</li>)}</ul>
    </section>
  );
}
${SESSION_TAIL('Session resilience: disconnect', 'Connect, disconnect, then try to restore. An explicit disconnect is final: the session stays disconnected until the user connects again.')}`;
