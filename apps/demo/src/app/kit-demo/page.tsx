'use client';

import { useConnectLayoutParam } from '../../lib/connect-layout-param';
import { useState, useEffect, createContext, useContext } from 'react';
import {
  PartyLayerKit,
  ConnectButton,
  useClientSession,
  useWallets,
  useSignMessage,
  usePartyLayer,
  themes,
  accentPresets,
  PartyAvatar,
  LanguageSelector,
  type PartyLayerLocale,
} from '@partylayer/react';
import { isCip0103Native } from '@partylayer/sdk';
import { useBreakpoint, responsive } from '../hooks/useBreakpoint';
// Devnet showcases opt into beta so newly integrated wallets are usable before
// stable promotion. The shared adapter set supplies their official factories.
import { buildDemoAdapters } from '../../lib/canton-demo-adapter';
import { WC_METADATA, wcProjectId } from '../../lib/walletconnect-demo';

import { sortByCanonicalOrder, CANONICAL_WALLET_ORDER } from '../../lib/wallet-order';
import { DEMO_WALLET_ICONS } from '../../lib/demo-registry';
import { registryIconUrl } from '../../lib/registry-icon';
import { DemoNetworkSelector, useDemoNetwork, type DemoNetwork } from '../components/DemoNetworkSelector';
const DEMO_ADDITIONAL_ADAPTERS = buildDemoAdapters();
const DEMO_WALLET_CONNECT = { projectId: wcProjectId(), metadata: WC_METADATA };


// ─── Design Tokens (light + dark, matching marketing/landing page) ──────────

const lightTokens = {
  bg: '#FFFFFF',
  fg: '#0B0F1A',
  muted: '#F5F6F8',
  muted2: '#EEF0F4',
  border: 'rgba(15, 23, 42, 0.10)',
  brand50: '#FFFBEB',
  brand100: '#FFF5CC',
  brand500: '#FFCC00',
  brand600: '#E6B800',
  slate300: '#CBD5E1',
  slate400: '#94A3B8',
  slate500: '#64748B',
  slate700: '#334155',
  slate900: '#0B0F1A',
  success: '#10B981',
  successBg: '#ecfdf5',
  successBorder: '#d1fae5',
  error: '#EF4444',
  errorBg: '#fef2f2',
  errorBorder: '#fecaca',
  cipBadgeBg: '#f3e8ff',
  cipBadgeColor: '#7c3aed',
  shadow: {
    card: '0 1px 3px rgba(15, 23, 42, 0.04), 0 4px 12px rgba(15, 23, 42, 0.03)',
    cardHover: '0 2px 8px rgba(15, 23, 42, 0.06), 0 8px 24px rgba(15, 23, 42, 0.06)',
    button: '0 1px 2px rgba(15, 23, 42, 0.05)',
  },
};

const darkTokens: typeof lightTokens = {
  bg: '#0B0F1A',
  fg: '#E2E8F0',
  muted: '#151926',
  muted2: '#1C2235',
  border: 'rgba(255, 255, 255, 0.08)',
  brand50: '#1A1608',
  brand100: '#2A2510',
  brand500: '#FFCC00',
  brand600: '#E6B800',
  slate300: '#475569',
  slate400: '#64748B',
  slate500: '#94A3B8',
  slate700: '#CBD5E1',
  slate900: '#F1F5F9',
  success: '#34D399',
  successBg: '#052E16',
  successBorder: '#065F46',
  error: '#F87171',
  errorBg: '#450A0A',
  errorBorder: '#7F1D1D',
  cipBadgeBg: '#2E1065',
  cipBadgeColor: '#C4B5FD',
  shadow: {
    card: '0 1px 3px rgba(0, 0, 0, 0.2), 0 4px 12px rgba(0, 0, 0, 0.15)',
    cardHover: '0 2px 8px rgba(0, 0, 0, 0.25), 0 8px 24px rgba(0, 0, 0, 0.2)',
    button: '0 1px 2px rgba(0, 0, 0, 0.2)',
  },
};

type Tokens = typeof lightTokens;
const TokensContext = createContext<Tokens>(lightTokens);
function useTokens(): Tokens { return useContext(TokensContext); }

const font = 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, "Helvetica Neue", Arial, sans-serif';
const textOnBrand = '#0B0F1A'; // always dark text on yellow brand buttons

// Wallet marks come from the registry (single source): each card receives the
// registry entry's `iconUrl`, which the demo serves locally at
// `/registry/wallets/<file>` (copied from the branch's registry/ by
// scripts/copy-registry.mjs). No hand-maintained logo map here.

// ─── Inner Content ──────────────────────────────────────────────────────────

