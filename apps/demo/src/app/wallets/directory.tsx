'use client';

/**
 * The comparison table: one row per registry wallet, one column per network
 * and capability. Every row is in the server HTML; the filters only set
 * `hidden`, so without a script the whole table still shows.
 */
import { useState } from 'react';
import Link from 'next/link';
import styles from './wallets.module.css';

export interface DirectoryRow {
  id: string;
  name: string;
  icon: string;
  beta: boolean;
  href: string;
  connects: string[];
  native: boolean | undefined;
  evidence?: string;
  networks: string[];
  capabilities: string[];
}

interface Props {
  rows: DirectoryRow[];
  networks: string[];
  capabilities: { key: string; label: string }[];
}

const title = (value: string) => value[0].toUpperCase() + value.slice(1);

function Mark({ on, label = 'Yes' }: { on: boolean; label?: string }) {
  return (
    <>
      <svg className={on ? styles.yes : styles.no} width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth={on ? 2 : 1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {on ? <path d="M4 9.5l3.2 3.2L14 5.8" /> : <path d="M6.5 9h5" />}
      </svg>
      <span className={styles.srOnly}>{on ? label : 'No'}</span>
    </>
  );
}

function Filter({ label, options, value, onChange }: { label: string; options: string[]; value: string; onChange: (value: string) => void }) {
  return (
    <div className={styles.filter} role="group" aria-label={`Filter by ${label.toLowerCase()}`}>
      <span className={styles.filterLabel} aria-hidden="true">{label}</span>
      {['All', ...options].map((option) => (
        <button key={option} type="button" className={styles.chip} aria-pressed={value === option} onClick={() => onChange(option)}>{title(option)}</button>
      ))}
    </div>
  );
}

export function WalletDirectory({ rows, networks, capabilities }: Props) {
  const [network, setNetwork] = useState('All');
  const [connection, setConnection] = useState('All');
  const connections = [...new Set(rows.flatMap((row) => row.connects))];
  const matches = (row: DirectoryRow) =>
    (network === 'All' || row.networks.includes(network)) && (connection === 'All' || row.connects.includes(connection));
  const shown = rows.filter(matches).length;

  return (
    <>
      <div className={styles.toolbar}>
        <Filter label="Network" options={networks} value={network} onChange={setNetwork} />
        <Filter label="Connection" options={connections} value={connection} onChange={setConnection} />
        <p className={styles.status} role="status">{shown === rows.length ? `${rows.length} wallets` : `${shown} of ${rows.length} wallets`}</p>
      </div>
      <div className={styles.frame} role="region" aria-label="Wallet comparison" tabIndex={0}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th className={styles.walletCol} rowSpan={2} scope="col">Wallet</th>
              <th className={styles.text} rowSpan={2} scope="col">Connects through</th>
              <th rowSpan={2} scope="col">CIP-0103</th>
              <th className={styles.start} colSpan={networks.length} scope="colgroup">Networks</th>
              <th className={styles.start} colSpan={capabilities.length} scope="colgroup">Through PartyLayer</th>
            </tr>
            <tr>
              {networks.map((n, i) => <th key={n} className={i === 0 ? styles.start : undefined} scope="col">{title(n)}</th>)}
              {capabilities.map((c, i) => <th key={c.key} className={i === 0 ? styles.start : undefined} scope="col">{c.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} hidden={!matches(row)}>
                <th className={styles.walletCol} scope="row">
                  <Link href={row.href} className={styles.wallet}>
                    <img src={row.icon} alt="" width={36} height={36} loading="lazy" decoding="async" />
                    <span className={styles.walletName}>{row.name}</span>
                  </Link>
                  {row.beta && <span className={styles.beta}>Beta</span>}
                </th>
                <td className={`${styles.text} ${styles.connects}`}>{row.connects.join(', ')}</td>
                <td>
                  {row.native && row.evidence
                    ? <a href={row.evidence} aria-label={`Native: evidence for ${row.name}`}>Native</a>
                    : <span className={styles.undeclared}>{row.native ? 'Native' : row.native === false ? 'Not native' : 'Not declared'}</span>}
                </td>
                {networks.map((n, i) => <td key={n} className={i === 0 ? styles.start : undefined}><Mark on={row.networks.includes(n)} label={n} /></td>)}
                {capabilities.map((c, i) => <td key={c.key} className={i === 0 ? styles.start : undefined}><Mark on={row.capabilities.includes(c.key)} /></td>)}
              </tr>
            ))}
          </tbody>
        </table>
        {shown === 0 && <p className={styles.empty}>No wallet in the registry matches both filters.</p>}
      </div>
    </>
  );
}
