/**
 * Static previews of the PartyLayer connect UI, drawn in HTML and CSS at build
 * time: no kit JavaScript reaches the page. They illustrate the component a
 * section documents; the code beside them is what renders the real one.
 * Wallet names, icons, Beta labels and CIP-0103 grouping come from the stable
 * registry channel, read at build time, so the pictures cannot drift from the
 * catalog. Every preview is marked as page chrome (data-docs-chrome) and as
 * one image for assistive technology.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import Link from 'next/link';
import styles from '../docs.module.css';
import { ArrowRightIcon, ChevronDownIcon, SearchIcon, WalletIcon } from './icons';

interface RegistryWallet { id: string; name: string; icon: string; beta?: boolean; cip0103?: { native?: boolean } }

let wallets: RegistryWallet[] | undefined;
function registryWallets(): RegistryWallet[] {
  wallets ??= (JSON.parse(readFileSync(path.join(process.cwd(), '../../registry/v1/stable/registry.json'), 'utf8')).wallets as RegistryWallet[]);
  return wallets;
}
/** The registry icon, served locally from the copy the build makes in public/registry. */
const iconSrc = (w: RegistryWallet) => `/registry/wallets/${w.icon.split('/').pop()}`;

function Frame({ title, children, wide }: { title: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <figure className={`${styles.pv}${wide ? ` ${styles.pvWide}` : ''}`} data-docs-chrome="">
      <figcaption className={styles.pvBar}><span className={styles.pvTitle}>{title}</span></figcaption>
      <div className={styles.pvCanvas}>{children}</div>
    </figure>
  );
}

export function ConnectButtonPicture() {
  return <span className={styles.kitBtn}><WalletIcon />Connect Wallet</span>;
}

/*
 * The connected button's identity mark, drawn exactly as the kit draws it
 * (PartyIdenticon in packages/react/src/connect-button.tsx): a gradient disc
 * with an orbit whose colours, size, tilt and position come from the party id.
 * Copied rather than imported so the page ships no kit code.
 */
function hashPartyId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function PartyIdenticon({ id, size }: { id: string; size: number }) {
  const seed = hashPartyId(id);
  const hue = seed % 360;
  const spread = 40 + ((seed >>> 9) % 80);
  const a = `hsl(${hue} 78% 62%)`;
  const b = `hsl(${(hue + spread) % 360} 72% 44%)`;
  const h = hashPartyId(`${id}#orbit`);
  const ring = 7 + (h % 5);
  const angle = ((h >>> 5) % 360) * (Math.PI / 180);
  const cx = 16 + ((h >>> 13) % 7) - 3;
  const cy = 16 + ((h >>> 17) % 7) - 3;
  const dot = { x: cx + Math.cos(angle) * ring, y: cy + Math.sin(angle) * ring };
  const tilt = (h >>> 21) % 180;
  const gid = `idn-${seed.toString(36)}`;
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" style={{ display: 'block', borderRadius: '50%' }}>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1" gradientTransform={`rotate(${tilt} .5 .5)`}>
          <stop stopColor={a} /><stop offset="1" stopColor={b} />
        </linearGradient>
      </defs>
      <circle cx="16" cy="16" r="16" fill={`url(#${gid})`} />
      <circle cx={cx} cy={cy} r={ring + 6} fill="#fff" fillOpacity=".10" />
      <circle cx={cx} cy={cy} r={ring} fill="none" stroke="#fff" strokeOpacity=".7" strokeWidth="1.8" />
      <circle cx={dot.x.toFixed(2)} cy={dot.y.toFixed(2)} r="2.6" fill="#fff" />
      <circle cx={cx} cy={cy} r="2" fill="#fff" fillOpacity=".85" />
    </svg>
  );
}

/** An example party; only its shape matters. */
const EXAMPLE_PARTY = 'alice::12207f3a9c4be1d3f';