function DemoContent() {
  const bp = useBreakpoint();
  const c = useTokens();
  const shadow = c.shadow;
  const session = useClientSession();
  const { wallets, isLoading } = useWallets();
  const { signMessage, isSigning, error: signError } = useSignMessage();
  const client = usePartyLayer();
  const [signResult, setSignResult] = useState<string | null>(null);

  // Same definition as the modal's "CIP-0103 Native" section (the registry
  // cip0103.native flag via isCip0103Native). The previous filter counted the
  // pre-registry runtime-promotion marker (metadata.source === 'native-cip0103'),
  // which no longer exists, so this panel showed 0 while the modal showed the
  // registry count. One predicate, one number.
  const nativeWallets = sortByCanonicalOrder(
    wallets.filter((w) => isCip0103Native(w)),
    (w) => w.walletId
  );
  const registryWallets = sortByCanonicalOrder(
    wallets.filter((w) => !isCip0103Native(w)),
    (w) => w.walletId
  );

  const handleSign = async () => {
    setSignResult(null);
    const result = await signMessage({ message: 'Hello Canton from PartyLayerKit!' });
    if (result) {
      setSignResult(String(result.signature));
    }
  };

  return (
    <>
      {/* Stats Bar */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: bp === 'mobile' ? '1fr' : 'repeat(3, 1fr)',
        gap: bp === 'mobile' ? '12px' : '16px',
        marginBottom: bp === 'mobile' ? '24px' : '32px',
      }}>
        <StatCard label="Total Wallets" value={isLoading ? '...' : String(wallets.length)} />
        <StatCard label="CIP-0103 Native" value={isLoading ? '...' : String(nativeWallets.length)} accent={c.brand600} />
        <StatCard label="Registry" value={isLoading ? '...' : String(registryWallets.length)} />
      </div>

      {/* Session Panel */}
      <PLCard style={{ marginBottom: '24px' }}>
        <PLCardHeader>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{
              width: '8px',
              height: '8px',
              borderRadius: '50%',
              backgroundColor: session ? c.success : c.slate300,
            }} />
            <span style={{ fontSize: '1.25rem', fontWeight: 600, color: c.fg }}>
              {session ? 'Active Session' : 'Session'}
            </span>
          </div>
        </PLCardHeader>
        <div style={{ padding: '20px' }}>
          {session ? (
            <div style={{ display: 'grid', gridTemplateColumns: bp === 'mobile' ? '1fr' : '1fr 1fr', gap: bp === 'mobile' ? '12px' : '16px' }}>
              <InfoField label="Party ID" value={String(session.partyId)} mono />
              <InfoField label="Wallet" value={String(session.walletId)} />
              <InfoField label="Session ID" value={String(session.sessionId)} mono />
              <InfoField label="Network" value={session.network || 'devnet'} />
            </div>
          ) : (
            <div style={{ padding: '24px', textAlign: 'center', color: c.slate500, fontSize: '14px' }}>
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke={c.slate300} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ display: 'inline-block', marginBottom: '8px' }}>
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
              <div>Connect a wallet to start your session</div>
            </div>
          )}
        </div>
      </PLCard>

      {/* Wallet Discovery */}
      <PLCard style={{ marginBottom: '24px' }}>
        <PLCardHeader>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: '1.25rem', fontWeight: 600, color: c.fg }}>Discovered Wallets</span>
            <span style={{ fontSize: '0.875rem', color: c.slate500 }}>
              {isLoading ? 'Scanning...' : `${wallets.length} found`}
            </span>
          </div>
        </PLCardHeader>
        <div style={{ padding: '20px' }}>
          {isLoading ? (
            <div style={{ padding: '32px', textAlign: 'center' }}>
              <div style={{
                width: '24px',
                height: '24px',
                border: `3px solid ${c.muted2}`,
                borderTop: `3px solid ${c.brand500}`,
                borderRadius: '50%',
                animation: 'kit-spin 0.8s linear infinite',
                margin: '0 auto 12px',
              }} />
              <div style={{ color: c.slate500, fontSize: '14px' }}>Discovering wallets...</div>
            </div>
          ) : (
            <>
              {/* CIP-0103 Native */}
              {nativeWallets.length > 0 && (
                <div style={{ marginBottom: registryWallets.length > 0 ? '24px' : 0 }}>
                  <SectionLabel label="CIP-0103 Native" count={nativeWallets.length} />
                  <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${bp === 'mobile' ? '240px' : '280px'}, 1fr))`, gap: '12px' }}>
                    {nativeWallets.map((w) => (
                      <WalletCard
                        key={w.walletId}
                        name={w.name}
                        beta={w.metadata?.beta === 'true'}
                        capabilities={w.capabilities}
                        iconUrl={w.icons?.sm}
                        isNative
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* Registry */}
              {registryWallets.length > 0 && (
                <div>
                  <SectionLabel label="Registry" count={registryWallets.length} />
                  <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${bp === 'mobile' ? '240px' : '280px'}, 1fr))`, gap: '12px' }}>
                    {registryWallets.map((w) => (
                      <WalletCard
                        key={w.walletId}
                        name={w.name}
                        beta={w.metadata?.beta === 'true'}
                        capabilities={w.capabilities}
                        iconUrl={w.icons?.sm}
                        website={w.website}
                      />
                    ))}
                  </div>
                </div>
              )}

              {wallets.length === 0 && (
                <div style={{ padding: '32px', textAlign: 'center', color: c.slate500, fontSize: '14px' }}>
                  No wallets discovered. Install a CIP-0103 compatible wallet.
                </div>
              )}
            </>
          )}
        </div>
      </PLCard>

      {/* Interactive Tests (only when connected) */}
      {session && (
        <div style={{ display: 'grid', gridTemplateColumns: bp === 'mobile' ? '1fr' : '1fr 1fr', gap: bp === 'mobile' ? '16px' : '20px', marginBottom: '24px' }}>
          {/* Sign Message */}
          <PLCard>
            <PLCardHeader>
              <span style={{ fontSize: '1.25rem', fontWeight: 600, color: c.fg }}>Sign Message</span>
            </PLCardHeader>
            <div style={{ padding: '20px' }}>
              <p style={{ fontSize: '14px', color: c.slate500, margin: '0 0 16px', lineHeight: 1.5 }}>
                Test message signing with the connected wallet.
              </p>
              <button onClick={handleSign} disabled={isSigning} style={{
                width: '100%',
                padding: '10px 16px',
                backgroundColor: isSigning ? c.muted2 : c.brand500,
                color: isSigning ? c.slate500 : textOnBrand,
                border: 'none',
                borderRadius: '10px',
                cursor: isSigning ? 'wait' : 'pointer',
                fontSize: '14px',
                fontWeight: 600,
                fontFamily: font,
                boxShadow: shadow.button,
                transition: 'all 150ms cubic-bezier(0.2, 0.8, 0.2, 1)',
              }}>
                {isSigning ? 'Signing...' : 'Sign "Hello Canton"'}
              </button>
              {signResult && (
                <div style={{
                  marginTop: '12px',
                  padding: '12px',
                  backgroundColor: c.successBg,
                  borderRadius: '10px',
                  border: `1px solid ${c.successBorder}`,
                }}>
                  <div style={{ fontSize: '11px', color: c.success, fontWeight: 600, marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Signature</div>
                  <div style={{ fontSize: '12px', fontFamily: 'monospace', wordBreak: 'break-all', color: c.slate700, lineHeight: 1.5 }}>
                    {signResult}
                  </div>
                </div>
              )}
              {signError && (
                <div style={{
                  marginTop: '12px',
                  padding: '12px',
                  backgroundColor: c.errorBg,
                  borderRadius: '10px',
                  border: `1px solid ${c.errorBorder}`,
                  fontSize: '13px',
                  color: c.error,
                }}>
                  {signError.message}
                </div>
              )}
            </div>
          </PLCard>

          {/* CIP-0103 Bridge */}
          <CIP0103BridgePanel client={client} />
        </div>
      )}
    </>
  );
}