export function AccountPicture() {
  const wallet = registryWallets()[0];
  return (
    <span className={styles.kitAcct}>
      <span className={styles.kitAv}>
        <PartyIdenticon id={EXAMPLE_PARTY} size={26} />
        <img className={styles.kitAvBadge} src={iconSrc(wallet)} alt="" width={12} height={12} />
      </span>
      <span>alice<span className={styles.mono}>::7f3a…1d3f</span></span>
      <ChevronDownIcon />
    </span>
  );
}

export function ModalPicture({ wide, count }: { wide?: boolean; count: number }) {
  const native = registryWallets().filter((w) => w.cip0103?.native).slice(0, count);
  return (
    <span className={`${styles.kitModal}${wide ? ` ${styles.kitModalWide}` : ''}`}>
      <span className={styles.kitHead}><img src="/favicon-new.svg" alt="" width={22} height={22} /><b>Connect a Wallet</b></span>
      <span className={styles.kitSplit}>
        <span className={styles.kitList}>
          <span className={styles.kitSearch}><SearchIcon />Search wallets</span>
          <span className={styles.kitGroup}>CIP-0103 Native</span>
          {native.map((w) => (
            <span key={w.id} className={styles.kitRow}>
              <img src={iconSrc(w)} alt="" width={32} height={32} loading="lazy" decoding="async" />
              <span className={styles.kitName}>{w.name}{w.beta && <span className={styles.kitBeta}>Beta</span>}</span>
            </span>
          ))}
        </span>
        {wide && (
          <span className={styles.kitExplain}>
            <b>What is a Canton wallet?</b>
            <span>The pane explains wallets and shows the selected wallet&apos;s QR code, connecting state or error.</span>
          </span>
        )}
      </span>
    </span>
  );
}

/** <Preview kind="connect-button" />, <Preview kind="layouts" /> */
export function Preview({ kind }: { kind: 'connect-button' | 'layouts' }) {
  if (kind === 'connect-button') {
    return (
      <Frame title="ConnectButton">
        <span className={styles.pvStates} role="img" aria-label="ConnectButton before connecting, a yellow Connect Wallet button, and after, the party ID with a menu chevron">
          <span className={styles.pvState}><span className={styles.pvCap}>Disconnected</span><ConnectButtonPicture /></span>
          <span className={styles.pvState}><span className={styles.pvCap}>Connected</span><AccountPicture /></span>
        </span>
      </Frame>
    );
  }
  return (
    <div className={styles.pvPair} data-docs-chrome="">
      <Frame title={'layout="compact"'}>
        <span role="img" aria-label="Compact layout: one column of wallet cards"><ModalPicture count={4} /></span>
      </Frame>
      <Frame title={'layout="wide"'} wide>
        <span role="img" aria-label="Wide layout: the wallet list beside an explanation pane"><ModalPicture wide count={4} /></span>
      </Frame>
    </div>
  );
}

/** Every wallet of the stable registry channel, with the cautious caveat. */
export function WalletStrip() {
  const list = registryWallets();
  return (
    <figure className={styles.wstrip} data-docs-chrome="">
      <figcaption className={styles.wsHead}>
        <span className={styles.monoLabel}>Wallets in the PartyLayer registry</span>
        <Link prefetch={false} href="/docs/wallets">Capabilities<ArrowRightIcon /></Link>
      </figcaption>
      <ul>
        {list.map((w) => (
          <li key={w.id}>
            <img src={iconSrc(w)} alt="" width={36} height={36} loading="lazy" decoding="async" />
            <span>{w.name.replace(/ Wallet$/, '')}</span>
            {w.beta && <em>Beta</em>}
          </li>
        ))}
      </ul>
      <p className={styles.wsNote}>Availability follows your network, channel and application configuration. A listing shows what a wallet declares; test the flows you rely on.</p>
    </figure>
  );
}

/** The first wallet logos of the registry, as a small grid. */
export function WalletLogos({ count = 10 }: { count?: number }) {
  return (
    <span className={styles.miniLogos}>
      {registryWallets().slice(0, count).map((w) => <img key={w.id} src={iconSrc(w)} alt="" width={30} height={30} loading="lazy" decoding="async" />)}
    </span>
  );
}