// ─── CIP-0103 Bridge Test Panel ─────────────────────────────────────────────

function CIP0103BridgePanel({ client }: { client: ReturnType<typeof usePartyLayer> }) {
  const c = useTokens();
  const shadow = c.shadow;
  const [bridgeStatus, setBridgeStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const testBridge = async () => {
    setLoading(true);
    setBridgeStatus(null);
    try {
      const provider = (client as unknown as { asProvider: () => { request: (args: { method: string }) => Promise<unknown> } }).asProvider();
      const status = await provider.request({ method: 'status' });
      setBridgeStatus(JSON.stringify(status, null, 2));
    } catch (err) {
      setBridgeStatus(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <PLCard>
      <PLCardHeader>
        <span style={{ fontSize: '1.25rem', fontWeight: 600, color: c.fg }}>CIP-0103 Bridge</span>
      </PLCardHeader>
      <div style={{ padding: '20px' }}>
        <p style={{ fontSize: '14px', color: c.slate500, margin: '0 0 16px', lineHeight: 1.5 }}>
          Test the CIP-0103 provider bridge interface.
        </p>
        <button onClick={testBridge} disabled={loading} style={{
          width: '100%',
          padding: '10px 16px',
          backgroundColor: loading ? c.muted2 : c.fg,
          color: loading ? c.slate500 : c.bg,
          border: 'none',
          borderRadius: '10px',
          cursor: loading ? 'wait' : 'pointer',
          fontSize: '14px',
          fontWeight: 600,
          fontFamily: font,
          boxShadow: shadow.button,
          transition: 'all 150ms cubic-bezier(0.2, 0.8, 0.2, 1)',
        }}>
          {loading ? 'Querying...' : 'Query provider.request("status")'}
        </button>
        {bridgeStatus && (
          <div style={{
            marginTop: '12px',
            padding: '12px',
            backgroundColor: c.muted,
            borderRadius: '10px',
            border: `1px solid ${c.border}`,
          }}>
            <div style={{ fontSize: '11px', color: c.slate500, fontWeight: 600, marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Response</div>
            <pre style={{
              fontSize: '12px',
              fontFamily: 'monospace',
              color: c.slate700,
              margin: 0,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-all',
              lineHeight: 1.5,
              maxHeight: '160px',
              overflow: 'auto',
            }}>
              {bridgeStatus}
            </pre>
          </div>
        )}
      </div>
    </PLCard>
  );
}

// ─── Reusable UI Components (matching marketing Card pattern) ───────────────

function StatCard({ label, value, accent }: { label: string; value: string; accent?: string }) {
  const c = useTokens();
  const shadow = c.shadow;
  return (
    <div style={{
      padding: '20px',
      borderRadius: '14px',
      backgroundColor: c.bg,
      border: `1px solid ${c.border}`,
      boxShadow: shadow.card,
      textAlign: 'center',
    }}>
      <div style={{
        fontSize: '28px',
        fontWeight: 700,
        color: accent || c.fg,
        marginBottom: '4px',
        letterSpacing: '-0.02em',
      }}>
        {value}
      </div>
      <div style={{ fontSize: '13px', color: c.slate500, fontWeight: 500 }}>{label}</div>
    </div>
  );
}

function PLCard({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  const c = useTokens();
  const shadow = c.shadow;
  return (
    <div style={{
      borderRadius: '14px',
      backgroundColor: c.bg,
      border: `1px solid ${c.border}`,
      boxShadow: shadow.card,
      overflow: 'hidden',
      ...style,
    }}>
      {children}
    </div>
  );
}

function PLCardHeader({ children }: { children: React.ReactNode }) {
  const c = useTokens();
  return (
    <div style={{
      padding: '16px 20px',
      borderBottom: `1px solid ${c.border}`,
    }}>
      {children}
    </div>
  );
}

function SectionLabel({ label, count }: { label: string; count: number }) {
  const c = useTokens();
  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
      marginBottom: '12px',
    }}>
      <span style={{ fontSize: '13px', fontWeight: 600, color: c.fg, letterSpacing: '-0.01em' }}>
        {label}
      </span>
      <span style={{
        fontSize: '12px',
        color: c.slate500,
        backgroundColor: c.muted,
        padding: '2px 8px',
        borderRadius: '6px',
        fontWeight: 500,
      }}>
        {count}
      </span>
      <div style={{ flex: 1, height: '1px', backgroundColor: c.border }} />
    </div>
  );
}

function WalletCard({
  name,
  capabilities,
  isNative,
  website,
  iconUrl,
  beta,
}: {
  beta?: boolean;
  name: string;
  capabilities: string[];
  isNative?: boolean;
  website?: string;
  iconUrl?: string;
}) {
  const c = useTokens();
  const shadow = c.shadow;
  // The registry icon (served locally) is the single source for the mark.
  const logo = iconUrl ? registryIconUrl(iconUrl) : null;

  return (
    <div style={{
      padding: '16px',
      borderRadius: '10px',
      border: `1px solid ${c.border}`,
      backgroundColor: c.bg,
      transition: 'box-shadow 150ms cubic-bezier(0.2, 0.8, 0.2, 1), transform 150ms cubic-bezier(0.2, 0.8, 0.2, 1)',
      cursor: 'default',
    }}
      onMouseEnter={(e) => {
        (e.currentTarget as HTMLDivElement).style.boxShadow = shadow.cardHover;
        (e.currentTarget as HTMLDivElement).style.transform = 'translateY(-2px)';
      }}
      onMouseLeave={(e) => {
        (e.currentTarget as HTMLDivElement).style.boxShadow = 'none';
        (e.currentTarget as HTMLDivElement).style.transform = 'translateY(0)';
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
        {/* Logo */}
        {logo ? (
          <img
            src={logo}
            alt={`${name} logo`}
            style={{
              width: '44px',
              height: '44px',
              borderRadius: '10px',
              flexShrink: 0,
              objectFit: 'cover',
            }}
          />
        ) : (
          <div style={{
            width: '44px',
            height: '44px',
            borderRadius: '10px',
            backgroundColor: isNative ? c.brand100 : c.muted,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: isNative ? c.brand600 : c.slate500,
            fontSize: '18px',
            fontWeight: 700,
            flexShrink: 0,
          }}>
            {name.charAt(0).toUpperCase()}
          </div>
        )}

        <div style={{ flex: 1, minWidth: 0 }}>
          {/* Name + Badges */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 600, fontSize: '15px', color: c.fg }}>{name}</span>

            {/* Catalog inclusion is not a claim of live transaction certification. */}
            <span title="Catalog integration status; not a certification of live send or swap tests." style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '3px',
              fontSize: '11px',
              padding: '2px 7px',
              backgroundColor: c.brand50,
              color: c.brand600,
              borderRadius: '6px',
              fontWeight: 600,
            }}>
              {!beta && <svg width="10" height="10" fill={c.brand600} viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M16.403 12.652a3 3 0 000-5.304 3 3 0 00-3.75-3.751 3 3 0 00-5.305 0 3 3 0 00-3.751 3.75 3 3 0 000 5.305 3 3 0 003.75 3.751 3 3 0 005.305 0 3 3 0 003.751-3.75zm-2.546-4.46a.75.75 0 00-1.214-.883l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z" clipRule="evenodd" />
              </svg>}
              {beta ? 'Beta' : 'Catalog'}
            </span>

            {/* CIP-0103 badge for native */}
            {isNative && (
              <span style={{
                fontSize: '10px',
                padding: '2px 7px',
                backgroundColor: c.cipBadgeBg,
                color: c.cipBadgeColor,
                borderRadius: '6px',
                fontWeight: 600,
                letterSpacing: '0.3px',
              }}>
                CIP-0103
              </span>
            )}
          </div>

          {/* Capabilities */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '8px' }}>
            {capabilities.slice(0, 4).map((cap) => (
              <span key={cap} style={{
                fontSize: '11px',
                padding: '2px 8px',
                borderRadius: '6px',
                backgroundColor: c.muted,
                color: c.slate500,
                fontWeight: 500,
              }}>
                {cap}
              </span>
            ))}
            {capabilities.length > 4 && (
              <span style={{
                fontSize: '11px',
                padding: '2px 8px',
                borderRadius: '6px',
                color: c.slate400,
              }}>
                +{capabilities.length - 4}
              </span>
            )}
          </div>

          {/* Website */}
          {website && (
            <a
              href={website}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                display: 'inline-block',
                marginTop: '8px',
                fontSize: '12px',
                color: c.brand600,
                textDecoration: 'none',
                fontWeight: 500,
              }}
            >
              {website.replace(/^https?:\/\//, '')} →
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

function InfoField({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  const c = useTokens();
  return (
    <div>
      <div style={{ fontSize: '11px', color: c.slate400, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '4px' }}>
        {label}
      </div>
      <div style={{
        fontSize: '14px',
        color: c.fg,
        fontFamily: mono ? 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace' : 'inherit',
        wordBreak: 'break-all',
        lineHeight: 1.4,
      }}>
        {value}
      </div>
    </div>
  );
}

// ─── Code Block (matching marketing browser chrome pattern) ─────────────────

function CodeBlock({ network }: { network: DemoNetwork }) {
  const bp = useBreakpoint();
  const c = useTokens();
  const shadow = c.shadow;
  return (
    <div style={{
      borderRadius: '14px',
      overflow: 'hidden',
      border: `1px solid ${c.border}`,
      boxShadow: shadow.cardHover,
      marginBottom: '40px',
    }}>
      {/* Browser chrome */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '12px 16px',
        backgroundColor: c.muted,
        borderBottom: `1px solid ${c.border}`,
      }}>
        <div style={{ display: 'flex', gap: '6px' }}>
          <span style={{ width: '12px', height: '12px', borderRadius: '50%', backgroundColor: '#EF4444' }} />
          <span style={{ width: '12px', height: '12px', borderRadius: '50%', backgroundColor: '#F59E0B' }} />
          <span style={{ width: '12px', height: '12px', borderRadius: '50%', backgroundColor: '#10B981' }} />
        </div>
        <div style={{
          flex: 1,
          marginLeft: '12px',
          height: '28px',
          backgroundColor: c.bg,
          borderRadius: '6px',
          border: `1px solid ${c.border}`,
          display: 'flex',
          alignItems: 'center',
          paddingLeft: '12px',
        }}>
          <span style={{ fontSize: '12px', color: c.slate400 }}>app.tsx</span>
        </div>
      </div>
      {/* Code content — always dark for readability */}
      <div style={{
        padding: bp === 'mobile' ? '16px' : '20px 24px',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        fontSize: bp === 'mobile' ? '12px' : '13px',
        overflowX: 'auto',
        lineHeight: 1.8,
        backgroundColor: '#0F172A',
        color: '#e2e8f0',
      }}>
        <div><span style={{ color: '#c084fc' }}>import</span> {'{ PartyLayerKit, ConnectButton }'} <span style={{ color: '#c084fc' }}>from</span> <span style={{ color: '#86efac' }}>&apos;@partylayer/react&apos;</span>;</div>
        <div style={{ height: '4px' }} />
        <div><span style={{ color: '#f87171' }}>&lt;PartyLayerKit</span> <span style={{ color: '#fbbf24' }}>network</span>=<span style={{ color: '#86efac' }}>&quot;{network}&quot;</span> <span style={{ color: '#fbbf24' }}>channel</span>=<span style={{ color: '#86efac' }}>&quot;beta&quot;</span> <span style={{ color: '#fbbf24' }}>appName</span>=<span style={{ color: '#86efac' }}>&quot;My dApp&quot;</span><span style={{ color: '#f87171' }}>&gt;</span></div>
        <div style={{ paddingLeft: '20px' }}><span style={{ color: '#f87171' }}>&lt;ConnectButton /&gt;</span> <span style={{ color: '#64748b' }}>{'// CIP-0103 wallets discovered automatically'}</span></div>
        <div><span style={{ color: '#f87171' }}>&lt;/PartyLayerKit&gt;</span></div>
      </div>
    </div>
  );
}

// ─── Page ───────────────────────────────────────────────────────────────────

export default function KitDemoPage() {
  const networkControl = useDemoNetwork();
  const { network } = networkControl;
  const [mounted, setMounted] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark' | 'auto'>('light');
  const [family, setFamily] = useState<'default' | 'midnight' | 'slate' | 'teal' | 'gold' | 'warm'>('default');
  const [accent, setAccent] = useState<'default' | 'blue' | 'green' | 'purple' | 'orange' | 'pink' | 'red'>('default');
  const [showAttr, setShowAttr] = useState(true);
  const [locale, setLocale] = useState<PartyLayerLocale>('en');
  const [direction, setDirection] = useState<'ltr' | 'rtl' | undefined>(undefined);
  const [accountStatus, setAccountStatus] = useState<'full' | 'avatar' | 'address'>('full');
  const [layout, setLayout] = useConnectLayoutParam();
  const [systemDark, setSystemDark] = useState(false);

  useEffect(() => { setMounted(true); }, []);

  useEffect(() => {
    if (theme !== 'auto') return;
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    setSystemDark(mq.matches);
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [theme]);

  const bp = useBreakpoint();
  const isDark = theme === 'dark' || (theme === 'auto' && systemDark);
  const c = isDark ? darkTokens : lightTokens;

  // Build the theme passed to PartyLayerKit from the selected family + the
  // light/dark choice + the accent. The family resolves to its callable
  // light/dark pair from the `themes` catalog; the accent override then composes
  // on top (all family themes are callable). 'default' = the base yellow family,
  // so family='default' with no accent reproduces exactly today's look. For
  // 'auto' we pass the dynamic { lightMode, darkMode } form so it follows the OS
  // preference AND stays on the chosen family and accent.
  const accentOverride = accent === 'default' ? undefined : accentPresets[accent];
  const fam = themes[family];
  const kitTheme =
    theme === 'auto'
      ? { lightMode: fam.light(accentOverride), darkMode: fam.dark(accentOverride) }
      : theme === 'dark'
        ? fam.dark(accentOverride)
        : fam.light(accentOverride);

  const ACCENT_SWATCHES = [
    { key: 'default', color: '#FFCC00', label: 'Default' },
    { key: 'blue', color: '#3B82F6', label: 'Blue' },
    { key: 'green', color: '#10B981', label: 'Green' },
    { key: 'purple', color: '#7B3FE4', label: 'Purple' },
    { key: 'orange', color: '#F97316', label: 'Orange' },
    { key: 'pink', color: '#EC4899', label: 'Pink' },
    { key: 'red', color: '#EF4444', label: 'Red' },
  ] as const;

  // The professional theme families for the gallery. Colors are read live from
  // the exported `themes` catalog, so the swatches always reflect the real
  // palettes. 'default' is the base yellow family (themes.default).
  const FAMILY_CARDS = [
    { key: 'default', label: 'Default', descriptor: 'brand' },
    { key: 'midnight', label: 'Midnight', descriptor: 'navy' },
    { key: 'slate', label: 'Slate', descriptor: 'neutral' },
    { key: 'teal', label: 'Teal', descriptor: 'trading' },
    { key: 'gold', label: 'Gold', descriptor: 'premium' },
    { key: 'warm', label: 'Warm', descriptor: 'rose' },
  ] as const;

  if (!mounted) return (
    <main style={{
      minHeight: '100vh', display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center', gap: 16,
      background: '#FFFFFF', color: '#0B0F1A', fontFamily: font,
      padding: '32px 24px', textAlign: 'center',
    }}>
      <img src="/favicon-new.svg" alt="" width={48} height={48} />
      <h1 style={{ margin: 0, fontSize: 'clamp(1.5rem, 4vw, 2.5rem)', lineHeight: 1.2 }}>
        Canton wallet connection playground
      </h1>
      <p style={{ maxWidth: 560, margin: 0, lineHeight: 1.6, color: '#475569' }}>
        Explore PartyLayerKit themes, the Connect Wallet button and supported Canton wallet integrations.
        Choose Devnet, Testnet or Mainnet to see the available wallets, including beta listings. Real connections require your own wallet account and approval.
      </p>
      <nav aria-label="Playground setup guides" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 20 }}>
        <a href="/docs/quick-start" style={{ color: '#806000' }}>React and Next.js quick start</a>
        <a href="/wallets" style={{ color: '#806000' }}>Wallet networks and capabilities</a>
      </nav>
      <p role="status" style={{ color: '#475569', margin: 0 }}>Loading interactive controls…</p>
    </main>
  );

  return (
    <TokensContext.Provider value={c}>
      <div style={{
        minHeight: '100vh',
        backgroundColor: c.bg,
        color: c.fg,
        fontFamily: font,
        transition: 'background-color 200ms, color 200ms',
      }}>
        <PartyLayerKit locale={locale} direction={direction} network={network} channel="beta" appName="PartyLayer Kit Demo" appIcon="/favicon-new.svg" theme={kitTheme} layout={layout} showAttribution={showAttr} walletOrder={CANONICAL_WALLET_ORDER} walletIcons={DEMO_WALLET_ICONS} additionalAdapters={DEMO_ADDITIONAL_ADAPTERS} walletConnect={DEMO_WALLET_CONNECT} registryUrl="/registry">
          <div style={{ maxWidth: '880px', margin: '0 auto', padding: '0 24px' }}>

            {/* Navbar */}
            <nav style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              height: '64px',
              borderBottom: `1px solid ${c.border}`,
            }}>
              <div style={{ display: 'flex', alignItems: 'center' }}>
                <img
                  src="/partylayer.xyz.svg"
                  alt="PartyLayer"
                  style={{
                    height: bp === 'mobile' ? '72px' : '96px',
                    margin: bp === 'mobile' ? '-25px 0 -25px -7px' : '-35px 0 -35px -9px',
                    filter: isDark ? 'invert(1)' : 'none',
                  }}
                  draggable={false}
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                {/* Theme toggle */}
                <div style={{
                  display: 'flex',
                  borderRadius: '10px',
                  border: `1px solid ${c.border}`,
                  overflow: 'hidden',
                  flexShrink: 0,
                }}>
                  {(['light', 'dark', 'auto'] as const).map((t) => (
                    <button
                      key={t}
                      onClick={() => setTheme(t)}
                      style={{
                        padding: bp === 'mobile' ? '5px 8px' : '6px 12px',
                        border: 'none',
                        backgroundColor: theme === t ? c.brand50 : 'transparent',
                        color: theme === t ? c.brand600 : c.slate500,
                        cursor: 'pointer',
                        fontSize: bp === 'mobile' ? '11px' : '12px',
                        fontWeight: theme === t ? 600 : 400,
                        fontFamily: font,
                        transition: 'all 150ms',
                      }}
                    >
                      {t.charAt(0).toUpperCase() + t.slice(1)}
                    </button>
                  ))}
                </div>

                <ConnectButton key={network} accountStatus={accountStatus} />
              </div>
            </nav>

            {/* Theming showcase: pick an accent, then open Connect to see the button,
                modal, and connecting glow all retint live (RainbowKit-style theming). */}
            <div style={{
              display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '10px',
              padding: '14px 16px', marginTop: '20px',
              borderRadius: '12px', border: `1px solid ${c.border}`, backgroundColor: c.muted,
            }}>
              <DemoNetworkSelector {...networkControl} dark={isDark} />
              <span style={{ fontSize: '13px', fontWeight: 600, color: c.fg }}>Accent</span>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {ACCENT_SWATCHES.map((sw) => {
                  const selected = accent === sw.key;
                  return (
                    <button
                      key={sw.key}
                      onClick={() => setAccent(sw.key)}
                      title={sw.label}
                      aria-label={sw.label}
                      style={{
                        width: '26px', height: '26px', borderRadius: '50%',
                        background: sw.color, cursor: 'pointer',
                        border: selected ? `2px solid ${c.fg}` : `2px solid transparent`,
                        boxShadow: selected ? `0 0 0 2px ${c.bg}, 0 0 0 4px ${sw.color}55` : 'none',
                        transition: 'transform 120ms, box-shadow 120ms',
                        transform: selected ? 'scale(1.08)' : 'scale(1)',
                      }}
                    />
                  );
                })}
              </div>

              {/* Powered-by attribution toggle (footer of the connect modal) */}
              <button
                onClick={() => setShowAttr((v) => !v)}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: '8px',
                  padding: '6px 12px', borderRadius: '8px', cursor: 'pointer',
                  border: `1px solid ${c.border}`, background: c.bg, color: c.fg,
                  fontSize: '12px', fontWeight: 500, fontFamily: font,
                }}
              >
                <span style={{
                  width: '30px', height: '18px', borderRadius: '9px', position: 'relative',
                  background: showAttr ? '#10B981' : c.border, transition: 'background 150ms',
                }}>
                  <span style={{
                    position: 'absolute', top: '2px', left: showAttr ? '14px' : '2px',
                    width: '14px', height: '14px', borderRadius: '50%', background: '#fff',
                    transition: 'left 150ms', boxShadow: '0 1px 2px rgba(0,0,0,0.2)',
                  }} />
                </span>
                showAttribution
              </button>

              <LanguageSelector aria-label="Wallet UI language" value={locale} onChange={next => { setLocale(next); setDirection(undefined); }} />
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: c.slate500 }}>
                <input type="checkbox" checked={(direction ?? (locale === 'ar' ? 'rtl' : 'ltr')) === 'rtl'} onChange={event => setDirection(event.target.checked ? 'rtl' : 'ltr')} /> RTL
              </label>
              <span style={{ fontSize: '12px', color: c.slate500, marginLeft: 'auto' }}>
                {accent === 'default'
                  ? `<PartyLayerKit showAttribution={${showAttr}}>`
                  : `theme={darkTheme({ ...accentPresets.${accent} })}`}
              </span>
            </div>

            {/* Real transfer test for the selected network. A full page load, not
                client-side navigation: some wallet SDKs (Loop) bind to one Canton
                network per page. It sits after the settings row so it never lands
                between the account menu and the network picker in Tab order. */}
            <section aria-label="Transfer test" style={{
              display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '10px 16px',
              padding: '14px 16px', marginTop: '10px',
              borderRadius: '12px', border: `1px solid ${c.border}`, backgroundColor: c.muted,
            }}>
              <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                <span style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: c.fg }}>Transfer test</span>
                <span style={{ display: 'block', marginTop: '4px', fontSize: '12px', lineHeight: 1.5, color: c.slate500 }}>
                  Send up to 1 CC from your own {networkControl.networkLabel} wallet, approve it in the wallet, and verify the result on the ledger.
                  {network === 'mainnet' ? ' Mainnet transfers move real Canton Coin.' : ''}
                </span>
              </div>
              <a href={`/kit-demo/transfer/${network}`} style={{
                display: 'inline-flex', alignItems: 'center', padding: '8px 14px', borderRadius: '8px',
                border: `1px solid ${c.border}`, background: c.bg, color: c.fg,
                fontSize: '13px', fontWeight: 600, fontFamily: font, textDecoration: 'none',
              }}>
                Open {networkControl.networkLabel} transfer test
              </a>
            </section>

            {/* Theme gallery: pick one of the professional theme families and it
                retints the ConnectButton, modal, connecting glow, and dropdown live.
                The accent picker above still composes on top of the chosen family. */}
            <div style={{
              padding: '14px 16px', marginTop: '10px',
              borderRadius: '12px', border: `1px solid ${c.border}`, backgroundColor: c.muted,
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '12px' }}>
                <span style={{ fontSize: '13px', fontWeight: 600, color: c.fg }}>Theme gallery</span>
                <span style={{ fontSize: '12px', color: c.slate500 }}>
                  pick a family, then open Connect to see it applied
                </span>
                <span style={{ fontSize: '12px', color: c.slate500, marginLeft: 'auto' }}>
                  {family === 'default'
                    ? '<PartyLayerKit theme={kitTheme}>'
                    : `themes.${family}.${theme === 'dark' ? 'dark' : 'light'}(accent)`}
                </span>
              </div>
              <div style={{
                display: 'grid',
                gridTemplateColumns: `repeat(auto-fit, minmax(${bp === 'mobile' ? '96px' : '116px'}, 1fr))`,
                gap: '10px',
              }}>
                {FAMILY_CARDS.map((fc) => {
                  const pair = themes[fc.key];
                  const lightBg = pair.light.colors.background;
                  const lightDot = pair.light.colors.primary;
                  const darkBg = pair.dark.colors.background;
                  const darkDot = pair.dark.colors.primary;
                  const selected = family === fc.key;
                  return (
                    <button
                      key={fc.key}
                      onClick={() => setFamily(fc.key)}
                      title={`${fc.label} (${fc.descriptor})`}
                      aria-label={`${fc.label} theme family, ${fc.descriptor}`}
                      aria-pressed={selected}
                      style={{
                        display: 'flex', flexDirection: 'column', gap: '8px',
                        padding: '10px', cursor: 'pointer', textAlign: 'left',
                        borderRadius: '10px',
                        border: selected ? `2px solid ${c.fg}` : `2px solid ${c.border}`,
                        background: c.bg,
                        boxShadow: selected ? `0 0 0 2px ${c.bg}, 0 0 0 4px ${lightDot}55` : 'none',
                        transform: selected ? 'scale(1.03)' : 'scale(1)',
                        transition: 'transform 120ms, box-shadow 120ms, border-color 120ms',
                        fontFamily: font,
                      }}
                    >
                      {/* Split swatch: light variant on the left, dark on the right,
                          each showing its background with its accent dot. */}
                      <div style={{
                        display: 'flex', width: '100%', height: '38px',
                        borderRadius: '8px', overflow: 'hidden', border: `1px solid ${c.border}`,
                      }}>
                        <div style={{ flex: 1, background: lightBg, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          <span style={{ width: '12px', height: '12px', borderRadius: '50%', background: lightDot }} />
                        </div>
                        <div style={{ flex: 1, background: darkBg, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          <span style={{ width: '12px', height: '12px', borderRadius: '50%', background: darkDot }} />
                        </div>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
                        <span style={{ fontSize: '12px', fontWeight: 600, color: c.fg }}>{fc.label}</span>
                        <span style={{ fontSize: '10px', color: c.slate500 }}>{fc.descriptor}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Connected-button avatar showcase: accountStatus control + a preview of
                the deterministic avatar across sample party ids. Connect a wallet
                above to see the real connected button (with the avatar + dropdown). */}
            <div style={{
              display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '12px',
              padding: '14px 16px', marginTop: '10px',
              borderRadius: '12px', border: `1px solid ${c.border}`, backgroundColor: c.muted,
            }}>
              <span style={{ fontSize: '13px', fontWeight: 600, color: c.fg }}>layout</span>
              <div style={{ display: 'inline-flex', borderRadius: '8px', overflow: 'hidden', border: `1px solid ${c.border}` }}>
                {(['compact', 'wide'] as const).map((l) => (
                  <button
                    key={l}
                    onClick={() => setLayout(l)}
                    aria-pressed={layout === l}
                    style={{
                      padding: '6px 12px', fontSize: '12px', fontWeight: 500, cursor: 'pointer',
                      border: 'none', fontFamily: font,
                      background: layout === l ? c.brand500 : c.bg,
                      color: layout === l ? '#0B0F1A' : c.fg,
                    }}
                  >
                    {l}
                  </button>
                ))}
              </div>
              <span style={{ fontSize: '13px', fontWeight: 600, color: c.fg }}>accountStatus</span>
              <div style={{ display: 'inline-flex', borderRadius: '8px', overflow: 'hidden', border: `1px solid ${c.border}` }}>
                {(['full', 'avatar', 'address'] as const).map((s) => (
                  <button
                    key={s}
                    onClick={() => setAccountStatus(s)}
                    style={{
                      padding: '6px 12px', fontSize: '12px', fontWeight: 500, cursor: 'pointer',
                      border: 'none', fontFamily: font,
                      background: accountStatus === s ? c.brand500 : c.bg,
                      color: accountStatus === s ? '#0B0F1A' : c.fg,
                    }}
                  >
                    {s}
                  </button>
                ))}
              </div>

              <span style={{ fontSize: '12px', color: c.slate500 }}>deterministic avatars:</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                {['party-alice::1220ab', 'party-bob::99f7c2', 'party-carol::5e3d10', 'party-dave::77aa01'].map((id) => (
                  <div key={id} title={id} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
                    <PartyAvatar id={id} size={28} />
                    <span style={{ fontSize: '10px', color: c.slate500, fontFamily: 'ui-monospace, monospace' }}>{id.split('::')[0].replace('party-', '')}</span>
                  </div>
                ))}
              </div>

              <span style={{ fontSize: '12px', color: c.slate500, marginLeft: 'auto' }}>
                Connect above to see the connected button
              </span>
            </div>

            {/* Hero Section */}
            <section style={{ padding: responsive(bp, '32px 0 28px', '40px 0 36px', '48px 0 40px') }}>
              {/* Badge */}
              <div style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '6px 14px',
                marginBottom: '20px',
                borderRadius: '100px',
                backgroundColor: c.brand50,
                border: `1px solid ${c.brand100}`,
              }}>
                <span style={{
                  width: '8px',
                  height: '8px',
                  borderRadius: '50%',
                  backgroundColor: c.brand500,
                  animation: 'kit-pulse 2s ease-in-out infinite',
                }} />
                <span style={{ fontSize: '14px', fontWeight: 500, color: c.fg }}>Kit Demo</span>
              </div>

              <h1 style={{
                margin: '0 0 12px',
                fontSize: responsive(bp, '1.75rem', '2rem', '2.5rem'),
                fontWeight: 700,
                lineHeight: 1.15,
                letterSpacing: '-0.02em',
                color: c.fg,
              }}>
                One SDK for every{' '}
                <span style={{ position: 'relative', display: 'inline-block' }}>
                  <span style={{ position: 'relative', zIndex: 1 }}>Canton wallet</span>
                  <span style={{
                    position: 'absolute',
                    bottom: '2px',
                    left: 0,
                    width: '100%',
                    height: '12px',
                    // brand100 on dark (#2A2510) reads muddy behind light text;
                    // a translucent brand yellow reads as a proper highlight.
                    backgroundColor: isDark ? 'rgba(255, 204, 0, 0.30)' : c.brand100,
                    zIndex: 0,
                    transform: 'skewX(-3deg)',
                  }} />
                </span>
                .
              </h1>

              <p style={{
                margin: '0 0 24px',
                fontSize: '16px',
                color: c.slate500,
                lineHeight: 1.6,
                maxWidth: '520px',
              }}>
                Discover supported wallets through CIP-0103 and the PartyLayer registry.
                Reviewed wallet runtimes and a branded connection UI come with the kit.
              </p>

              {/* Feature badges */}
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {[
                  { label: 'CIP-0103 Integration', hasIcon: true },
                  { label: 'Auto-Discovery', hasIcon: false },
                  { label: networkControl.networkLabel, hasIcon: false },
                ].map((badge) => (
                  <span key={badge.label} style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    fontSize: '13px',
                    padding: '5px 12px',
                    borderRadius: '8px',
                    backgroundColor: c.muted,
                    color: c.slate700,
                    fontWeight: 500,
                    border: `1px solid ${c.border}`,
                  }}>
                    {badge.hasIcon && (
                      <svg width="12" height="12" fill={c.brand600} viewBox="0 0 20 20">
                        <path fillRule="evenodd" d="M16.403 12.652a3 3 0 000-5.304 3 3 0 00-3.75-3.751 3 3 0 00-5.305 0 3 3 0 00-3.751 3.75 3 3 0 000 5.305 3 3 0 003.75 3.751 3 3 0 005.305 0 3 3 0 003.751-3.75zm-2.546-4.46a.75.75 0 00-1.214-.883l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z" clipRule="evenodd" />
                      </svg>
                    )}
                    {badge.label}
                  </span>
                ))}
              </div>
            </section>

            {/* Code example */}
            <CodeBlock network={network} />

            {/* Main content */}
            <DemoContent key={network} />

            {/* Footer */}
            <footer style={{
              padding: bp === 'mobile' ? '20px 0' : '24px 0',
              marginTop: bp === 'mobile' ? '24px' : '40px',
              borderTop: `1px solid ${c.border}`,
              display: 'flex',
              flexDirection: bp === 'mobile' ? 'column' : 'row',
              justifyContent: bp === 'mobile' ? 'center' : 'space-between',
              alignItems: 'center',
              gap: bp === 'mobile' ? '8px' : undefined,
            }}>
              <span style={{ fontSize: '13px', color: c.slate400 }}>
                PartyLayer SDK — Canton Network
              </span>
              <span style={{ fontSize: '13px', color: c.slate400 }}>
                CIP-0103 native wallets auto-discovered
              </span>
            </footer>
          </div>
        </PartyLayerKit>

        {/* Global keyframes */}
        <style>{`
          @keyframes kit-spin {
            to { transform: rotate(360deg); }
          }
          @keyframes kit-pulse {
            0%, 100% { opacity: 1; }
            50% { opacity: 0.4; }
          }
        `}</style>
      </div>
    </TokensContext.Provider>
  );
}
